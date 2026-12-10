package handle

import (
	"net/http"
	"strconv"
	"testing"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/stretchr/testify/assert"
)

func newLikedEnv(t *testing.T) (*testEnv, *model.UserAuth) {
	t.Helper()
	env := newTestEnv(t)
	env.engine.GET("/api/front/article/liked", (&Front{}).GetLikedArticleList)
	return env, env.loginAs(7, "tester")
}

func likeSetKey(userId int) string {
	return g.ARTICLE_USER_LIKE_SET + strconv.Itoa(userId)
}

// 只挑公开且未删除的文章: 私密 / 回收站里的点赞关系还在, 但不能出现在列表里
func TestFrontGetLikedArticleList(t *testing.T) {
	env, user := newLikedEnv(t)

	liked := &model.Article{Title: "赞过的公开文章", Status: model.STATUS_PUBLIC}
	secret := &model.Article{Title: "转私密的文章", Status: model.STATUS_SECRET}
	deleted := &model.Article{Title: "回收站的文章", Status: model.STATUS_PUBLIC, IsDelete: true}
	for _, article := range []*model.Article{liked, secret, deleted} {
		assert.Nil(t, env.db.Create(article).Error)
	}
	// 集合里混进坏值也不能把整页打回错误
	env.rdb.SAdd(rctx, likeSetKey(user.ID), liked.ID, secret.ID, deleted.ID, "abc")

	var page PageResult[model.Article]
	decodeData(t, env.do(t, http.MethodGet, "/api/front/article/liked?page_num=1&page_size=10", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Len(t, page.List, 1)
	assert.Equal(t, "赞过的公开文章", page.List[0].Title)
	// 列表不带正文
	assert.Empty(t, page.List[0].Content)
}

// 别的用户的点赞集合互不影响; 没点过赞时给空列表而不是报错
func TestFrontGetLikedArticleListIsPerUser(t *testing.T) {
	env, user := newLikedEnv(t)

	article := &model.Article{Title: "别人的点赞", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(article).Error)
	env.rdb.SAdd(rctx, likeSetKey(user.ID+1), article.ID)

	var page PageResult[model.Article]
	decodeData(t, env.do(t, http.MethodGet, "/api/front/article/liked", nil).Data, &page)
	assert.Equal(t, int64(0), page.Total)
	assert.Empty(t, page.List)
}

// 分页: total 是过滤后的总数, 不随页码变化
func TestFrontGetLikedArticleListPaging(t *testing.T) {
	env, user := newLikedEnv(t)

	ids := make([]any, 0, 3)
	for i := 0; i < 3; i++ {
		article := &model.Article{Title: "赞过" + itoa(i), Status: model.STATUS_PUBLIC}
		assert.Nil(t, env.db.Create(article).Error)
		ids = append(ids, article.ID)
	}
	env.rdb.SAdd(rctx, likeSetKey(user.ID), ids...)

	var page PageResult[model.Article]
	decodeData(t, env.do(t, http.MethodGet, "/api/front/article/liked?page_num=1&page_size=2", nil).Data, &page)
	assert.Equal(t, int64(3), page.Total)
	assert.Len(t, page.List, 2)

	decodeData(t, env.do(t, http.MethodGet, "/api/front/article/liked?page_num=2&page_size=2", nil).Data, &page)
	assert.Equal(t, int64(3), page.Total)
	assert.Len(t, page.List, 1)

	// 越界页码返回空列表
	decodeData(t, env.do(t, http.MethodGet, "/api/front/article/liked?page_num=9&page_size=2", nil).Data, &page)
	assert.Equal(t, int64(3), page.Total)
	assert.Empty(t, page.List)
}
