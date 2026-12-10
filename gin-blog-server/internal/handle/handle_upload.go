package handle

import (
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils/upload"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"path"
	"strings"

	"github.com/gin-gonic/gin"
)

type Upload struct{}

var (
	errFileExt  = errors.New("不支持的文件后缀")
	errFileMime = errors.New("文件内容不是图片")
)

// 上传大小上限: 10MB
const maxUploadSize = 10 << 20

// 前台每个账号每天最多上传多少次 (前台只有换头像会上传)
const frontUploadDailyLimit = 20

// 前台同一个 IP 每天最多上传多少次: 账号配额能被"注册一批小号"绕过,
// 默认注册不验邮箱时尤其容易; 40 次够家庭 / 小团队共用一个出口 IP
const frontUploadDailyIPLimit = 40

// 允许上传的图片后缀
// 不放 svg: svg 里可以写 <script>, 上传后从同源访问就是存储型 XSS
var allowedImageExt = map[string]bool{
	".jpg":  true,
	".jpeg": true,
	".png":  true,
	".gif":  true,
	".webp": true,
	".bmp":  true,
}

// 允许上传的图片类型, 由文件内容嗅探得出, 不看客户端传的 Content-Type
var allowedImageMime = map[string]bool{
	"image/jpeg": true,
	"image/png":  true,
	"image/gif":  true,
	"image/webp": true,
	"image/bmp":  true,
}

// @Summary 上传文件
// @Description 上传图片到本地或七牛云, 返回访问地址。需要登录, 只允许图片, 单个文件不超过 10MB
// @Tags Upload
// @Accept multipart/form-data
// @Produce json
// @Param file formData file true "图片文件"
// @Success 0 {object} Response[string]
// @Security ApiKeyAuth
// @Router /upload [post]
// @Router /front/upload [post]
func (*Upload) UploadFile(c *gin.Context) {
	// 前台的 /front/upload 走 JWTAuth(false), 匿名请求也能到这里,
	// 不自己拦一次的话任何人都能往服务器写文件
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	// 前台上传 (头像) 按账号限每天的次数: 路由上的 IP 限流是每分钟 30 次,
	// 一个账号换着 IP 一天能写进几十 GB; 后台写文章插图不受这个限制
	if strings.HasPrefix(c.FullPath(), "/api/front/") {
		// 账号配额挡不住批量注册的小号, 再按 IP 卡一道日上限
		if !AllowDailyIPQuota(c, "front-upload-ip", frontUploadDailyIPLimit) ||
			!AllowDailyUserQuota(c, "front-upload", auth.ID, frontUploadDailyLimit) {
			ReturnError(c, g.ErrRequest, userErr("今天上传的次数太多了，明天再试吧"))
			return
		}
	}

	_, fileHeader, err := c.Request.FormFile("file")
	if err != nil {
		ReturnError(c, g.ErrFileReceive, err)
		return
	}

	if fileHeader.Size > maxUploadSize {
		ReturnError(c, g.ErrFileSize, nil)
		return
	}

	if err := checkImage(fileHeader); err != nil {
		ReturnError(c, g.ErrFileType, err)
		return
	}

	oss := upload.NewOSS()
	filePath, key, err := oss.UploadFile(fileHeader)
	if err != nil {
		ReturnError(c, g.ErrFileUpload, err)
		return
	}

	// 记一行上传记录供后台媒体库管理; 写失败不影响上传本身
	if err := model.AddUpload(GetDB(c), &model.Upload{
		UserId: auth.ID,
		Name:   fileHeader.Filename,
		Key:    key,
		Url:    filePath,
		Size:   fileHeader.Size,
	}); err != nil {
		slog.Warn("写入上传记录失败", "err", err, "key", key)
	}

	ReturnSuccess(c, filePath)
}

type MediaQuery struct {
	PageQuery
	Keyword string `form:"keyword"`
}

// @Summary 媒体库列表
// @Description 分页查询上传记录, 支持按文件名 / 地址搜索
// @Tags Upload
// @Produce json
// @Param keyword query string false "关键字"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.Upload]]
// @Security ApiKeyAuth
// @Router /upload/list [get]
func (*Upload) GetList(c *gin.Context) {
	var query MediaQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Keyword) {
		return
	}

	list, total, err := model.GetUploadList(GetDB(c), query.Keyword, query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, PageResult[model.Upload]{
		List:  list,
		Total: total,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 删除媒体文件(批量)
// @Description 同时删除存储里的文件和上传记录; 文件已经被手动删掉时只清记录
// @Tags Upload
// @Accept json
// @Produce json
// @Param ids body []int true "上传记录 ID 数组"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /upload [delete]
func (*Upload) Delete(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(ids)) {
		return
	}
	if len(ids) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要删除的文件"))
		return
	}

	db := GetDB(c)
	records, err := model.GetUploadsByIDs(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if len(records) == 0 {
		ReturnError(c, g.ErrRequest, userErr("没有找到要删除的文件"))
		return
	}

	// 文件删除尽力而为: 存储里已经不存在(或换过 OSS 配置)时不该卡住记录清理
	oss := upload.NewOSS()
	for i := range records {
		if err := oss.DeleteFile(records[i].Key); err != nil {
			slog.Warn("删除存储文件失败", "err", err, "key", records[i].Key)
		}
		if g.GetConfig().Upload.OssType == "local" {
			removeThumbnails(records[i].Key)
		}
	}

	rows, err := model.DeleteUploads(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	// 相册里的关联一并清掉, 否则前台相册会留下指向不存在记录的格子
	if _, err := model.DeleteAlbumPhotosByUploadIds(db, ids); err != nil {
		slog.Warn("清理相册关联失败", "err", err)
	}
	ReturnSuccess(c, rows)
}

// 校验是不是图片: 后缀与文件内容都要对得上
func checkImage(fileHeader *multipart.FileHeader) error {
	ext := strings.ToLower(path.Ext(fileHeader.Filename))
	if !allowedImageExt[ext] {
		return errFileExt
	}

	file, err := fileHeader.Open()
	if err != nil {
		return err
	}
	defer file.Close()

	// http.DetectContentType 只看前 512 字节
	buf := make([]byte, 512)
	n, err := file.Read(buf)
	if err != nil && err != io.EOF {
		return err
	}

	mime := strings.Split(http.DetectContentType(buf[:n]), ";")[0]
	if !allowedImageMime[mime] {
		return errFileMime
	}
	return nil
}

// @Summary 媒体库用量
// @Description 返回上传记录总数与占用字节数, 供后台展示
// @Tags Upload
// @Produce json
// @Success 0 {object} Response[model.UploadUsageVO]
// @Security ApiKeyAuth
// @Router /upload/usage [get]
func (*Upload) GetUsage(c *gin.Context) {
	usage, err := model.GetUploadUsage(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, usage)
}
