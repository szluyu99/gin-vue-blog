package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"strings"

	"github.com/gin-gonic/gin"
)

type Album struct{}

type AlbumUploadIdsReq struct {
	UploadIds []int `json:"upload_ids" binding:"required"`
}

type UpdateAlbumCaptionReq struct {
	UploadId int    `json:"upload_id" binding:"required,min=1"`
	Caption  string `json:"caption" binding:"max=255"`
}

type MoveAlbumPhotoReq struct {
	Id        int    `json:"id" binding:"required,min=1"`
	Direction string `json:"direction" binding:"required,oneof=up down"`
}

// @Summary 把图片加入相册
// @Description 从媒体库里挑图加入前台相册; 已在相册里的跳过, 返回新增数量
// @Tags Album
// @Accept json
// @Produce json
// @Param form body AlbumUploadIdsReq true "上传记录 ID"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /album [put]
func (*Album) Add(c *gin.Context) {
	var req AlbumUploadIdsReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.UploadIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要加入相册的图片"))
		return
	}
	if tooManyBatchIds(c, len(req.UploadIds)) {
		return
	}

	rows, err := model.AddAlbumPhotos(GetDB(c), req.UploadIds)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, rows)
}

// @Summary 把图片移出相册
// @Description 只删除相册关联, 文件和媒体库记录保留
// @Tags Album
// @Accept json
// @Produce json
// @Param form body AlbumUploadIdsReq true "上传记录 ID"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /album [delete]
func (*Album) Remove(c *gin.Context) {
	var req AlbumUploadIdsReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.UploadIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要移出相册的图片"))
		return
	}
	if tooManyBatchIds(c, len(req.UploadIds)) {
		return
	}

	rows, err := model.DeleteAlbumPhotosByUploadIds(GetDB(c), req.UploadIds)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, rows)
}

// @Summary 前台相册
// @Description 分页返回相册照片 (地址与说明), 按加入顺序倒序
// @Tags Album
// @Produce json
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.AlbumPhotoVO]]
// @Router /front/album [get]
func (*Album) FrontList(c *gin.Context) {
	var query PageQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	list, total, err := model.GetAlbumPhotos(GetDB(c), query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, PageResult[model.AlbumPhotoVO]{
		List:  list,
		Total: total,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 后台相册列表
// @Description 按前台同样的顺序分页返回, 带原始说明与文件名, 供后台编辑
// @Tags Album
// @Produce json
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.AlbumAdminVO]]
// @Security ApiKeyAuth
// @Router /album/list [get]
func (*Album) GetList(c *gin.Context) {
	var query PageQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()

	list, total, err := model.GetAlbumAdminList(GetDB(c), query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, PageResult[model.AlbumAdminVO]{
		List:  list,
		Total: total,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 修改相册照片说明
// @Description 按上传记录 ID 修改说明; 空说明时前台退回显示文件名
// @Tags Album
// @Accept json
// @Produce json
// @Param form body UpdateAlbumCaptionReq true "说明"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /album [patch]
func (*Album) UpdateCaption(c *gin.Context) {
	var req UpdateAlbumCaptionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 前后空格对说明没有意义, 去掉再存
	if err := model.UpdateAlbumCaption(GetDB(c), req.UploadId, strings.TrimSpace(req.Caption)); err != nil {
		if returnNotFound(c, err, "相册照片") {
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}

// @Summary 调整相册照片顺序
// @Description 上移 / 下移一位; 已经在两端时不做改动
// @Tags Album
// @Accept json
// @Produce json
// @Param form body MoveAlbumPhotoReq true "相册照片 ID 与方向"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /album/move [put]
func (*Album) Move(c *gin.Context) {
	var req MoveAlbumPhotoReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if err := model.MoveAlbumPhoto(GetDB(c), req.Id, req.Direction == "up"); err != nil {
		if returnNotFound(c, err, "相册照片") {
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}
