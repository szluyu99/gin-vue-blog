package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/gin-gonic/gin"
)

type Category struct{}

// 添加/编辑分类对象
type AddOrEditCategoryReq struct {
	ID   int    `json:"id"`
	Name string `json:"name" binding:"required"`
}

// 后台分类列表: 在通用分页参数之外支持按列排序
type CategoryListQuery struct {
	PageQuery
	OrderBy string `form:"order_by"` // name / article_count / created_at / updated_at
	Order   string `form:"order"`    // asc / desc
}

// @Summary 条件查询分类列表
// @Description 分类列表, 附带每个分类下的文章数
// @Tags Category
// @Produce json
// @Param keyword query string false "关键字"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Param order_by query string false "排序字段(name/article_count/created_at/updated_at)"
// @Param order query string false "排序方向(asc/desc)"
// @Success 0 {object} Response[PageResult[model.CategoryVO]]
// @Security ApiKeyAuth
// @Router /category/list [get]
func (*Category) GetList(c *gin.Context) {
	var query CategoryListQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Keyword) {
		return
	}

	data, total, err := model.GetCategoryList(GetDB(c), query.Page, query.Size, query.Keyword, query.OrderBy, query.Order, true)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PageResult[model.CategoryVO]{
		Total: total,
		List:  data,
		Size:  query.Size,
		Page:  query.Page,
	})
}

// @Summary 新增或编辑分类
// @Description 分类名称不能重复
// @Tags Category
// @Accept json
// @Produce json
// @Param form body AddOrEditCategoryReq true "新增或编辑分类"
// @Success 0 {object} Response[model.Category]
// @Security ApiKeyAuth
// @Router /category [post]
func (*Category) SaveOrUpdate(c *gin.Context) {
	var req AddOrEditCategoryReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 纯空白 / 带首尾空白的名称看起来和正常分类一样, 还会绕过重名检查
	if err := requireTrimmed("分类名称", &req.Name); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 分类名存 varchar(20), 超长时 MySQL 报「数据库错误」
	if msg := tooLong(map[string]fieldLimit{"分类名称": {req.Name, categoryNameMax}}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}

	// 名称有唯一索引: 重复时以前只看到「数据库操作异常」, 这里先查一次给个明确的提示
	var dup int64
	if err := GetDB(c).Model(&model.Category{}).
		Where("name = ? AND id <> ?", req.Name, req.ID).
		Count(&dup).Error; err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if dup > 0 {
		ReturnError(c, g.ErrRequest, userErr("分类名称已存在"))
		return
	}

	category, err := model.SaveOrUpdateCategory(GetDB(c), req.ID, req.Name)
	if err != nil {
		returnSaveError(c, err, "分类")
		return
	}

	ReturnSuccess(c, category)
}

// @Summary 删除分类（批量）
// @Description 分类下存在未删除的文章时不允许删除; 回收站里的文章会变成未分类
// @Tags Category
// @Accept json
// @Produce json
// @Param ids body []int true "分类 ID 数组"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /category [delete]
func (*Category) Delete(c *gin.Context) {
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
	// 原来它们也会挡住删除, 分类列表显示 0 篇却删不掉, 管理员找不到原因
	count, err := model.Count(db, &model.Article{}, "category_id in ? AND is_delete = ?", ids, false)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	if count > 0 {
		ReturnError(c, g.ErrCateHasArt, nil)
		return
	}

	rows, err := model.DeleteCategory(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, rows)
}

// @Summary 获取分类选项
// @Description 用于文章选择分类
// @Tags Category
// @Produce json
// @Success 0 {object} Response[[]model.OptionVO]
// @Security ApiKeyAuth
// @Router /category/option [get]
func (*Category) GetOption(c *gin.Context) {
	list, err := model.GetCategoryOption(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, list)
}
