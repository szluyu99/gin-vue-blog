package handle

import (
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"strconv"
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

type CreateAlbumCollectionReq struct {
	Name string `json:"name" binding:"required,max=50"`
}

type RenameAlbumCollectionReq struct {
	Id   int    `json:"id" binding:"required,min=1"`
	Name string `json:"name" binding:"required,max=50"`
}

type SetAlbumPhotoCollectionReq struct {
	UploadId     int `json:"upload_id" binding:"required,min=1"`
	CollectionId int `json:"collection_id" binding:"min=0"`
}

type SetAlbumPhotosCollectionReq struct {
	UploadIds    []int `json:"upload_ids" binding:"required"`
	CollectionId int   `json:"collection_id" binding:"min=0"`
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

	collectionId, _ := strconv.Atoi(c.DefaultQuery("collection_id", "0"))
	if collectionId < 0 {
		collectionId = 0
	}
	list, total, err := model.GetAlbumPhotos(GetDB(c), collectionId, query.Page, query.Size)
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

// @Summary 相册合集列表
// @Description 按展示顺序返回全部合集, 带每个合集的照片数
// @Tags Album
// @Produce json
// @Success 0 {object} Response[[]model.AlbumCollectionVO]
// @Router /front/album/collections [get]
func (*Album) FrontCollections(c *gin.Context) {
	list, err := model.GetAlbumCollections(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 后台相册合集列表
// @Description 同前台, 空合集也返回, 供管理
// @Tags Album
// @Produce json
// @Success 0 {object} Response[[]model.AlbumCollectionVO]
// @Security ApiKeyAuth
// @Router /album/collections [get]
func (*Album) GetCollections(c *gin.Context) {
	list, err := model.GetAlbumCollections(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}

// @Summary 新建相册合集
// @Tags Album
// @Accept json
// @Produce json
// @Param form body CreateAlbumCollectionReq true "合集名称"
// @Success 0 {object} Response[model.AlbumCollection]
// @Security ApiKeyAuth
// @Router /album/collection [post]
func (*Album) CreateCollection(c *gin.Context) {
	var req CreateAlbumCollectionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		ReturnError(c, g.ErrRequest, userErr("合集名称不能为空"))
		return
	}
	collection, err := model.CreateAlbumCollection(GetDB(c), name)
	if err != nil {
		if errors.Is(err, model.ErrCollectionNameExists) {
			ReturnError(c, g.ErrRequest, userErr(err.Error()))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, collection)
}

// @Summary 合集改名
// @Tags Album
// @Accept json
// @Produce json
// @Param form body RenameAlbumCollectionReq true "合集 ID 与新名称"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /album/collection [patch]
func (*Album) RenameCollection(c *gin.Context) {
	var req RenameAlbumCollectionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		ReturnError(c, g.ErrRequest, userErr("合集名称不能为空"))
		return
	}
	if err := model.RenameAlbumCollection(GetDB(c), req.Id, name); err != nil {
		if errors.Is(err, model.ErrCollectionNameExists) {
			ReturnError(c, g.ErrRequest, userErr(err.Error()))
			return
		}
		if returnNotFound(c, err, "相册合集") {
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}

// @Summary 删除相册合集
// @Description 合集里的照片回到未分组, 不会被一起删除
// @Tags Album
// @Produce json
// @Param id query int true "合集 ID"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /album/collection [delete]
func (*Album) RemoveCollection(c *gin.Context) {
	id, err := strconv.Atoi(c.Query("id"))
	if err != nil || id <= 0 {
		ReturnError(c, g.ErrRequest, userErr("合集 ID 不合法"))
		return
	}
	if err := model.DeleteAlbumCollection(GetDB(c), id); err != nil {
		if returnNotFound(c, err, "相册合集") {
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}

// @Summary 把一张照片放进合集
// @Description collection_id=0 表示移回未分组
// @Tags Album
// @Accept json
// @Produce json
// @Param form body SetAlbumPhotoCollectionReq true "上传记录与合集"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /album/collection [put]
func (*Album) SetPhotoCollection(c *gin.Context) {
	var req SetAlbumPhotoCollectionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if err := model.SetAlbumPhotoCollection(GetDB(c), req.UploadId, req.CollectionId); err != nil {
		if returnNotFound(c, err, "相册照片或合集") {
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}

// @Summary 批量把照片放进合集
// @Description collection_id=0 表示移回未分组
// @Tags Album
// @Accept json
// @Produce json
// @Param form body SetAlbumPhotosCollectionReq true "上传记录与合集"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /album/collection/batch [put]
func (*Album) SetPhotosCollection(c *gin.Context) {
	var req SetAlbumPhotosCollectionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if len(req.UploadIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请选择要调整的图片"))
		return
	}
	if tooManyBatchIds(c, len(req.UploadIds)) {
		return
	}
	rows, err := model.SetAlbumPhotosCollection(GetDB(c), req.UploadIds, req.CollectionId)
	if err != nil {
		if returnNotFound(c, err, "相册合集") {
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, rows)
}
