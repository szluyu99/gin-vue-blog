package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/gin-gonic/gin"
)

type Album struct{}

type AlbumUploadIdsReq struct {
	UploadIds []int `json:"upload_ids" binding:"required"`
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
