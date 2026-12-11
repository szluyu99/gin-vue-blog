package handle

import (
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 点赞文章: 同一用户重复点赞是取消, 计数与用户集合要同步变化
func TestFrontLikeArticle(t *testing.T) {
	env := newTestEnv(t)
	user := env.loginAs(7, "tester")
	env.engine.POST("/front/article/like/:article_id", (&Front{}).LikeArticle)

	// 点赞前会校验文章存在且公开
	for _, id := range []int{1, 2} {
		assert.Nil(t, env.db.Create(&model.Article{
			Model: model.Model{ID: id}, Title: "文章" + strconv.Itoa(id), Status: model.STATUS_PUBLIC,
		}).Error)
	}

	likeSetKey := g.ARTICLE_USER_LIKE_SET + strconv.Itoa(user.ID)

	// 第一次: 点赞
	resp := env.do(t, http.MethodPost, "/front/article/like/1", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.True(t, env.rdb.SIsMember(rctx, likeSetKey, 1).Val())
	assert.Equal(t, "1", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, "1").Val())

	// 第二次: 取消点赞
	resp = env.do(t, http.MethodPost, "/front/article/like/1", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.False(t, env.rdb.SIsMember(rctx, likeSetKey, 1).Val())
	assert.Equal(t, "0", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, "1").Val())

	// 不同文章互不影响
	env.do(t, http.MethodPost, "/front/article/like/2", nil)
	assert.Equal(t, "1", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, "2").Val())
	assert.Equal(t, "0", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, "1").Val())

	// 非法的文章 id
	resp = env.do(t, http.MethodPost, "/front/article/like/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 不存在的文章 / 草稿不能被点赞: 以前拿任意 id 就能往 Redis 和备份表里写数据
func TestFrontLikeOnlyPublicArticle(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(7, "tester")
	env.engine.POST("/front/article/like/:article_id", (&Front{}).LikeArticle)

	assert.Nil(t, env.db.Create(&model.Article{
		Model: model.Model{ID: 5}, Title: "草稿", Status: model.STATUS_DRAFT,
	}).Error)

	for _, id := range []string{"999", "5"} {
		resp := env.do(t, http.MethodPost, "/front/article/like/"+id, nil)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	}
	assert.Empty(t, env.rdb.HGetAll(rctx, g.ARTICLE_LIKE_COUNT).Val())
}

// 点赞评论: 与文章点赞是两套独立的 key
func TestFrontLikeComment(t *testing.T) {
	env := newTestEnv(t)
	user := env.loginAs(7, "tester")
	env.engine.POST("/front/comment/like/:comment_id", (&Front{}).LikeComment)

	likeSetKey := g.COMMENT_USER_LIKE_SET + strconv.Itoa(user.ID)

	// 评论要存在且前台可见 (已过审、主题公开) 才允许点赞
	assert.Nil(t, env.db.Create(&model.Article{
		Model: model.Model{ID: 1}, Title: "公开文章", Status: model.STATUS_PUBLIC,
	}).Error)
	assert.Nil(t, env.db.Create(&model.Article{
		Model: model.Model{ID: 2}, Title: "私密文章", Status: model.STATUS_SECRET,
	}).Error)
	assert.Nil(t, env.db.Create(&model.Comment{
		Model: model.Model{ID: 3}, Content: "评论", Type: 1, TopicId: 1, UserId: user.ID, IsReview: true,
	}).Error)
	// 待审评论 / 私密文章下的评论 / 父评论待审的回复: 前台都看不到, 不能点赞
	assert.Nil(t, env.db.Create(&[]model.Comment{
		{Model: model.Model{ID: 4}, Content: "待审", Type: 1, TopicId: 1, UserId: user.ID},
		{Model: model.Model{ID: 5}, Content: "私密下", Type: 1, TopicId: 2, UserId: user.ID, IsReview: true},
		{Model: model.Model{ID: 6}, Content: "待审的楼", Type: 1, TopicId: 1, UserId: user.ID},
		{Model: model.Model{ID: 7}, Content: "待审楼下的回复", Type: 1, TopicId: 1, ParentId: 6, UserId: user.ID, IsReview: true},
	}).Error)

	resp := env.do(t, http.MethodPost, "/front/comment/like/3", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.True(t, env.rdb.SIsMember(rctx, likeSetKey, 3).Val())
	assert.Equal(t, "1", env.rdb.HGet(rctx, g.COMMENT_LIKE_COUNT, "3").Val())

	// 不可见的评论一律当作不存在, 不写点赞集合和计数
	for _, hidden := range []int{4, 5, 7} {
		resp = env.do(t, http.MethodPost, "/front/comment/like/"+strconv.Itoa(hidden), nil)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code, strconv.Itoa(hidden))
		assert.False(t, env.rdb.SIsMember(rctx, likeSetKey, hidden).Val(), strconv.Itoa(hidden))
		assert.False(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, strconv.Itoa(hidden)).Val(), strconv.Itoa(hidden))
	}

	// 文章点赞的计数不应受影响
	assert.Empty(t, env.rdb.HGetAll(rctx, g.ARTICLE_LIKE_COUNT).Val())

	// 取消点赞
	env.do(t, http.MethodPost, "/front/comment/like/3", nil)
	assert.False(t, env.rdb.SIsMember(rctx, likeSetKey, 3).Val())
	assert.Equal(t, "0", env.rdb.HGet(rctx, g.COMMENT_LIKE_COUNT, "3").Val())
}

// 不同用户的点赞记录互相隔离
func TestFrontLikeArticleMultiUser(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/front/article/like/:article_id", (&Front{}).LikeArticle)

	assert.Nil(t, env.db.Create(&model.Article{
		Model: model.Model{ID: 9}, Title: "文章9", Status: model.STATUS_PUBLIC,
	}).Error)

	env.loginAs(1, "user1")
	env.do(t, http.MethodPost, "/front/article/like/9", nil)

	env.loginAs(2, "user2")
	env.do(t, http.MethodPost, "/front/article/like/9", nil)

	// 两个用户各自点赞, 计数为 2
	assert.Equal(t, "2", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, "9").Val())
	assert.True(t, env.rdb.SIsMember(rctx, g.ARTICLE_USER_LIKE_SET+"1", 9).Val())
	assert.True(t, env.rdb.SIsMember(rctx, g.ARTICLE_USER_LIKE_SET+"2", 9).Val())

	// user2 取消, 只影响自己
	env.do(t, http.MethodPost, "/front/article/like/9", nil)
	assert.Equal(t, "1", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, "9").Val())
	assert.True(t, env.rdb.SIsMember(rctx, g.ARTICLE_USER_LIKE_SET+"1", 9).Val())
	assert.False(t, env.rdb.SIsMember(rctx, g.ARTICLE_USER_LIKE_SET+"2", 9).Val())
}

// 未登录访问需要登录的接口: 应返回业务错误而不是 panic 成 500
// (JWTAuth 对资源表中不存在的接口会跳过鉴权, 因此 handler 必须自己兜住)
func TestFrontLikeWithoutLogin(t *testing.T) {
	env := newTestEnv(t) // 不调用 loginAs
	env.engine.POST("/front/article/like/:article_id", (&Front{}).LikeArticle)
	env.engine.POST("/front/comment/like/:comment_id", (&Front{}).LikeComment)

	resp := env.do(t, http.MethodPost, "/front/article/like/1", nil)
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)

	resp = env.do(t, http.MethodPost, "/front/comment/like/1", nil)
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)

	// 未登录不应产生任何点赞数据
	assert.Empty(t, env.rdb.HGetAll(rctx, g.ARTICLE_LIKE_COUNT).Val())
	assert.Empty(t, env.rdb.HGetAll(rctx, g.COMMENT_LIKE_COUNT).Val())
}

// 前台首页统计 + Redis 中的访问量
func TestFrontGetHomeInfo(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/home", (&Front{}).GetHomeInfo)

	assert.Nil(t, env.db.Create(&model.Article{Title: "公开", Status: model.STATUS_PUBLIC}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "草稿", Status: model.STATUS_DRAFT}).Error)
	assert.Nil(t, env.db.Create(&model.Category{Name: "后端"}).Error)
	assert.Nil(t, env.db.Create(&model.Tag{Name: "Go"}).Error)
	assert.Nil(t, env.db.Create(&model.Config{Key: "about", Value: "旧简介"}).Error)
	env.rdb.Set(rctx, g.VIEW_COUNT, 233, 0)

	resp := env.do(t, http.MethodGet, "/front/home", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var data model.FrontHomeVO
	decodeData(t, resp.Data, &data)
	assert.Equal(t, int64(1), data.ArticleCount, "只统计已发布的文章")
	assert.Equal(t, int64(1), data.CategoryCount)
	assert.Equal(t, int64(1), data.TagCount)
	assert.Equal(t, int64(233), data.ViewCount, "访问量不在统计缓存里, 每次都读最新的")
	assert.Equal(t, "旧简介", data.Config["about"])

	// 统计数缓存 1 分钟: 期间新发的文章不会立刻反映
	assert.Nil(t, env.db.Create(&model.Article{Title: "再发一篇", Status: model.STATUS_PUBLIC}).Error)
	resp = env.do(t, http.MethodGet, "/front/home", nil)
	decodeData(t, resp.Data, &data)
	assert.Equal(t, int64(1), data.ArticleCount)

	// 缓存过期 / 被删后回到实时数字
	env.rdb.Del(rctx, g.FRONT_STATS)
	resp = env.do(t, http.MethodGet, "/front/home", nil)
	decodeData(t, resp.Data, &data)
	assert.Equal(t, int64(2), data.ArticleCount)

	// 配置走单独的缓存: 改完配置清了 config 缓存就立刻生效, 不用等统计缓存
	assert.Nil(t, env.db.Model(&model.Config{}).Where("key", "about").Update("value", "新简介").Error)
	resp = env.do(t, http.MethodGet, "/front/home", nil)
	decodeData(t, resp.Data, &data)
	assert.Equal(t, "旧简介", data.Config["about"])
	env.rdb.Del(rctx, g.CONFIG)
	resp = env.do(t, http.MethodGet, "/front/home", nil)
	decodeData(t, resp.Data, &data)
	assert.Equal(t, "新简介", data.Config["about"])
}

// Redis 挂掉时首页仍然可用: 统计和配置各自回退到数据库, 只是不再缓存
func TestFrontGetHomeInfoWithoutRedis(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/home", (&Front{}).GetHomeInfo)
	assert.Nil(t, env.db.Create(&model.Article{Title: "公开", Status: model.STATUS_PUBLIC}).Error)

	env.mr.Close()

	resp := env.do(t, http.MethodGet, "/front/home", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var data model.FrontHomeVO
	decodeData(t, resp.Data, &data)
	assert.Equal(t, int64(1), data.ArticleCount)
	assert.Equal(t, int64(0), data.ViewCount, "Redis 不可读时访问量只能显示 0")
}

// 前台的几个只读列表接口
func TestFrontSimpleLists(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/tag/list", (&Front{}).GetTagList)
	env.engine.GET("/front/category/list", (&Front{}).GetCategoryList)
	env.engine.GET("/front/message/list", (&Front{}).GetMessageList)
	env.engine.GET("/front/link/list", (&Front{}).GetLinkList)

	tag := model.Tag{Name: "Go"}
	assert.Nil(t, env.db.Create(&tag).Error)
	category := model.Category{Name: "后端"}
	assert.Nil(t, env.db.Create(&category).Error)
	// 前台标签 / 分类的文章数只统计公开文章, 草稿不计 (后台管理页才含草稿)
	assert.Nil(t, env.db.Create(&model.Article{Title: "已发布", CategoryId: category.ID, Status: 1, Tags: []*model.Tag{&tag}}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "草稿", CategoryId: category.ID, Status: 3, Tags: []*model.Tag{&tag}}).Error)
	_, err := model.SaveMessage(env.db, "已审核", "", "内容", "", "", 10, true)
	assert.Nil(t, err)
	_, err = model.SaveMessage(env.db, "待审核", "", "内容", "", "", 10, false)
	assert.Nil(t, err)
	_, err = model.SaveOrUpdateLink(env.db, 0, "友链", "", "https://test.com", "简介")
	assert.Nil(t, err)

	var tags []model.TagVO
	decodeData(t, env.do(t, http.MethodGet, "/front/tag/list", nil).Data, &tags)
	assert.Len(t, tags, 1)
	assert.Equal(t, 1, tags[0].ArticleCount)

	var categories []model.CategoryVO
	decodeData(t, env.do(t, http.MethodGet, "/front/category/list", nil).Data, &categories)
	assert.Len(t, categories, 1)
	assert.Equal(t, 1, categories[0].ArticleCount)

	// 前台只展示审核通过的留言
	var messages []model.Message
	decodeData(t, env.do(t, http.MethodGet, "/front/message/list", nil).Data, &messages)
	assert.Len(t, messages, 1)
	assert.Equal(t, "已审核", messages[0].Nickname)

	var links []model.FriendLink
	decodeData(t, env.do(t, http.MethodGet, "/front/link/list", nil).Data, &links)
	assert.Len(t, links, 1)
}

// 前台这几个列表是全量返回的, 不能被 Paginate 的 100 条上限截断
func TestFrontSimpleListsReturnMoreThan100(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/tag/list", (&Front{}).GetTagList)
	env.engine.GET("/front/category/list", (&Front{}).GetCategoryList)
	env.engine.GET("/front/message/list", (&Front{}).GetMessageList)
	env.engine.GET("/front/link/list", (&Front{}).GetLinkList)

	const n = 120
	for i := 0; i < n; i++ {
		assert.Nil(t, env.db.Create(&model.Tag{Name: "tag" + itoa(i)}).Error)
		assert.Nil(t, env.db.Create(&model.Category{Name: "cate" + itoa(i)}).Error)
		_, err := model.SaveMessage(env.db, "u"+itoa(i), "", "内容", "", "", 10, true)
		assert.Nil(t, err)
		_, err = model.SaveOrUpdateLink(env.db, 0, "link"+itoa(i), "", "https://test.com", "简介")
		assert.Nil(t, err)
	}

	var tags []model.TagVO
	decodeData(t, env.do(t, http.MethodGet, "/front/tag/list", nil).Data, &tags)
	assert.Len(t, tags, n)

	var categories []model.CategoryVO
	decodeData(t, env.do(t, http.MethodGet, "/front/category/list", nil).Data, &categories)
	assert.Len(t, categories, n)

	var messages []model.Message
	decodeData(t, env.do(t, http.MethodGet, "/front/message/list", nil).Data, &messages)
	assert.Len(t, messages, n)

	var links []model.FriendLink
	decodeData(t, env.do(t, http.MethodGet, "/front/link/list", nil).Data, &links)
	assert.Len(t, links, n)
}

// 前台文章列表: 只出公开且未删除的文章, 支持分类和标签过滤
func TestFrontGetArticleList(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/list", (&Front{}).GetArticleList)

	category := model.Category{Name: "后端"}
	assert.Nil(t, env.db.Create(&category).Error)
	tag := model.Tag{Name: "Go"}
	assert.Nil(t, env.db.Create(&tag).Error)

	assert.Nil(t, env.db.Create(&model.Article{
		Title: "公开", Status: model.STATUS_PUBLIC, CategoryId: category.ID, Tags: []*model.Tag{&tag},
	}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "私密", Status: model.STATUS_SECRET}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "回收站", Status: model.STATUS_PUBLIC, IsDelete: true}).Error)

	// 返回分页结构: 前台要靠 total 渲染分页器
	var page PageResult[model.Article]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/list?page_num=1&page_size=10", nil).Data, &page)
	assert.Len(t, page.List, 1)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "公开", page.List[0].Title)

	// 分类 / 标签过滤
	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/list?page_num=1&page_size=10&category_id="+itoa(category.ID), nil).Data, &page)
	assert.Len(t, page.List, 1)
	assert.Equal(t, int64(1), page.Total)

	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/list?page_num=1&page_size=10&tag_id="+itoa(tag.ID), nil).Data, &page)
	assert.Len(t, page.List, 1)
}

// 分页: 总数是过滤后的总数, 不是当页条数
func TestFrontGetArticleListPaging(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/list", (&Front{}).GetArticleList)

	for i := 0; i < 12; i++ {
		assert.Nil(t, env.db.Create(&model.Article{
			Title: "公开" + itoa(i), Status: model.STATUS_PUBLIC,
		}).Error)
	}

	var page PageResult[model.Article]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/list?page_num=1&page_size=5", nil).Data, &page)
	assert.Len(t, page.List, 5)
	assert.Equal(t, int64(12), page.Total)

	// 第三页只剩 2 条, 但 total 不变
	decodeData(t, env.do(t, http.MethodGet, "/front/article/list?page_num=3&page_size=5", nil).Data, &page)
	assert.Len(t, page.List, 2)
	assert.Equal(t, int64(12), page.Total)

	// 超出范围的页码返回空列表而不是报错
	decodeData(t, env.do(t, http.MethodGet, "/front/article/list?page_num=99&page_size=5", nil).Data, &page)
	assert.Empty(t, page.List)
	assert.Equal(t, int64(12), page.Total)
}

// 列表只带正文开头做摘要, 不传整篇 Markdown
func TestFrontGetArticleListExcerpt(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/list", (&Front{}).GetArticleList)

	long := "```go\nfunc main() {}\n```\n" + strings.Repeat("正文", 5000)
	assert.Nil(t, env.db.Create(&model.Article{Title: "长文", Status: model.STATUS_PUBLIC, Content: long}).Error)

	var page PageResult[model.Article]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/list?page_num=1&page_size=10", nil).Data, &page)
	assert.Len(t, page.List, 1)
	got := page.List[0].Content
	assert.Equal(t, listExcerptRunes, utf8.RuneCountInString(got))
	assert.NotContains(t, got, "func main")
	assert.True(t, utf8.ValidString(got))

	// 阅读时长按完整正文算: 摘要只有 400 字, 拿摘要算每篇都是 1 分钟
	want := (utf8.RuneCountInString(strings.Join(strings.Fields(long), "")) + 399) / 400
	assert.Equal(t, want, page.List[0].ReadingMinutes)
	assert.Greater(t, page.List[0].ReadingMinutes, 1)
}

func TestListExcerpt(t *testing.T) {
	assert.Equal(t, "开头 ", listExcerpt("开头 ```\n没闭合的代码"))
	assert.Equal(t, "短文", listExcerpt("短文"))
	assert.Equal(t, "a   b", listExcerpt("a ```x``` b"))
}

// 文章详情: 同标签推荐不够时, 用同分类的公开文章补足
func TestFrontGetArticleInfoRecommendFallback(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/:id", (&Front{}).GetArticleInfo)

	cat := model.Category{Name: "后端"}
	assert.Nil(t, env.db.Create(&cat).Error)
	tag := model.Tag{Name: "Go"}
	assert.Nil(t, env.db.Create(&tag).Error)

	cur := model.Article{Title: "当前", Status: model.STATUS_PUBLIC, CategoryId: cat.ID, Tags: []*model.Tag{&tag}}
	tagged := model.Article{Title: "同标签", Status: model.STATUS_PUBLIC, CategoryId: cat.ID, Tags: []*model.Tag{&tag}}
	catOnly := model.Article{Title: "同分类", Status: model.STATUS_PUBLIC, CategoryId: cat.ID}
	for _, a := range []*model.Article{&cur, &tagged, &catOnly} {
		assert.Nil(t, env.db.Create(a).Error)
	}

	var data model.BlogArticleVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/"+itoa(cur.ID), nil).Data, &data)
	assert.Len(t, data.RecommendArticles, 2)
	assert.Equal(t, tagged.ID, data.RecommendArticles[0].ID, "同标签的排前面")
	assert.Equal(t, catOnly.ID, data.RecommendArticles[1].ID, "不够的用同分类补足")
}

// 文章详情: 附带上下篇/推荐/最新, 且浏览量 +1
func TestFrontGetArticleInfo(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/:id", (&Front{}).GetArticleInfo)

	tag := model.Tag{Name: "Go"}
	assert.Nil(t, env.db.Create(&tag).Error)
	a1 := model.Article{Title: "第一篇", Status: model.STATUS_PUBLIC, Tags: []*model.Tag{&tag}}
	a2 := model.Article{Title: "第二篇", Status: model.STATUS_PUBLIC, Tags: []*model.Tag{&tag}}
	a3 := model.Article{Title: "第三篇", Status: model.STATUS_PUBLIC, Tags: []*model.Tag{&tag}}
	assert.Nil(t, env.db.Create(&a1).Error)
	assert.Nil(t, env.db.Create(&a2).Error)
	assert.Nil(t, env.db.Create(&a3).Error)

	resp := env.do(t, http.MethodGet, "/front/article/"+itoa(a2.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var data model.BlogArticleVO
	decodeData(t, resp.Data, &data)
	assert.Equal(t, "第二篇", data.Title)
	assert.Equal(t, a1.ID, data.LastArticle.ID)
	assert.Equal(t, a3.ID, data.NextArticle.ID)
	assert.Len(t, data.RecommendArticles, 2, "同标签的其他文章")
	assert.Len(t, data.NewestArticles, 3)
	assert.Equal(t, int64(1), data.ViewCount, "访问一次浏览量 +1")

	// 同一访客再访问一次不再计数, 否则刷新就能刷量
	decodeData(t, env.do(t, http.MethodGet, "/front/article/"+itoa(a2.ID), nil).Data, &data)
	assert.Equal(t, int64(1), data.ViewCount)

	// 换一个访客(不同 IP)才继续累加
	resp = env.doWithHeader(t, http.MethodGet, "/front/article/"+itoa(a2.ID), nil,
		map[string]string{"X-Real-IP": "10.0.0.9"})
	decodeData(t, resp.Data, &data)
	assert.Equal(t, int64(2), data.ViewCount)

	// 去重窗口过期后同一访客可以再计一次
	env.mr.FastForward(articleViewInterval + time.Second)
	decodeData(t, env.do(t, http.MethodGet, "/front/article/"+itoa(a2.ID), nil).Data, &data)
	assert.Equal(t, int64(3), data.ViewCount)

	// 私密文章拿不到
	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(&secret).Error)
	resp = env.do(t, http.MethodGet, "/front/article/"+itoa(secret.ID), nil)
	assert.Equal(t, g.ErrResourceNotExist.Code(), resp.Code)

	// 非法 id
	resp = env.do(t, http.MethodGet, "/front/article/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 详情返回同专栏文章: 按专栏序号升序, 私密文章和其他专栏不混进来
func TestFrontGetArticleInfoSeries(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/:id", (&Front{}).GetArticleInfo)

	s2 := model.Article{Title: "系列二", Status: model.STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 2}
	s1 := model.Article{Title: "系列一", Status: model.STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 1}
	s3 := model.Article{Title: "系列三", Status: model.STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 3}
	other := model.Article{Title: "别的专栏", Status: model.STATUS_PUBLIC, Series: "Vue 入门", SeriesOrder: 1}
	secret := model.Article{Title: "系列私密", Status: model.STATUS_SECRET, Series: "Go 进阶", SeriesOrder: 4}
	for _, a := range []*model.Article{&s2, &s1, &s3, &other, &secret} {
		assert.Nil(t, env.db.Create(a).Error)
	}

	var data model.BlogArticleVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/"+itoa(s2.ID), nil).Data, &data)
	assert.Equal(t, "Go 进阶", data.Series)
	assert.Equal(t, 2, data.SeriesOrder)

	ids := make([]int, 0, len(data.SeriesArticles))
	for _, item := range data.SeriesArticles {
		ids = append(ids, item.ID)
	}
	assert.Equal(t, []int{s1.ID, s2.ID, s3.ID}, ids)
}

// 归档列表
func TestFrontGetArchiveList(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/archive", (&Front{}).GetArchiveList)

	assert.Nil(t, env.db.Create(&model.Article{Title: "公开", Status: model.STATUS_PUBLIC}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "私密", Status: model.STATUS_SECRET}).Error)

	resp := env.do(t, http.MethodGet, "/front/article/archive?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page ArchivePageVO
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "公开", page.List[0].Title)
	assert.NotZero(t, page.List[0].ID)
	assert.False(t, page.FirstMonthContinued)
	assert.False(t, page.LastMonthContinued)
}

// 归档分组的跨页标记由后端判断: 直接打开第 2 页(没经过第 1 页)时,
// 也要知道第一个月是上一页剩下的、最后一组是不是同月还有更旧的文章
func TestFrontArchiveMonthContinuation(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/archive", (&Front{}).GetArchiveList)

	create := func(title string, at time.Time) {
		assert.Nil(t, env.db.Create(&model.Article{
			Model:  model.Model{CreatedAt: at},
			Title:  title,
			Status: model.STATUS_PUBLIC,
		}).Error)
	}
	create("二月一", time.Date(2026, time.February, 1, 12, 0, 0, 0, time.Local))
	create("一月三", time.Date(2026, time.January, 3, 12, 0, 0, 0, time.Local))
	create("一月二", time.Date(2026, time.January, 2, 12, 0, 0, 0, time.Local))
	create("一月一", time.Date(2026, time.January, 1, 12, 0, 0, 0, time.Local))

	// 第一页: [二月一, 一月三]。二月只有一条, 最后一个分组(一月)还有更旧的
	var page1 ArchivePageVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/archive?page_num=1&page_size=2", nil).Data, &page1)
	assert.Len(t, page1.List, 2)
	assert.Equal(t, "二月一", page1.List[0].Title)
	assert.Equal(t, "一月三", page1.List[1].Title)
	assert.False(t, page1.FirstMonthContinued)
	assert.True(t, page1.LastMonthContinued)

	// 第二页: [一月二, 一月一]。第一个分组同月还有更新的(一月三)
	var page2 ArchivePageVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/archive?page_num=2&page_size=2", nil).Data, &page2)
	assert.Len(t, page2.List, 2)
	assert.Equal(t, "一月二", page2.List[0].Title)
	assert.Equal(t, "一月一", page2.List[1].Title)
	assert.True(t, page2.FirstMonthContinued)
	assert.False(t, page2.LastMonthContinued)
}

// 搜索文章: 命中标题或内容, 结果里关键字被高亮包裹
func TestFrontSearchArticle(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)

	assert.Nil(t, env.db.Create(&model.Article{
		Title: "Go 并发编程", Content: "goroutine 与 channel", Status: model.STATUS_PUBLIC,
	}).Error)
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "中文标题", Content: "这里讲的是数据库索引的原理, 索引很重要", Status: model.STATUS_PUBLIC,
	}).Error)
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "私密文章", Content: "索引", Status: model.STATUS_SECRET,
	}).Error)

	var result []ArticleSearchVO

	// 关键字为空时直接返回空列表
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search", nil).Data, &result)
	assert.Empty(t, result)

	// 命中标题
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword=并发", nil).Data, &result)
	assert.Len(t, result, 1)
	assert.Contains(t, result[0].Title, "<mark>并发</mark>")

	// 命中内容(含中文截取), 私密文章不参与搜索
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword=索引", nil).Data, &result)
	assert.Len(t, result, 1)
	assert.Contains(t, result[0].Content, "<mark>索引</mark>")

	// 没有命中
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword=不存在的词", nil).Data, &result)
	assert.Empty(t, result)
}

// % 和 _ 按字面搜: 以前搜「100%」会命中所有文章, 搜「a_b」会命中 axb
func TestFrontSearchArticleLiteralWildcards(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)

	for _, a := range []model.Article{
		{Title: "进度 100%", Content: "完成", Status: model.STATUS_PUBLIC},
		{Title: "进度 1000", Content: "未完成", Status: model.STATUS_PUBLIC},
		{Title: "snake_case 命名", Content: "", Status: model.STATUS_PUBLIC},
		{Title: "snakexcase", Content: "", Status: model.STATUS_PUBLIC},
		{Title: "感叹号!", Content: "", Status: model.STATUS_PUBLIC},
	} {
		assert.Nil(t, env.db.Create(&a).Error)
	}

	cases := map[string]int{"100%": 1, "%": 1, "snake_case": 1, "_": 1, "!": 1, "100": 2}
	for kw, want := range cases {
		var result []ArticleSearchVO
		decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword="+url.QueryEscape(kw), nil).Data, &result)
		assert.Len(t, result, want, kw)
	}
}

// 独立搜索页: 分页返回, 越界页为空但 total 仍是全部命中数
func TestFrontSearchArticlePage(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	for i := 0; i < 12; i++ {
		assert.Nil(t, env.db.Create(&model.Article{
			Title: "分页测试", Content: "分页关键字", Status: model.STATUS_PUBLIC,
		}).Error)
	}
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "私密", Content: "分页关键字", Status: model.STATUS_SECRET,
	}).Error)

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=分页&page_num=1&page_size=5", nil).Data, &page)
	assert.Equal(t, int64(12), page.Total, "私密文章不参与搜索")
	assert.Len(t, page.List, 5)

	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=分页&page_num=3&page_size=5", nil).Data, &page)
	assert.Len(t, page.List, 2)

	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=分页&page_num=9&page_size=5", nil).Data, &page)
	assert.Empty(t, page.List)
	assert.Equal(t, int64(12), page.Total)

	// 关键字为空时不查库, 返回空页
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page", nil).Data, &page)
	assert.Empty(t, page.List)
	assert.Equal(t, int64(0), page.Total)
}

// 搜索页按专栏筛选: 只返回该专栏的公开文章, 不传专栏时不受影响
func TestFrontSearchArticlePageBySeries(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	inSeries := &model.Article{Title: "Golang 入门", Content: "goroutine", Series: "Go 进阶", Status: model.STATUS_PUBLIC}
	other := &model.Article{Title: "Golang 并发", Content: "channel", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(inSeries).Error)
	assert.Nil(t, env.db.Create(other).Error)

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=golang&series=Go+%E8%BF%9B%E9%98%B6", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Len(t, page.List, 1)
	assert.Equal(t, inSeries.ID, page.List[0].ID)

	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=golang", nil).Data, &page)
	assert.Equal(t, int64(2), page.Total)
}

// 删除自己的评论: 只能删自己的, 删顶级评论连带回复, 点赞计数与备份快照一起清
func TestFrontDeleteOwnComment(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.DELETE("/front/comment/:id", (&Front{}).DeleteMyComment)

	mine, err := model.AddComment(env.db, 7, model.TYPE_ARTICLE, 1, "我的评论", true)
	assert.Nil(t, err)
	reply, err := model.ReplyComment(env.db, 8, 7, mine.ID, "别人的回复", true)
	assert.Nil(t, err)
	other, err := model.AddComment(env.db, 8, model.TYPE_ARTICLE, 1, "别人的评论", true)
	assert.Nil(t, err)

	// 点赞计数与备份表里各留一份, 删除后要一起清
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(mine.ID), 2)
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(reply.ID), 1)
	myLikeKey := g.COMMENT_USER_LIKE_SET + "7"
	otherLikeKey := g.COMMENT_USER_LIKE_SET + "8"
	assert.Nil(t, model.SaveCounterSnapshots(env.db, []model.CounterSnapshot{
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(mine.ID)},
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(reply.ID)},
		{Key: myLikeKey, Member: itoa(mine.ID), Count: 1},
		{Key: otherLikeKey, Member: itoa(reply.ID), Count: 1},
	}))

	// 别人的评论不能删
	resp := env.do(t, http.MethodDelete, "/front/comment/"+itoa(other.ID), nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	// 不存在 / 非法 id
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodDelete, "/front/comment/99999", nil).Code)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodDelete, "/front/comment/abc", nil).Code)

	// 删自己的顶层评论: 连同它下面的回复
	resp = env.do(t, http.MethodDelete, "/front/comment/"+itoa(mine.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data, "顶级评论 + 1 条回复")

	var left []model.Comment
	assert.Nil(t, env.db.Find(&left).Error)
	assert.Len(t, left, 1)
	assert.Equal(t, other.ID, left[0].ID)

	for _, id := range []int{mine.ID, reply.ID} {
		assert.False(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, itoa(id)).Val())
	}
	snapshots, err := model.GetCounterSnapshots(env.db, g.COMMENT_LIKE_COUNT)
	assert.Nil(t, err)
	assert.Empty(t, snapshots)
	// 用户点赞集合的备份也要清, 否则 Redis 丢过一次会把已删评论补回点赞列表
	for _, key := range []string{myLikeKey, otherLikeKey} {
		setSnaps, err := model.GetCounterSnapshots(env.db, key)
		assert.Nil(t, err)
		assert.Empty(t, setSnaps, key)
	}
}

// 搜索结果带发布日期与分类: 结果列表里只有标题和摘要时分不清新旧、看不出归属
func TestFrontSearchArticlePageCarriesMeta(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	category := model.Category{Name: "后端"}
	assert.Nil(t, env.db.Create(&category).Error)
	createdAt := time.Date(2026, 3, 5, 15, 0, 0, 0, time.Local)
	article := &model.Article{Title: "元信息关键字", Content: "内容", Status: model.STATUS_PUBLIC, CategoryId: category.ID}
	assert.Nil(t, env.db.Create(article).Error)
	assert.Nil(t, env.db.Model(article).UpdateColumn("created_at", createdAt).Error)

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=元信息", nil).Data, &page)
	require.Len(t, page.List, 1)
	assert.Equal(t, createdAt.Unix(), page.List[0].CreatedAt.Unix())
	require.NotNil(t, page.List[0].Category)
	assert.Equal(t, "后端", page.List[0].Category.Name)
}

// 归档年份入口: 年份倒序, 并给出该年第一篇文章落在第几页
func TestFrontArchiveYears(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/archive/years", (&Front{}).GetArchiveYears)

	mk := func(title string, at time.Time, status int, isDelete bool) {
		a := &model.Article{Title: title, Status: status, IsDelete: isDelete}
		assert.Nil(t, env.db.Create(a).Error)
		assert.Nil(t, env.db.Model(a).UpdateColumn("created_at", at).Error)
	}
	at := func(year, month int) time.Time {
		return time.Date(year, time.Month(month), 1, 12, 0, 0, 0, time.Local)
	}
	// 2026 三篇, 2025 两篇, 2024 一篇; 每页 2 条时 2025 从第 2 页开始, 2024 从第 3 页
	mk("2026 a", at(2026, 5), model.STATUS_PUBLIC, false)
	mk("2026 b", at(2026, 4), model.STATUS_PUBLIC, false)
	mk("2026 c", at(2026, 3), model.STATUS_PUBLIC, false)
	mk("2025 a", at(2025, 9), model.STATUS_PUBLIC, false)
	mk("2025 b", at(2025, 8), model.STATUS_PUBLIC, false)
	mk("2024 a", at(2024, 1), model.STATUS_PUBLIC, false)
	mk("2026 私密", at(2026, 1), model.STATUS_SECRET, false)
	mk("2025 回收站", at(2025, 1), model.STATUS_PUBLIC, true)

	var years []ArchiveYearVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/archive/years?page_size=2", nil).Data, &years)
	assert.Equal(t, []ArchiveYearVO{
		{Year: "2026", Count: 3, PageNum: 1},
		{Year: "2025", Count: 2, PageNum: 2},
		{Year: "2024", Count: 1, PageNum: 3},
	}, years)

	// 不传 page_size 用默认 50: 所有年份都在第 1 页
	decodeData(t, env.do(t, http.MethodGet, "/front/article/archive/years", nil).Data, &years)
	assert.Equal(t, 1, years[0].PageNum)
	assert.Equal(t, 1, years[2].PageNum)

	for _, raw := range []string{"0", "-1", "101", "abc"} {
		resp := env.do(t, http.MethodGet, "/front/article/archive/years?page_size="+raw, nil)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code, raw)
	}
}

// 日期筛选按服务器本地时区解析: 库里存的是本地墙上时间, 用 UTC 解析会错开时区偏移,
// 东八区服务器上会变成当天 08:00, 上午发布的文章就查不到了
func TestParseDateRangeUsesLocalTime(t *testing.T) {
	from, to, err := parseDateRange("2026-03-05", "2026-03-05")
	assert.Nil(t, err)
	assert.Equal(t, time.Local, from.Location())
	assert.Equal(t, time.Local, to.Location())
	assert.Equal(t, 5, from.Day())
	assert.Equal(t, 0, from.Hour())
	// 结束日按次日零点做开区间
	assert.Equal(t, 6, to.Day())
	assert.Equal(t, 0, to.Hour())
}

// 搜索排序: sort=new 按发布时间倒序, 不传时标题命中优先
func TestFrontSearchArticlePageSortNew(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	now := time.Now()
	// 标题命中的更旧, 正文命中的更新: 两种排序结果相反
	oldTitle := &model.Article{Title: "排序关键字 标题命中", Content: "无关", Status: model.STATUS_PUBLIC}
	newBody := &model.Article{Title: "随笔", Content: "排序关键字", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(oldTitle).Error)
	assert.Nil(t, env.db.Create(newBody).Error)
	assert.Nil(t, env.db.Model(oldTitle).UpdateColumn("created_at", now.Add(-48*time.Hour)).Error)
	assert.Nil(t, env.db.Model(newBody).UpdateColumn("created_at", now.Add(-time.Hour)).Error)

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=排序", nil).Data, &page)
	assert.Equal(t, oldTitle.ID, page.List[0].ID, "默认相关度: 标题命中优先")

	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=排序&sort=new", nil).Data, &page)
	assert.Equal(t, newBody.ID, page.List[0].ID, "sort=new: 按发布时间倒序")
}

// 搜索页按发布日期过滤: 起止都含当天, 格式错 / 起止颠倒直接报参数错误
func TestFrontSearchArticlePageDateRange(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	at := func(day, hour int) time.Time {
		return time.Date(2026, time.Month(3), day, hour, 0, 0, 0, time.Local)
	}
	titles := []string{"日期关键字 早", "日期关键字 中", "日期关键字 晚"}
	created := []time.Time{time.Date(2026, time.February, 27, 10, 0, 0, 0, time.Local), at(5, 12), at(20, 9)}
	ids := make([]int, len(titles))
	for i, title := range titles {
		a := &model.Article{Title: title, Content: "日期关键字", Status: model.STATUS_PUBLIC}
		assert.Nil(t, env.db.Create(a).Error)
		assert.Nil(t, env.db.Model(a).UpdateColumn("created_at", created[i]).Error)
		ids[i] = a.ID
	}
	idOf := func(list []ArticleSearchVO) []int {
		out := make([]int, 0, len(list))
		for _, a := range list {
			out = append(out, a.ID)
		}
		return out
	}

	var page PageResult[ArticleSearchVO]
	// 3-01 到 3-10: 只留中间的, 结束日当天也算
	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/search/page?keyword=日期&date_from=2026-03-01&date_to=2026-03-10", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, []int{ids[1]}, idOf(page.List))

	// 只给起始日期
	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/search/page?keyword=日期&date_from=2026-03-06", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, []int{ids[2]}, idOf(page.List))

	// 只给截止日期: 3-05 当天 12 点也要算进来
	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/search/page?keyword=日期&date_to=2026-03-05", nil).Data, &page)
	assert.Equal(t, int64(2), page.Total)
	assert.ElementsMatch(t, []int{ids[0], ids[1]}, idOf(page.List))

	for _, path := range []string{
		"/front/article/search/page?keyword=日期&date_from=2026-3-1",
		"/front/article/search/page?keyword=日期&date_to=不是日期",
		"/front/article/search/page?keyword=日期&date_from=2026-03-10&date_to=2026-03-09",
	} {
		assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, path, nil).Code, path)
	}
}

// 搜索页按分类筛选: 只返回该分类下命中的公开文章, total 也只算这一类
func TestFrontSearchArticlePageCategoryFilter(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	goCat := &model.Category{Name: "Go"}
	vueCat := &model.Category{Name: "Vue"}
	assert.Nil(t, env.db.Create(goCat).Error)
	assert.Nil(t, env.db.Create(vueCat).Error)

	for _, a := range []model.Article{
		{Title: "并发关键字 A", Content: "并发关键字", Status: model.STATUS_PUBLIC, CategoryId: goCat.ID},
		{Title: "并发关键字 B", Content: "并发关键字", Status: model.STATUS_PUBLIC, CategoryId: goCat.ID},
		{Title: "并发关键字 C", Content: "并发关键字", Status: model.STATUS_PUBLIC, CategoryId: vueCat.ID},
		{Title: "并发关键字 D", Content: "并发关键字", Status: model.STATUS_SECRET, CategoryId: goCat.ID},
	} {
		assert.Nil(t, env.db.Create(&a).Error)
	}

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet,
		fmt.Sprintf("/front/article/search/page?keyword=并发&category_id=%d", goCat.ID), nil).Data, &page)
	assert.Equal(t, int64(2), page.Total)
	assert.Len(t, page.List, 2)

	// 不传分类仍是全部分类, 私密文章始终不参与
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search/page?keyword=并发", nil).Data, &page)
	assert.Equal(t, int64(3), page.Total)
}

// 搜索页按标签筛选: 多标签文章只算一次, 分类和标签可以叠加
func TestFrontSearchArticlePageTagFilter(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	goTag := &model.Tag{Name: "Go"}
	vueTag := &model.Tag{Name: "Vue"}
	goCat := &model.Category{Name: "后端"}
	vueCat := &model.Category{Name: "前端"}
	for _, row := range []any{goTag, vueTag, goCat, vueCat} {
		assert.Nil(t, env.db.Create(row).Error)
	}

	goArticle := &model.Article{Title: "并发关键字 A", Content: "并发关键字", Status: model.STATUS_PUBLIC, CategoryId: goCat.ID}
	both := &model.Article{Title: "并发关键字 B", Content: "并发关键字", Status: model.STATUS_PUBLIC, CategoryId: vueCat.ID}
	vueArticle := &model.Article{Title: "并发关键字 C", Content: "并发关键字", Status: model.STATUS_PUBLIC, CategoryId: vueCat.ID}
	for _, a := range []*model.Article{goArticle, both, vueArticle} {
		assert.Nil(t, env.db.Create(a).Error)
	}
	for _, link := range []model.ArticleTag{
		{ArticleId: goArticle.ID, TagId: goTag.ID},
		{ArticleId: both.ID, TagId: goTag.ID},
		{ArticleId: both.ID, TagId: vueTag.ID},
		{ArticleId: vueArticle.ID, TagId: vueTag.ID},
	} {
		assert.Nil(t, env.db.Create(&link).Error)
	}

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet,
		fmt.Sprintf("/front/article/search/page?keyword=并发&tag_id=%d", goTag.ID), nil).Data, &page)
	// B 同时挂着 Go 标签也只出现一次
	assert.Equal(t, int64(2), page.Total)
	assert.Len(t, page.List, 2)

	// 叠加分类: 只有 A 同时属于「后端」分类和 Go 标签
	decodeData(t, env.do(t, http.MethodGet,
		fmt.Sprintf("/front/article/search/page?keyword=并发&tag_id=%d&category_id=%d", goTag.ID, goCat.ID), nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Len(t, page.List, 1)
}

// 搜索结果前台是用 v-html 渲染的, 关键字和正文都必须转义后再插高亮标签
func TestFrontSearchArticleEscapesHTML(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)

	assert.Nil(t, env.db.Create(&model.Article{
		Title:   "<b>加粗标题</b> 注入测试",
		Content: "正文里也有 <script>alert(1)</script> 这样的内容",
		Status:  model.STATUS_PUBLIC,
	}).Error)

	var result []ArticleSearchVO

	// 文章自带的标签要被转义
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword=注入测试", nil).Data, &result)
	assert.Len(t, result, 1)
	assert.NotContains(t, result[0].Title, "<b>")
	assert.Contains(t, result[0].Title, "&lt;b&gt;")
	assert.Contains(t, result[0].Title, "<mark>注入测试</mark>", "高亮标签本身要保留")
	assert.NotContains(t, result[0].Content, "<script>")

	// 关键字自身带标签时, 不能被当成 HTML 输出
	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/search?keyword="+url.QueryEscape("<script>alert(1)</script>"), nil).Data, &result)
	assert.Len(t, result, 1)
	assert.NotContains(t, result[0].Content, "<script>")
	assert.Contains(t, result[0].Content, "&lt;script&gt;alert(1)&lt;/script&gt;")
}

// 关键字首尾空白不算内容: 带空格也要命中, 只敲空格等于没输关键字
func TestFrontSearchArticleTrimsKeyword(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	assert.Nil(t, env.db.Create(&model.Article{
		Title: "Go 并发编程", Content: "goroutine", Status: model.STATUS_PUBLIC,
	}).Error)

	var result []ArticleSearchVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword="+url.QueryEscape("  并发  "), nil).Data, &result)
	assert.Len(t, result, 1)
	assert.Contains(t, result[0].Title, "<mark>并发</mark>")

	// 纯空白按空关键字处理: 不查库, 直接返回空列表
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword="+url.QueryEscape("   "), nil).Data, &result)
	assert.Empty(t, result)

	var page PageResult[ArticleSearchVO]
	decodeData(t, env.do(t, http.MethodGet,
		"/front/article/search/page?keyword="+url.QueryEscape(" 并发 "), nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Len(t, page.List, 1)
}

// 超长关键字直接拒绝, 不给 LIKE 和高亮逻辑送一个几 MB 的字符串
func TestFrontSearchArticleRejectsLongKeyword(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)
	env.engine.GET("/front/article/search/page", (&Front{}).SearchArticlePage)

	// 刚好到上限只是照常搜(没有命中), 不算错
	var result []ArticleSearchVO
	resp := env.do(t, http.MethodGet,
		"/front/article/search?keyword="+url.QueryEscape(strings.Repeat("字", searchKeywordMaxRunes)), nil)
	assert.Equal(t, g.OkResult.Code(), resp.Code)
	decodeData(t, resp.Data, &result)
	assert.Empty(t, result)

	long := url.QueryEscape(strings.Repeat("字", searchKeywordMaxRunes+1))
	for _, path := range []string{"/front/article/search?keyword=", "/front/article/search/page?keyword="} {
		resp := env.do(t, http.MethodGet, path+long, nil)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code, path)
		assert.Equal(t, "搜索关键字不能超过 100 个字", resp.Message, path)
	}
}

// 登录用户的昵称等信息, 生产环境由 JWTAuth 预加载
func (e *testEnv) loginAsFullUser(id int, username, nickname string) *model.UserAuth {
	e.user = &model.UserAuth{
		Model:    model.Model{ID: id},
		Username: username,
		UserInfo: &model.UserInfo{Nickname: nickname},
	}
	return e.user
}

// 新增留言: 内容做 HTML 转义, 审核开关由博客配置决定
// 去重按登录用户的昵称, 改请求里的 nickname 绕不过去; 异常的弹幕速度被夹到范围内
func TestFrontSaveMessageDuplicateUsesRealNickname(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/message", (&Front{}).SaveMessage)

	resp := env.do(t, http.MethodPost, "/front/message", map[string]any{"content": "同一条", "speed": 99999})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var message model.Message
	decodeData(t, resp.Data, &message)
	assert.Equal(t, messageSpeedMax, message.Speed)

	resp = env.do(t, http.MethodPost, "/front/message", map[string]any{"nickname": "换个昵称", "content": "同一条"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code, "换了请求里的昵称也要判重")

	resp = env.do(t, http.MethodPost, "/front/message", map[string]any{"content": "负速度", "speed": -5})
	decodeData(t, resp.Data, &message)
	assert.Equal(t, 0, message.Speed)
}

func TestFrontSaveMessage(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/message", (&Front{}).SaveMessage)

	resp := env.do(t, http.MethodPost, "/front/message", map[string]any{
		"nickname": "测试昵称",
		"content":  "<script>alert(1)</script>留言",
		"speed":    10,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var message model.Message
	decodeData(t, resp.Data, &message)
	assert.Equal(t, "测试昵称", message.Nickname, "昵称取自登录用户, 不信前端传的")
	assert.NotContains(t, message.Content, "<script>", "内容要转义, 防 XSS")
	assert.False(t, message.IsReview, "没有配置时按需要审核处理")

	// 评论的审核开关不能影响留言
	assert.Nil(t, env.db.Create(&model.Config{Key: g.CONFIG_IS_COMMENT_REVIEW, Value: "true"}).Error)
	resp = env.do(t, http.MethodPost, "/front/message", map[string]any{
		"nickname": "测试昵称",
		"content":  "第二条留言",
	})
	decodeData(t, resp.Data, &message)
	assert.False(t, message.IsReview, "留言只看 is_message_review")

	// is_message_review 为 true 表示留言免审核, 直接展示 (与后台设置页的选项对应)
	assert.Nil(t, env.db.Create(&model.Config{Key: g.CONFIG_IS_MESSAGE_REVIEW, Value: "true"}).Error)
	resp = env.do(t, http.MethodPost, "/front/message", map[string]any{
		"nickname": "测试昵称",
		"content":  "第三条留言",
	})
	decodeData(t, resp.Data, &message)
	assert.True(t, message.IsReview)

	// 缺少必填字段
	resp = env.do(t, http.MethodPost, "/front/message", map[string]any{"speed": 10})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 反垃圾: 一条内容里链接太多、或同一人短时间重复发同一句话, 直接拒绝
func TestFrontContentAntiSpam(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/comment", (&Front{}).SaveComment)
	env.engine.POST("/front/message", (&Front{}).SaveMessage)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	postComment := func(content string) Response[any] {
		return env.do(t, http.MethodPost, "/front/comment", map[string]any{
			"topic_id": article.ID, "type": 1, "content": content,
		})
	}
	postMessage := func(content string) Response[any] {
		return env.do(t, http.MethodPost, "/front/message", map[string]any{
			"nickname": "测试昵称", "content": content,
		})
	}

	// 4 个链接: 拒绝
	fourLinks := "https://a.com https://b.com https://c.com https://d.com"
	assert.Equal(t, g.ErrRequest.Code(), postComment(fourLinks).Code)

	// 3 个链接: 允许
	threeLinks := "看看 https://a.com https://b.com https://c.com"
	assert.Equal(t, g.SUCCESS, postComment(threeLinks).Code)

	// 同一账号 5 分钟内重复同一句话: 第二次拒绝
	assert.Equal(t, g.SUCCESS, postComment("同一句话").Code)
	assert.Equal(t, g.ErrRequest.Code(), postComment("同一句话").Code)

	// 留言走同一套规则
	assert.Equal(t, g.ErrRequest.Code(), postMessage(fourLinks).Code)
	assert.Equal(t, g.SUCCESS, postMessage("留言同一句话").Code)
	assert.Equal(t, g.ErrRequest.Code(), postMessage("留言同一句话").Code)
}

// 新增评论与回复评论
func TestFrontSaveComment(t *testing.T) {
	env := newTestEnv(t)
	user := env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/comment", (&Front{}).SaveComment)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	// 顶级评论
	resp := env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id": article.ID,
		"type":     1,
		"content":  "<b>写得不错</b>",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var comment model.Comment
	decodeData(t, resp.Data, &comment)
	assert.Equal(t, user.ID, comment.UserId)
	assert.Zero(t, comment.ParentId)
	assert.NotContains(t, comment.Content, "<b>")

	// 回复该评论; 前台看不到待审评论, 回复目标也必须是已过审的
	assert.Nil(t, env.db.Model(&model.Comment{}).Where("id = ?", comment.ID).Update("is_review", true).Error)
	resp = env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id":      article.ID,
		"type":          1,
		"content":       "谢谢",
		"parent_id":     comment.ID,
		"reply_user_id": user.ID,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var reply model.Comment
	decodeData(t, resp.Data, &reply)
	assert.Equal(t, comment.ID, reply.ParentId)
	assert.Equal(t, user.ID, reply.ReplyUserId)

	/*
		审核开关的语义: is_comment_review 是「免审核」而不是「要审核」

		上面没建配置行, GetConfigBool 取到 false, 所以新评论是待审核状态。
		这两条断言是给以后的人看的 —— 名字很像「需要审核」, 真照名字取反会把所有新评论
		藏起来(后台设置页里 true 对应「关闭审核」, 前台又只展示 is_review = true)。
	*/
	assert.False(t, comment.IsReview, "没有配置时按需要审核处理")

	assert.Nil(t, env.db.Create(&model.Config{Key: g.CONFIG_IS_COMMENT_REVIEW, Value: "true"}).Error)
	resp = env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id": article.ID,
		"type":     1,
		"content":  "关掉审核以后发的",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var visible model.Comment
	decodeData(t, resp.Data, &visible)
	assert.True(t, visible.IsReview, "true 表示免审核, 新评论直接可见")

	// 待审评论没有可回复的入口, 直接拿 id 回复也要拒绝
	hidden, err := model.AddComment(env.db, user.ID, 1, article.ID, "待审的楼", false)
	assert.Nil(t, err)
	resp = env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id":      article.ID,
		"type":          1,
		"content":       "回复待审的楼",
		"parent_id":     hidden.ID,
		"reply_user_id": user.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 未登录不能评论
	env.user = nil
	resp = env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id": article.ID, "type": 1, "content": "匿名",
	})
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)
}

// 评论列表: 顶级评论最多带 3 条回复, 点赞数来自 Redis
func TestFrontGetCommentList(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/comment/list", (&Front{}).GetCommentList)
	env.engine.GET("/front/comment/replies/:comment_id", (&Front{}).GetReplyListByCommentId)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	user := model.UserAuth{Username: "u", Password: "x", UserInfo: &model.UserInfo{Nickname: "n"}}
	assert.Nil(t, env.db.Create(&user).Error)

	// 前台只展示审核通过的评论, 所以这里造的数据都是已审核的
	top, err := model.AddComment(env.db, user.ID, 1, article.ID, "顶级评论", true)
	assert.Nil(t, err)
	for i := 0; i < 4; i++ {
		_, err = model.ReplyComment(env.db, user.ID, user.ID, top.ID, "回复"+itoa(i), true)
		assert.Nil(t, err)
	}
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(top.ID), 5)

	resp := env.do(t, http.MethodGet,
		"/front/comment/list?page_num=1&page_size=10&topic_id="+itoa(article.ID)+"&type=1", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[model.CommentVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total, "只统计顶级评论")
	assert.Len(t, page.List[0].ReplyList, 3, "列表里最多带 3 条回复")
	assert.Equal(t, 5, page.List[0].LikeCount)

	// 回复列表接口能拿到全部回复
	var replies []model.CommentVO
	decodeData(t, env.do(t, http.MethodGet,
		"/front/comment/replies/"+itoa(top.ID)+"?page_num=1&page_size=10", nil).Data, &replies)
	assert.Len(t, replies, 4)

	// 非法的评论 id
	resp = env.do(t, http.MethodGet, "/front/comment/replies/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 未审核的评论不出现在前台
	_, err = model.AddComment(env.db, user.ID, 1, article.ID, "待审核", false)
	assert.Nil(t, err)
	decodeData(t, env.do(t, http.MethodGet,
		"/front/comment/list?page_num=1&page_size=10&topic_id="+itoa(article.ID)+"&type=1", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Len(t, page.List, 1)
}

// 回复的点赞数也要填上: 以前只取了顶级评论的, 回复恒为 0,
// 展开更多之后走另一个接口才会变成真实值
func TestFrontCommentListFillsReplyLikeCount(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/comment/list", (&Front{}).GetCommentList)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)
	user := model.UserAuth{Username: "u", Password: "x", UserInfo: &model.UserInfo{Nickname: "n"}}
	assert.Nil(t, env.db.Create(&user).Error)

	top, err := model.AddComment(env.db, user.ID, 1, article.ID, "顶级评论", true)
	assert.Nil(t, err)
	reply, err := model.ReplyComment(env.db, user.ID, user.ID, top.ID, "回复", true)
	assert.Nil(t, err)

	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(top.ID), 5)
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(reply.ID), 3)

	var page PageResult[model.CommentVO]
	decodeData(t, env.do(t, http.MethodGet,
		"/front/comment/list?page_num=1&page_size=10&topic_id="+itoa(article.ID)+"&type=1", nil).Data, &page)

	assert.Len(t, page.List, 1)
	assert.Equal(t, 5, page.List[0].LikeCount)
	assert.Len(t, page.List[0].ReplyList, 1)
	assert.Equal(t, 3, page.List[0].ReplyList[0].LikeCount, "回复的点赞数不能恒为 0")
}

// 评论入参校验: 以前用的是 validate tag, 但项目没注册自定义 validator, 校验完全不生效
func TestFrontSaveCommentValidatesInput(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/comment", (&Front{}).SaveComment)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	cases := []struct {
		name string
		body map[string]any
	}{
		{"type 缺失", map[string]any{"topic_id": article.ID, "content": "内容"}},
		{"type 超出范围", map[string]any{"topic_id": article.ID, "type": 99, "content": "内容"}},
		{"type 为负", map[string]any{"topic_id": article.ID, "type": -1, "content": "内容"}},
		{"content 为空", map[string]any{"topic_id": article.ID, "type": 1, "content": ""}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			resp := env.do(t, http.MethodPost, "/front/comment", c.body)
			assert.Equal(t, g.ErrRequest.Code(), resp.Code)
		})
	}

	var count int64
	assert.Nil(t, env.db.Model(&model.Comment{}).Count(&count).Error)
	assert.Zero(t, count, "非法请求不应该写入任何评论")
}

// 超过列宽的内容给出明确提示, 而不是让 MySQL 报「数据库错误」(SQLite 则会照单全收)。
// 按转义后的长度算: 200 个单引号转义后是 1000 个字符
func TestFrontSaveTooLongContent(t *testing.T) {
	env := newTestEnv(t)
	env.loginAsFullUser(7, "tester", "测试昵称")
	env.engine.POST("/front/comment", (&Front{}).SaveComment)
	env.engine.POST("/front/message", (&Front{}).SaveMessage)
	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	resp := env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id": article.ID, "type": 1, "content": strings.Repeat("'", 200),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "评论太长")

	resp = env.do(t, http.MethodPost, "/front/comment", map[string]any{
		"topic_id": article.ID, "type": 1, "content": strings.Repeat("字", 500),
	})
	assert.Equal(t, g.SUCCESS, resp.Code, "刚好 500 字可以")

	resp = env.do(t, http.MethodPost, "/front/message", map[string]any{
		"nickname": "x", "content": strings.Repeat("长", 256),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "留言太长")

	var count int64
	assert.Nil(t, env.db.Model(&model.Message{}).Count(&count).Error)
	assert.Zero(t, count)
}

// 不存在 / 私密 / 回收站的文章和私密说说返回「资源不存在」, 前台据此跳 404;
// 以前当成「数据库操作异常」, 访客看到一条红色报错和空白页
func TestFrontDetailNotFound(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/:id", (&Front{}).GetArticleInfo)
	env.engine.GET("/front/talk/:id", (&Front{}).GetTalk)

	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET}
	trashed := model.Article{Title: "回收站", Status: model.STATUS_PUBLIC, IsDelete: true}
	assert.Nil(t, env.db.Create(&secret).Error)
	assert.Nil(t, env.db.Create(&trashed).Error)
	privateTalk := model.Talk{Content: "私密说说", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(&privateTalk).Error)

	for _, path := range []string{
		"/front/article/99999",
		"/front/article/" + itoa(secret.ID),
		"/front/article/" + itoa(trashed.ID),
		"/front/talk/" + itoa(privateTalk.ID),
		"/front/talk/99999",
	} {
		resp := env.do(t, http.MethodGet, path, nil)
		assert.Equal(t, g.ErrResourceNotExist.Code(), resp.Code, path)
		assert.Contains(t, resp.Message, "不存在", path)
	}
}

// 前台专栏接口: 列表带文章数, 详情按序号返回公开文章
func TestFrontSeriesAPI(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/series/list", (&Front{}).GetSeriesList)
	env.engine.GET("/front/series", (&Front{}).GetSeriesPage)

	assert.Nil(t, env.db.Create(&model.Article{Title: "二", Status: model.STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 2}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "一", Status: model.STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 1}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "草稿", Status: model.STATUS_DRAFT, Series: "Go 进阶", SeriesOrder: 3}).Error)

	resp := env.do(t, http.MethodGet, "/front/series/list", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.SeriesSummaryVO
	decodeData(t, resp.Data, &list)
	assert.Len(t, list, 1)
	assert.Equal(t, "Go 进阶", list[0].Name)
	assert.Equal(t, 2, list[0].Count)

	resp = env.do(t, http.MethodGet, "/front/series?name="+url.QueryEscape("Go 进阶"), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page model.SeriesPageVO
	decodeData(t, resp.Data, &page)
	assert.Equal(t, "Go 进阶", page.Name)
	assert.Len(t, page.Articles, 2)
	assert.Equal(t, "一", page.Articles[0].Title)
	assert.Equal(t, "二", page.Articles[1].Title)
}

// 随便逛逛: 返回随机公开文章的 id; 没有公开文章时给出可读的错误
func TestFrontRandomArticle(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/random", (&Front{}).GetRandomArticle)

	// 空库: 参数错误, 而不是 500
	resp := env.do(t, http.MethodGet, "/front/article/random", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	pub := model.Article{Title: "公开", Status: model.STATUS_PUBLIC}
	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(&pub).Error)
	assert.Nil(t, env.db.Create(&secret).Error)

	resp = env.do(t, http.MethodGet, "/front/article/random", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var data struct {
		ID int `json:"id"`
	}
	decodeData(t, resp.Data, &data)
	assert.Equal(t, pub.ID, data.ID)
}
