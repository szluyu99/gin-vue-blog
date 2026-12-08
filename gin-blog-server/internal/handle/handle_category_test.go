package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestCategoryAPI(t *testing.T) {
	env := newTestEnv(t)
	api := Category{}
	env.engine.GET("/category/list", api.GetList)
	env.engine.GET("/category/option", api.GetOption)
	env.engine.POST("/category", api.SaveOrUpdate)
	env.engine.DELETE("/category", api.Delete)

	// 新增
	resp := env.do(t, http.MethodPost, "/category", map[string]any{"name": "后端"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Category
	decodeData(t, resp.Data, &created)
	assert.Equal(t, "后端", created.Name)
	assert.NotZero(t, created.ID)

	// 重名要给出明确提示, 而不是「数据库操作异常」
	resp = env.do(t, http.MethodPost, "/category", map[string]any{"name": "后端"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	// 编辑自己时保持原名不算重名
	resp = env.do(t, http.MethodPost, "/category", map[string]any{"id": created.ID, "name": "后端"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 列表
	resp = env.do(t, http.MethodGet, "/category/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[model.CategoryVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Len(t, page.List, 1)

	// 后台列表的文章数含草稿 / 私密(删除守卫数的就是这些), 回收站里的不算;
	// 只数公开文章会出现「列表显示 0 篇, 却删不掉」
	assert.Nil(t, env.db.Create(&model.Article{Title: "已发布", CategoryId: created.ID, Status: 1}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "草稿", CategoryId: created.ID, Status: 3}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "回收站", CategoryId: created.ID, Status: 1, IsDelete: true}).Error)
	resp = env.do(t, http.MethodGet, "/category/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, 2, page.List[0].ArticleCount)

	// 关键字过滤: 不匹配时为空
	resp = env.do(t, http.MethodGet, "/category/list?keyword=不存在", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 选项列表
	resp = env.do(t, http.MethodGet, "/category/option", nil)
	var options []model.OptionVO
	decodeData(t, resp.Data, &options)
	assert.Len(t, options, 1)

	// 缺少必填字段
	resp = env.do(t, http.MethodPost, "/category", map[string]any{})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 超过列宽 (varchar(20)) 要返回可读提示
	resp = env.do(t, http.MethodPost, "/category", map[string]any{"name": strings.Repeat("类", categoryNameMax+1)})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 分类下有文章时不允许删除
	env.db.Create(&model.Article{Title: "文章", CategoryId: created.ID})
	resp = env.do(t, http.MethodDelete, "/category", []int{created.ID})
	assert.Equal(t, g.ErrCateHasArt.Code(), resp.Code)

	// 清掉文章后可以删除
	env.db.Where("category_id = ?", created.ID).Delete(&model.Article{})
	resp = env.do(t, http.MethodDelete, "/category", []int{created.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)
}

// 回收站里的文章不挡分类删除, 并且会被移到未分类:
// 以前计数不区分 is_delete, 分类列表显示 0 篇却删不掉, 管理员找不到原因
func TestCategoryDeleteIgnoresRecycledArticles(t *testing.T) {
	env := newTestEnv(t)
	api := Category{}
	env.engine.DELETE("/category", api.Delete)

	category := model.Category{Name: "待删分类"}
	assert.Nil(t, env.db.Create(&category).Error)

	live := model.Article{Title: "正常文章", CategoryId: category.ID}
	assert.Nil(t, env.db.Create(&live).Error)
	resp := env.do(t, http.MethodDelete, "/category", []int{category.ID})
	assert.Equal(t, g.ErrCateHasArt.Code(), resp.Code)

	// 放进回收站
	assert.Nil(t, env.db.Model(&model.Article{}).Where("id = ?", live.ID).Update("is_delete", true).Error)
	resp = env.do(t, http.MethodDelete, "/category", []int{category.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var got model.Article
	assert.Nil(t, env.db.First(&got, live.ID).Error)
	assert.Zero(t, got.CategoryId, "回收站里的文章也要变成未分类")

	var categories int64
	env.db.Model(&model.Category{}).Where("id = ?", category.ID).Count(&categories)
	assert.Zero(t, categories)
}

func TestTagAPI(t *testing.T) {
	env := newTestEnv(t)
	api := Tag{}
	env.engine.GET("/tag/list", api.GetList)
	env.engine.POST("/tag", api.SaveOrUpdate)
	env.engine.DELETE("/tag", api.Delete)

	resp := env.do(t, http.MethodPost, "/tag", map[string]any{"name": "Go"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Tag
	decodeData(t, resp.Data, &created)
	assert.Equal(t, "Go", created.Name)

	// 重名要给出明确提示; 编辑自己时保持原名不算重名
	resp = env.do(t, http.MethodPost, "/tag", map[string]any{"name": "Go"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/tag", map[string]any{"id": created.ID, "name": "Go"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	resp = env.do(t, http.MethodGet, "/tag/list?page_num=1&page_size=10", nil)
	var page PageResult[model.TagVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)

	resp = env.do(t, http.MethodDelete, "/tag", []int{created.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超过列宽 (varchar(20)) 要返回可读提示, 不能等到 MySQL 报错
	resp = env.do(t, http.MethodPost, "/tag", map[string]any{"name": strings.Repeat("签", tagNameMax+1)})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	resp = env.do(t, http.MethodGet, "/tag/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 后台列表的文章数含草稿, 回收站不算; 删除守卫数的也是这些文章
	live := model.Tag{Name: "Rust"}
	assert.Nil(t, env.db.Create(&live).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "已发布", Status: 1, Tags: []*model.Tag{&live}}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "草稿", Status: 3, Tags: []*model.Tag{&live}}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "回收站", Status: 1, IsDelete: true, Tags: []*model.Tag{&live}}).Error)
	resp = env.do(t, http.MethodGet, "/tag/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, 2, page.List[0].ArticleCount)
}

// 标签下还有未删除的文章时不能删; 回收站里的文章不挡删除, 关联一起清掉
func TestTagDeleteIgnoresRecycledArticles(t *testing.T) {
	env := newTestEnv(t)
	api := Tag{}
	env.engine.DELETE("/tag", api.Delete)

	tag := model.Tag{Name: "Go"}
	assert.Nil(t, env.db.Create(&tag).Error)
	article := model.Article{Title: "打标签的文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	assert.Nil(t, env.db.Create(&model.ArticleTag{ArticleId: article.ID, TagId: tag.ID}).Error)

	resp := env.do(t, http.MethodDelete, "/tag", []int{tag.ID})
	assert.Equal(t, g.ErrTagHasArt.Code(), resp.Code)

	// 放进回收站后可以删, 文章-标签关联一起清掉
	assert.Nil(t, env.db.Model(&model.Article{}).Where("id = ?", article.ID).Update("is_delete", true).Error)
	resp = env.do(t, http.MethodDelete, "/tag", []int{tag.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var links int64
	env.db.Model(&model.ArticleTag{}).Where("tag_id = ?", tag.ID).Count(&links)
	assert.Zero(t, links, "回收站文章的标签关联也要清掉")

	var tags int64
	env.db.Model(&model.Tag{}).Where("id = ?", tag.ID).Count(&tags)
	assert.Zero(t, tags)
}
