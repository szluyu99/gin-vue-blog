package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/gin-gonic/gin"
)

type Tag struct{}

type AddOrEditTagReq struct {
	ID   int    `json:"id"`
	Name string `json:"name" binding:"required"`
}

// 后台标签列表: 在通用分页参数之外支持按列排序
type TagListQuery struct {
	PageQuery
	OrderBy string `form:"order_by"` // name / article_count / created_at / updated_at
	Order   string `form:"order"`    // asc / desc
}

// @Summary 条件查询标签列表
// @Description 标签列表, 附带每个标签下的文章数
// @Tags Tag
// @Produce json
// @Param keyword query string false "关键字"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Param order_by query string false "排序字段(name/article_count/created_at/updated_at)"
// @Param order query string false "排序方向(asc/desc)"
// @Success 0 {object} Response[PageResult[model.TagVO]]
// @Security ApiKeyAuth
// @Router /tag/list [get]
func (*Tag) GetList(c *gin.Context) {
	var query TagListQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Keyword) {
		return
	}

	data, total, err := model.GetTagList(GetDB(c), query.Page, query.Size, query.Keyword, query.OrderBy, query.Order, true)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PageResult[model.TagVO]{
		Total: total,
		List:  data,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 新增或编辑标签
// @Description 标签名称不能重复
// @Tags Tag
// @Accept json
// @Produce json
// @Param form body AddOrEditTagReq true "新增或编辑标签"
// @Success 0 {object} Response[model.Tag]
// @Security ApiKeyAuth
// @Router /tag [post]
func (*Tag) SaveOrUpdate(c *gin.Context) {
	var form AddOrEditTagReq
	if err := c.ShouldBindJSON(&form); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if err := requireTrimmed("标签名称", &form.Name); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 标签名存 varchar(20), 超长时 MySQL 报「数据库错误」
	if msg := tooLong(map[string]fieldLimit{"标签名称": {form.Name, tagNameMax}}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}

	// 名称有唯一索引: 重复时以前只看到「数据库操作异常」
	var dup int64
	if err := GetDB(c).Model(&model.Tag{}).
		Where("name = ? AND id <> ?", form.Name, form.ID).
		Count(&dup).Error; err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if dup > 0 {
		ReturnError(c, g.ErrRequest, userErr("标签名称已存在"))
		return
	}

	tag, err := model.SaveOrUpdateTag(GetDB(c), form.ID, form.Name)
	if err != nil {
		returnSaveError(c, err, "标签")
		return
	}

	ReturnSuccess(c, tag)
}

// @Summary 删除标签（批量）
// @Description 标签下存在未删除的文章时不允许删除; 回收站里的文章会被清掉标签关联
// @Tags Tag
// @Accept json
// @Produce json
// @Param ids body []int true "标签 ID 数组"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /tag [delete]
func (*Tag) Delete(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(ids)) {
		return
	}
	db := GetDB(c)

	// 只数未删除的文章: 回收站里的文章在前台和后台列表都不显示,
	// 原来它们也会挡住删除, 标签列表显示 0 篇却删不掉, 管理员找不到原因
	count, err := model.CountLiveArticlesByTags(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if count > 0 {
		ReturnError(c, g.ErrTagHasArt, nil)
		return
	}

	// 关联一起清掉: 回收站里的文章如果之后恢复, 也不会指向一个已经不存在的标签
	rows, err := model.DeleteTags(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, rows)
}

// @Summary 获取标签选项
// @Description 用于文章选择标签
// @Tags Tag
// @Produce json
// @Success 0 {object} Response[[]model.OptionVO]
// @Security ApiKeyAuth
// @Router /tag/option [get]
func (*Tag) GetOption(c *gin.Context) {
	list, err := model.GetTagOption(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}
