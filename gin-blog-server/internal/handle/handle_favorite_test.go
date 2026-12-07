package handle

import (
	"net/http"
	"testing"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/stretchr/testify/assert"
)

func newFavoriteEnv(t *testing.T) (*testEnv, *model.Article) {
	t.Helper()
	env := newTestEnv(t)
	env.engine.POST("/api/front/article/:id/favorite", (&Front{}).FavoriteArticle)
	env.engine.DELETE("/api/front/article/:id/favorite", (&Front{}).UnfavoriteArticle)
	env.engine.GET("/api/front/favorite/list", (&Front{}).GetFavoriteList)

	article := &model.Article{Title: "公开文章", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	assert.Nil(t, env.db.Create(article).Error)
	return env, article
}

func TestArticleFavoriteRoutes(t *testing.T) {
	env, article := newFavoriteEnv(t)
	env.loginAs(7, "tester")

	// 收藏两次都成功, 表里只有一行
	for i := 0; i < 2; i++ {
		resp := env.do(t, http.MethodPost, "/api/front/article/"+itoa(article.ID)+"/favorite", nil)
		assert.Equal(t, g.SUCCESS, resp.Code)
	}
	var count int64
	env.db.Model(&model.ArticleFavorite{}).Count(&count)
	assert.Equal(t, int64(1), count)

	// 列表里能看到
	resp := env.do(t, http.MethodGet, "/api/front/favorite/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page PageResult[model.Article]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "公开文章", page.List[0].Title)

	// 取消两次也都成功
	for i := 0; i < 2; i++ {
		resp = env.do(t, http.MethodDelete, "/api/front/article/"+itoa(article.ID)+"/favorite", nil)
		assert.Equal(t, g.SUCCESS, resp.Code)
	}
	env.db.Model(&model.ArticleFavorite{}).Count(&count)
	assert.Equal(t, int64(0), count)
}

func TestArticleFavoriteRequiresLoginAndPublicArticle(t *testing.T) {
	env, article := newFavoriteEnv(t)

	// 未登录: 拒绝
	resp := env.do(t, http.MethodPost, "/api/front/article/"+itoa(article.ID)+"/favorite", nil)
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	env.loginAs(7, "tester")

	// 不存在的文章: 拒绝, 不能往表里灌数据
	resp = env.do(t, http.MethodPost, "/api/front/article/99999/favorite", nil)
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	// 草稿: 不算公开
	draft := &model.Article{Title: "草稿", Status: model.STATUS_DRAFT, Type: model.TYPE_ORIGINAL}
	assert.Nil(t, env.db.Create(draft).Error)
	resp = env.do(t, http.MethodPost, "/api/front/article/"+itoa(draft.ID)+"/favorite", nil)
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	var count int64
	env.db.Model(&model.ArticleFavorite{}).Count(&count)
	assert.Equal(t, int64(0), count)
}
