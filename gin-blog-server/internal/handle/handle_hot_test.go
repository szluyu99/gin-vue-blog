package handle

import (
	"context"
	"net/http"
	"testing"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/assert"
)

func newHotEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newTestEnv(t)
	env.engine.GET("/api/front/article/hot", (&Front{}).GetHotArticleList)
	return env
}

// 造一篇文章并写进阅读量排行榜
func seedHotArticle(t *testing.T, env *testEnv, title string, status int, deleted bool, views int64) *model.Article {
	t.Helper()
	article := &model.Article{Title: title, Status: status, Type: model.TYPE_ORIGINAL, IsDelete: deleted}
	assert.Nil(t, env.db.Create(article).Error)
	assert.Nil(t, env.rdb.ZAdd(context.Background(), g.ARTICLE_VIEW_COUNT, redis.Z{
		Score:  float64(views),
		Member: itoa(article.ID),
	}).Err())
	return article
}

func hotTitles(list []model.HotArticleVO) []string {
	titles := make([]string, 0, len(list))
	for _, item := range list {
		titles = append(titles, item.Title)
	}
	return titles
}

func TestHotArticlesOrderedByViews(t *testing.T) {
	env := newHotEnv(t)
	seedHotArticle(t, env, "十次", model.STATUS_PUBLIC, false, 10)
	seedHotArticle(t, env, "三十次", model.STATUS_PUBLIC, false, 30)
	seedHotArticle(t, env, "五次", model.STATUS_PUBLIC, false, 5)

	resp := env.do(t, http.MethodGet, "/api/front/article/hot", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.HotArticleVO
	decodeData(t, resp.Data, &list)

	assert.Equal(t, []string{"三十次", "十次", "五次"}, hotTitles(list))
	assert.Equal(t, int64(30), list[0].ViewCount)

	// limit 生效
	resp = env.do(t, http.MethodGet, "/api/front/article/hot?limit=2", nil)
	decodeData(t, resp.Data, &list)
	assert.Equal(t, []string{"三十次", "十次"}, hotTitles(list))
}

// 高阅读量的私密 / 草稿 / 回收站文章还留在 Redis 排行榜里, 不能占名额
func TestHotArticlesSkipNonPublic(t *testing.T) {
	env := newHotEnv(t)
	seedHotArticle(t, env, "草稿", model.STATUS_DRAFT, false, 500)
	seedHotArticle(t, env, "私密", model.STATUS_SECRET, false, 400)
	seedHotArticle(t, env, "回收站", model.STATUS_PUBLIC, true, 300)
	seedHotArticle(t, env, "公开一", model.STATUS_PUBLIC, false, 20)
	seedHotArticle(t, env, "公开二", model.STATUS_PUBLIC, false, 10)

	resp := env.do(t, http.MethodGet, "/api/front/article/hot?limit=2", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.HotArticleVO
	decodeData(t, resp.Data, &list)

	assert.Equal(t, []string{"公开一", "公开二"}, hotTitles(list))
}

// 失效条目多到超过固定 3 倍时, 榜单不能空着或者缺名额。
// 这里 limit=5, 前面 15 名都是草稿, 公开文章排在后面
func TestHotArticlesRefillsAfterManyStaleEntries(t *testing.T) {
	env := newHotEnv(t)
	for i := 0; i < 15; i++ {
		seedHotArticle(t, env, "草稿"+itoa(i), model.STATUS_DRAFT, false, int64(1000-i))
	}
	public := []string{"公开低一", "公开低二", "公开低三", "公开低四", "公开低五"}
	for i, title := range public {
		seedHotArticle(t, env, title, model.STATUS_PUBLIC, false, int64(50-i))
	}

	resp := env.do(t, http.MethodGet, "/api/front/article/hot?limit=5", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.HotArticleVO
	decodeData(t, resp.Data, &list)
	assert.Equal(t, public, hotTitles(list))
}

// 新部署还没人读过: 返回空数组而不是报错, 前台据此不显示榜单
func TestHotArticlesEmptyWhenNoViews(t *testing.T) {
	env := newHotEnv(t)
	seedHotArticle(t, env, "没人读过", model.STATUS_PUBLIC, false, 0)
	// 初始化一个空 zset, 模拟 Redis 正常但没有数据
	env.rdb.Del(context.Background(), g.ARTICLE_VIEW_COUNT)

	resp := env.do(t, http.MethodGet, "/api/front/article/hot", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.HotArticleVO
	decodeData(t, resp.Data, &list)
	assert.Empty(t, list)
}

// limit 上限 20, 防止一次把整个排行榜拉出来
func TestHotArticlesClampLimit(t *testing.T) {
	env := newHotEnv(t)
	for i := 0; i < 25; i++ {
		seedHotArticle(t, env, "文章"+itoa(i), model.STATUS_PUBLIC, false, int64(i+1))
	}

	resp := env.do(t, http.MethodGet, "/api/front/article/hot?limit=100", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.HotArticleVO
	decodeData(t, resp.Data, &list)
	assert.Len(t, list, 20)
	assert.Equal(t, "文章24", list[0].Title)
}
