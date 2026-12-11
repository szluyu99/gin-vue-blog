package handle

import (
	"archive/zip"
	"bytes"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func newArticleEnv(t *testing.T) *testEnv {
	t.Helper()

	env := newTestEnv(t)
	api := Article{}
	env.engine.GET("/article/list", api.GetList)
	env.engine.GET("/article/:id", api.GetDetail)
	env.engine.POST("/article", api.SaveOrUpdate)
	env.engine.PUT("/article/soft-delete", api.UpdateSoftDelete)
	env.engine.PUT("/article/top", api.UpdateTop)
	env.engine.PUT("/article/batch/status", api.BatchUpdateStatus)
	env.engine.PUT("/article/batch/category", api.BatchUpdateCategory)
	env.engine.PUT("/article/batch/series", api.BatchUpdateSeries)
	env.engine.PUT("/article/batch/tags", api.BatchUpdateTags)
	env.engine.PUT("/article/publish-now", api.PublishNow)
	env.engine.POST("/article/export", api.Export)
	env.engine.DELETE("/article", api.Delete)
	env.engine.POST("/article/import", api.Import)
	env.engine.GET("/article/revision/list", api.GetRevisions)
	env.engine.GET("/article/revision/:id", api.GetRevision)
	env.engine.POST("/article/revision/restore", api.RestoreRevision)

	// SaveOrUpdate 用 auth.UserInfoId 作为作者
	auth := env.loginAs(1, "admin")
	auth.UserInfoId = 1

	return env
}

// struct Updates 会跳过零值: 取消置顶、清空 desc / 原文链接原来都写不进去
func TestArticleSaveOrUpdateClearsZeroValues(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title":        "置顶文章",
		"content":      "内容",
		"type":         model.TYPE_ORIGINAL,
		"status":       model.STATUS_PUBLIC,
		"desc":         "简介",
		"original_url": "https://example.com/original",
		"series":       "Go 进阶",
		"series_order": 2,
		"is_top":       true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Article
	decodeData(t, resp.Data, &created)
	assert.Equal(t, "Go 进阶", created.Series)
	assert.Equal(t, 2, created.SeriesOrder)

	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"id":           created.ID,
		"title":        "置顶文章",
		"content":      "内容",
		"type":         model.TYPE_ORIGINAL,
		"status":       model.STATUS_PUBLIC,
		"desc":         "",
		"original_url": "",
		"series":       "",
		"series_order": 0,
		"is_top":       false,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	resp = env.do(t, http.MethodGet, "/article/"+itoa(created.ID), nil)
	var detail model.Article
	decodeData(t, resp.Data, &detail)
	assert.False(t, detail.IsTop)
	assert.Empty(t, detail.Desc)
	assert.Empty(t, detail.OriginalUrl)
	// 退出专栏也要能写回空值
	assert.Empty(t, detail.Series)
	assert.Zero(t, detail.SeriesOrder)
}

func TestArticleSaveOrUpdate(t *testing.T) {
	env := newArticleEnv(t)

	// 新增: 分类和标签按名称自动创建
	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title":         "第一篇",
		"content":       "内容",
		"type":          model.TYPE_ORIGINAL,
		"status":        model.STATUS_PUBLIC,
		"category_name": "后端",
		"tag_names":     []string{"Go", "Gin"},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Article
	decodeData(t, resp.Data, &created)
	assert.NotZero(t, created.ID)
	assert.NotZero(t, created.CategoryId)

	var tagCount, cateCount int64
	env.db.Model(&model.Tag{}).Count(&tagCount)
	env.db.Model(&model.Category{}).Count(&cateCount)
	assert.Equal(t, int64(2), tagCount)
	assert.Equal(t, int64(1), cateCount)

	// 详情: 带上分类和标签
	resp = env.do(t, http.MethodGet, "/article/"+itoa(created.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var detail model.Article
	decodeData(t, resp.Data, &detail)
	assert.Equal(t, "第一篇", detail.Title)
	assert.Equal(t, "后端", detail.Category.Name)
	assert.Len(t, detail.Tags, 2)

	// 编辑: 换标签后旧关联要被清掉
	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"id":            created.ID,
		"title":         "第一篇(改)",
		"content":       "内容",
		"type":          model.TYPE_REPRINT,
		"status":        model.STATUS_PUBLIC,
		"category_name": "后端",
		"tag_names":     []string{"Go"},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	resp = env.do(t, http.MethodGet, "/article/"+itoa(created.ID), nil)
	decodeData(t, resp.Data, &detail)
	assert.Equal(t, "第一篇(改)", detail.Title)
	assert.Equal(t, model.TYPE_REPRINT, detail.Type)
	assert.Len(t, detail.Tags, 1)

	// 缺少必填字段 / type 越界
	resp = env.do(t, http.MethodPost, "/article", map[string]any{"title": "只有标题"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"title": "t", "content": "c", "type": 9, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 详情 id 不合法
	resp = env.do(t, http.MethodGet, "/article/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 草稿可以先不写正文: 以前 binding:"required" 先拦下, 新建空草稿直接失败,
// 还把 "Field validation for 'Content' failed" 原样弹给用户
func TestArticleDraftAllowsEmptyContent(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title": "空草稿", "content": "", "type": model.TYPE_ORIGINAL, "status": model.STATUS_DRAFT,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var created model.Article
	decodeData(t, resp.Data, &created)
	assert.Equal(t, "", created.Content)

	// 发布仍然要有正文, 但提示是给用户看的, 不再是原始校验文本
	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"title": "没有正文", "content": "   ", "type": model.TYPE_ORIGINAL, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, "正文不能为空", resp.Message)
	assert.NotContains(t, resp.Message, "Field validation")
}

// binding 失败时不能把 Go 原始报错透给用户: 之前 data 会带
// "json: cannot unmarshal array into Go struct field ...", 前台直接弹出来
func TestArticleBindErrorHidesRawDetail(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title": "t", "content": []string{"x"}, "type": model.TYPE_ORIGINAL, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, g.ErrRequest.Msg(), resp.Message)
	assert.Equal(t, g.ErrRequest.Msg(), resp.Data)
	assert.NotContains(t, fmt.Sprint(resp.Data), "cannot unmarshal")
}

// 保存时留修订, 能预览并恢复到旧版本
func TestArticleRevisions(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title": "初稿", "content": "第一版", "type": model.TYPE_ORIGINAL, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var created model.Article
	decodeData(t, resp.Data, &created)

	// 再改一次正文
	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"id": created.ID, "title": "初稿", "content": "第二版", "type": model.TYPE_ORIGINAL, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var revisions []model.ArticleRevisionVO
	decodeData(t, env.do(t, http.MethodGet, "/article/revision/list?article_id="+itoa(created.ID), nil).Data, &revisions)
	assert.Len(t, revisions, 2)
	assert.Equal(t, created.ID, revisions[0].ArticleId)

	// 内容相同的重复保存不新增版本
	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"id": created.ID, "title": "初稿", "content": "第二版", "type": model.TYPE_ORIGINAL, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, env.do(t, http.MethodGet, "/article/revision/list?article_id="+itoa(created.ID), nil).Data, &revisions)
	assert.Len(t, revisions, 2)

	// 详情能拿到正文
	oldest := revisions[1]
	var revision model.ArticleRevisionDetail
	decodeData(t, env.do(t, http.MethodGet, "/article/revision/"+itoa(oldest.ID), nil).Data, &revision)
	assert.Equal(t, "第一版", revision.Content)

	// 恢复到第一版
	resp = env.do(t, http.MethodPost, "/article/revision/restore", map[string]any{"id": oldest.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var detail model.Article
	decodeData(t, env.do(t, http.MethodGet, "/article/"+itoa(created.ID), nil).Data, &detail)
	assert.Equal(t, "第一版", detail.Content)

	// 恢复本身不再重复记一条「恢复后的内容」: 历史里已经有第一版,
	// 被覆盖的第二版也已经是最新版本, 历史仍是 2 条
	decodeData(t, env.do(t, http.MethodGet, "/article/revision/list?article_id="+itoa(created.ID), nil).Data, &revisions)
	assert.Len(t, revisions, 2)
	var latestRevision model.ArticleRevision
	assert.Nil(t, env.db.Where("article_id = ?", created.ID).Order("id DESC").First(&latestRevision).Error)
	assert.Equal(t, "第二版", latestRevision.Content)

	// 不存在的版本 / 缺少 article_id
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/article/revision/99999", nil).Code)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/article/revision/list", nil).Code)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodPost, "/article/revision/restore", map[string]any{"id": 99999}).Code)
}

// 当前内容不在任何版本里(导入的文章 / 直接改库)时, 恢复旧版本前要先
// 把它记下来, 否则恢复错了就再也找不回被覆盖的正文
func TestRestoreRevisionKeepsUnversionedCurrentContent(t *testing.T) {
	env := newArticleEnv(t)

	article := model.Article{
		Title: "导入的文章", Content: "直接入库的正文", Status: model.STATUS_PUBLIC,
		Type: model.TYPE_ORIGINAL, UserId: 1,
	}
	assert.Nil(t, env.db.Create(&article).Error)
	old := model.ArticleRevision{ArticleId: article.ID, UserId: 1, Title: "导入的文章", Content: "旧版本"}
	assert.Nil(t, env.db.Create(&old).Error)

	resp := env.do(t, http.MethodPost, "/article/revision/restore", map[string]any{"id": old.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var detail model.Article
	decodeData(t, env.do(t, http.MethodGet, "/article/"+itoa(article.ID), nil).Data, &detail)
	assert.Equal(t, "旧版本", detail.Content)

	var latest model.ArticleRevision
	assert.Nil(t, env.db.Where("article_id = ?", article.ID).Order("id DESC").First(&latest).Error)
	assert.Equal(t, "直接入库的正文", latest.Content, "被覆盖的内容要留在历史里")
}

// 不传标签时也要能保存, 且没有默认封面时用配置表里的封面
func TestArticleSaveWithoutTag(t *testing.T) {
	env := newArticleEnv(t)
	env.db.Create(&model.Config{Key: g.CONFIG_ARTICLE_COVER, Value: "default.png"})

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title":         "无标签",
		"content":       "内容",
		"type":          model.TYPE_ORIGINAL,
		"status":        model.STATUS_DRAFT,
		"category_name": "随笔",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Article
	decodeData(t, resp.Data, &created)
	assert.Equal(t, "default.png", created.Img)

	var count int64
	env.db.Model(&model.ArticleTag{}).Where("article_id", created.ID).Count(&count)
	assert.Equal(t, int64(0), count)
}

// 标题 / 分类 / 标签超过列宽要返回可读提示, 而不是等 MySQL 抛「数据库错误」
func TestArticleSaveRejectsOverlongFields(t *testing.T) {
	env := newArticleEnv(t)
	base := map[string]any{
		"content": "内容",
		"type":    model.TYPE_ORIGINAL,
		"status":  model.STATUS_PUBLIC,
	}

	title := make(map[string]any, len(base)+1)
	for k, v := range base {
		title[k] = v
	}
	title["title"] = strings.Repeat("标", articleTitleMax+1)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodPost, "/article", title).Code)

	cate := make(map[string]any, len(base)+2)
	for k, v := range base {
		cate[k] = v
	}
	cate["title"] = "正常标题"
	cate["category_name"] = strings.Repeat("类", categoryNameMax+1)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodPost, "/article", cate).Code)

	tag := make(map[string]any, len(base)+2)
	for k, v := range base {
		tag[k] = v
	}
	tag["title"] = "正常标题"
	tag["tag_names"] = []string{"ok", strings.Repeat("签", tagNameMax+1)}
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodPost, "/article", tag).Code)

	var count int64
	assert.Nil(t, env.db.Model(&model.Article{}).Count(&count).Error)
	assert.Zero(t, count, "校验失败的请求不能留下半篇文章")
}

func TestArticleSaveWithoutLogin(t *testing.T) {
	env := newArticleEnv(t)
	env.user = nil // 模拟未登录

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title": "t", "content": "c",
		"type": model.TYPE_ORIGINAL, "status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)
}

// 批量加标签: 已带同一标签的文章不重复、重复保存幂等; 批量移除只删指定标签
func TestArticleBatchTags(t *testing.T) {
	env := newArticleEnv(t)

	goTag := &model.Tag{Name: "Go"}
	vueTag := &model.Tag{Name: "Vue"}
	env.db.Create(goTag)
	env.db.Create(vueTag)
	first := &model.Article{Title: "第一篇", Status: model.STATUS_PUBLIC}
	second := &model.Article{Title: "第二篇", Status: model.STATUS_PUBLIC}
	env.db.Create(first)
	env.db.Create(second)
	// 第一篇原来就带 Go
	env.db.Create(&model.ArticleTag{ArticleId: first.ID, TagId: goTag.ID})

	addTags := map[string]any{
		"ids":     []int{first.ID, second.ID, second.ID},
		"tag_ids": []int{goTag.ID, vueTag.ID},
		"mode":    "add",
	}
	for i := 0; i < 2; i++ {
		resp := env.do(t, http.MethodPut, "/article/batch/tags", addTags)
		assert.Equal(t, g.SUCCESS, resp.Code)
	}
	var count int64
	env.db.Model(&model.ArticleTag{}).Where("tag_id IN ?", []int{goTag.ID, vueTag.ID}).Count(&count)
	assert.Equal(t, int64(4), count) // 两篇 × 两个标签, 重复请求没有多出来

	// 只移除第一篇的 Go, 其它关联不动
	resp := env.do(t, http.MethodPut, "/article/batch/tags", map[string]any{
		"ids":     []int{first.ID},
		"tag_ids": []int{goTag.ID},
		"mode":    "remove",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var removed int64
	decodeData(t, resp.Data, &removed)
	assert.Equal(t, int64(1), removed)

	var left int64
	env.db.Model(&model.ArticleTag{}).Where("article_id = ? AND tag_id = ?", first.ID, goTag.ID).Count(&left)
	assert.Equal(t, int64(0), left)
	// 第二篇的 Go 还在
	env.db.Model(&model.ArticleTag{}).Where("article_id = ? AND tag_id = ?", second.ID, goTag.ID).Count(&left)
	assert.Equal(t, int64(1), left)

	// 参数校验: 空选择 / 不存在的标签 / 非法 mode / 超过 100 个标签
	for _, payload := range []map[string]any{
		{"ids": []int{}, "tag_ids": []int{goTag.ID}, "mode": "add"},
		{"ids": []int{first.ID}, "tag_ids": []int{}, "mode": "add"},
		{"ids": []int{first.ID}, "tag_ids": []int{9999}, "mode": "add"},
		{"ids": []int{9999}, "tag_ids": []int{goTag.ID}, "mode": "add"},
		{"ids": []int{first.ID}, "tag_ids": []int{goTag.ID}, "mode": "other"},
	} {
		resp = env.do(t, http.MethodPut, "/article/batch/tags", payload)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	}
	tooManyTags := make([]int, 101)
	for i := range tooManyTags {
		tooManyTags[i] = i + 1
	}
	resp = env.do(t, http.MethodPut, "/article/batch/tags", map[string]any{
		"ids": []int{first.ID}, "tag_ids": tooManyTags, "mode": "add",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

func TestArticleList(t *testing.T) {
	env := newArticleEnv(t)

	cate := model.Category{Name: "后端"}
	env.db.Create(&cate)
	tag := model.Tag{Name: "Go"}
	env.db.Create(&tag)

	public := model.Article{Title: "公开", Content: "很长的正文", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL, CategoryId: cate.ID, Series: "Go进阶"}
	secret := model.Article{Title: "私密", Status: model.STATUS_SECRET, Type: model.TYPE_REPRINT, Series: "Go进阶"}
	deleted := model.Article{Title: "回收站", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL, IsDelete: true}
	env.db.Create(&public)
	env.db.Create(&secret)
	env.db.Create(&deleted)
	env.db.Create(&model.ArticleTag{ArticleId: public.ID, TagId: tag.ID})

	// 点赞数来自 Redis Hash, 浏览量来自 Redis ZSet
	env.rdb.HSet(rctx, g.ARTICLE_LIKE_COUNT, itoa(public.ID), "7")
	env.rdb.ZIncrBy(rctx, g.ARTICLE_VIEW_COUNT, 3, itoa(public.ID))
	// 收藏数来自 article_favorite: 两个人收藏了公开文章
	for _, userId := range []int{1, 2} {
		assert.Nil(t, env.db.Create(&model.ArticleFavorite{UserId: userId, ArticleId: public.ID}).Error)
	}

	var page PageResult[ArticleVO]

	resp := env.do(t, http.MethodGet, "/article/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(3), page.Total)

	// 第一条是 id 最大的(未置顶时按 id 倒序), 逐个找出公开文章校验计数
	for _, vo := range page.List {
		// 列表不带正文, 编辑时再取详情
		assert.Empty(t, vo.Content)
		if vo.ID == public.ID {
			assert.Equal(t, 7, vo.LikeCount)
			assert.Equal(t, 3, vo.ViewCount)
			assert.Equal(t, int64(2), vo.FavoriteCount)
		} else {
			assert.Equal(t, int64(0), vo.FavoriteCount)
		}
	}

	// 各种过滤条件
	cases := []struct {
		query string
		total int64
	}{
		{"?title=公开", 1},
		{"?status=" + itoa(model.STATUS_SECRET), 1},
		{"?type=" + itoa(model.TYPE_REPRINT), 1},
		{"?is_delete=true", 1},
		{"?is_delete=false", 2},
		{"?category_id=" + itoa(cate.ID), 1},
		{"?tag_id=" + itoa(tag.ID), 1},
		{"?series=Go进阶", 2},
		{"?title=不存在", 0},
	}
	for _, tc := range cases {
		resp = env.do(t, http.MethodGet, "/article/list"+tc.query, nil)
		// 必须断言业务码: 以前零结果会返回 ErrDbOp, 而 decodeData 到零值后 total 也是 0, 断言不出来
		assert.Equal(t, g.SUCCESS, resp.Code, tc.query)
		decodeData(t, resp.Data, &page)
		assert.Equal(t, tc.total, page.Total, tc.query)
	}
}

// 后台文章列表按创建日期过滤: 起止都含当天, 非法格式 / 颠倒区间报参数错误
func TestArticleListDateRange(t *testing.T) {
	env := newArticleEnv(t)

	at := func(month, day int) time.Time {
		return time.Date(2026, time.Month(month), day, 12, 0, 0, 0, time.Local)
	}
	rows := []struct {
		title   string
		created time.Time
	}{
		{"二月", time.Date(2026, time.February, 27, 10, 0, 0, 0, time.Local)},
		{"三月", at(3, 5)},
		{"四月", at(4, 1)},
	}
	ids := make(map[string]int, len(rows))
	for _, row := range rows {
		a := &model.Article{Title: row.title, Status: model.STATUS_PUBLIC}
		assert.Nil(t, env.db.Create(a).Error)
		assert.Nil(t, env.db.Model(a).UpdateColumn("created_at", row.created).Error)
		ids[row.title] = a.ID
	}

	var page PageResult[ArticleVO]
	// 3-01 到 3-10: 只留三月的, 结束日当天也算
	resp := env.do(t, http.MethodGet, "/article/list?date_from=2026-03-01&date_to=2026-03-10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, ids["三月"], page.List[0].ID)

	// 只给起始 / 只给截止
	resp = env.do(t, http.MethodGet, "/article/list?date_from=2026-03-06", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, ids["四月"], page.List[0].ID)

	resp = env.do(t, http.MethodGet, "/article/list?date_to=2026-03-05", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total)

	for _, query := range []string{
		"?date_from=2026-3-1",
		"?date_to=不是日期",
		"?date_from=2026-03-10&date_to=2026-03-09",
	} {
		assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/article/list"+query, nil).Code, query)
	}
}

// 后台文章列表排序参数: created / updated 按时间倒序, 非法值不报错、回落默认
func TestArticleListSort(t *testing.T) {
	env := newArticleEnv(t)

	// 三篇文章让「id 倒序 / 创建时间倒序 / 更新时间倒序」三种顺序互不相同
	newCreated := &model.Article{Title: "新创建旧更新", Status: model.STATUS_PUBLIC}
	oldCreated := &model.Article{Title: "旧创建新更新", Status: model.STATUS_PUBLIC}
	middle := &model.Article{Title: "中间", Status: model.STATUS_PUBLIC}
	rows := []*model.Article{newCreated, oldCreated, middle}
	for _, a := range rows {
		assert.Nil(t, env.db.Create(a).Error)
	}
	at := func(day int) time.Time { return time.Date(2026, 3, day, 12, 0, 0, 0, time.Local) }
	for article, times := range map[*model.Article][2]time.Time{
		newCreated: {at(5), at(1)},
		oldCreated: {at(1), at(5)},
		middle:     {at(3), at(3)},
	} {
		assert.Nil(t, env.db.Model(article).UpdateColumn("created_at", times[0]).Error)
		assert.Nil(t, env.db.Model(article).UpdateColumn("updated_at", times[1]).Error)
	}

	var page PageResult[ArticleVO]
	for _, tc := range []struct {
		query string
		want  string
	}{
		{"", "中间"},
		{"?sort=created", "新创建旧更新"},
		{"?sort=updated", "旧创建新更新"},
		{"?sort=whatever", "中间"},
	} {
		resp := env.do(t, http.MethodGet, "/article/list"+tc.query, nil)
		assert.Equal(t, g.SUCCESS, resp.Code, tc.query)
		decodeData(t, resp.Data, &page)
		assert.Equal(t, 3, len(page.List), tc.query)
		assert.Equal(t, tc.want, page.List[0].Title, tc.query)
	}
}

// 按收藏量排序: 收藏多的在前, 没有收藏的按 0 算; 一篇文章多人收藏不能把总数乘出来
func TestArticleListSortByFavorite(t *testing.T) {
	env := newArticleEnv(t)

	popular := &model.Article{Title: "收藏最多", Status: model.STATUS_PUBLIC}
	some := &model.Article{Title: "有人收藏", Status: model.STATUS_PUBLIC}
	none := &model.Article{Title: "没人收藏", Status: model.STATUS_PUBLIC}
	for _, article := range []*model.Article{popular, some, none} {
		assert.Nil(t, env.db.Create(article).Error)
	}
	// popular 被两个人收藏, some 被一个人, none 没有
	assert.Nil(t, model.AddArticleFavorite(env.db, 1, popular.ID))
	assert.Nil(t, model.AddArticleFavorite(env.db, 2, popular.ID))
	assert.Nil(t, model.AddArticleFavorite(env.db, 1, some.ID))

	resp := env.do(t, http.MethodGet, "/article/list?sort=favorite", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[ArticleVO]
	decodeData(t, resp.Data, &page)
	// 总数是文章数, 不是收藏关系的行数
	assert.Equal(t, int64(3), page.Total)
	titles := make([]string, 0, len(page.List))
	for _, article := range page.List {
		titles = append(titles, article.Title)
	}
	assert.Equal(t, []string{"收藏最多", "有人收藏", "没人收藏"}, titles)
}

// 后台筛选下拉: 返回所有文章出现过的专栏名, 草稿 / 私密的也算
func TestArticleSeriesList(t *testing.T) {
	env := newArticleEnv(t)
	env.engine.GET("/article/series/list", (&Article{}).GetSeriesList)
	env.db.Create(&model.Article{Title: "公开", Status: model.STATUS_PUBLIC, Series: "Go进阶"})
	env.db.Create(&model.Article{Title: "草稿", Status: model.STATUS_DRAFT, Series: "Vue"})
	env.db.Create(&model.Article{Title: "散篇", Status: model.STATUS_PUBLIC})

	resp := env.do(t, http.MethodGet, "/article/series/list", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []string
	decodeData(t, resp.Data, &list)
	assert.Equal(t, []string{"Go进阶", "Vue"}, list)
}

// 查不到数据是正常的空列表, 不是数据库错误
func TestArticleListEmptyResultIsNotError(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodGet, "/article/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[ArticleVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)
	assert.NotNil(t, page.List, "空结果应该是 [] 而不是 null")
	assert.Len(t, page.List, 0)
}

func TestArticleSoftDeleteAndTop(t *testing.T) {
	env := newArticleEnv(t)

	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	env.db.Create(&article)
	env.db.Create(&model.ArticleTag{ArticleId: article.ID, TagId: 1})

	// 置顶
	resp := env.do(t, http.MethodPut, "/article/top", map[string]any{"id": article.ID, "is_top": true})
	assert.Equal(t, g.SUCCESS, resp.Code)
	env.db.First(&article, article.ID)
	assert.True(t, article.IsTop)

	// 移入回收站
	resp = env.do(t, http.MethodPut, "/article/soft-delete", map[string]any{
		"ids": []int{article.ID}, "is_delete": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)
	env.db.First(&article, article.ID)
	assert.True(t, article.IsDelete)

	// 从回收站恢复
	resp = env.do(t, http.MethodPut, "/article/soft-delete", map[string]any{
		"ids": []int{article.ID}, "is_delete": false,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	env.db.First(&article, article.ID)
	assert.False(t, article.IsDelete)

	// 物理删除, 同时清掉标签关联
	resp = env.do(t, http.MethodDelete, "/article", []int{article.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)

	var count int64
	env.db.Model(&model.Article{}).Count(&count)
	assert.Equal(t, int64(0), count)
	env.db.Model(&model.ArticleTag{}).Count(&count)
	assert.Equal(t, int64(0), count)
}

// 物理删除文章时要把 Redis 里的计数一起清掉, 否则新文章复用 id 会继承旧计数
func TestArticleDeleteCleansRedis(t *testing.T) {
	env := newArticleEnv(t)

	kept := model.Article{Title: "保留", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	gone := model.Article{Title: "删除", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	env.db.Create(&kept)
	env.db.Create(&gone)

	likeSetKey := g.ARTICLE_USER_LIKE_SET + "7"
	viewVisitorKey := g.ARTICLE_VIEW_VISITOR + itoa(gone.ID) + ":fingerprint"

	// 被删文章下的评论, 其点赞数据也要一起清掉
	comment, err := model.AddComment(env.db, 7, model.TYPE_ARTICLE, gone.ID, "评论", true)
	assert.Nil(t, err)
	keptComment, err := model.AddComment(env.db, 7, model.TYPE_ARTICLE, kept.ID, "别动我", true)
	assert.Nil(t, err)
	commentLikeSetKey := g.COMMENT_USER_LIKE_SET + "7"
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(comment.ID), 4)
	env.rdb.HSet(rctx, g.COMMENT_LIKE_COUNT, itoa(keptComment.ID), 2)
	env.rdb.SAdd(rctx, commentLikeSetKey, itoa(comment.ID), itoa(keptComment.ID))

	env.rdb.ZIncrBy(rctx, g.ARTICLE_VIEW_COUNT, 5, itoa(gone.ID))
	env.rdb.ZIncrBy(rctx, g.ARTICLE_VIEW_COUNT, 3, itoa(kept.ID))
	env.rdb.HSet(rctx, g.ARTICLE_LIKE_COUNT, itoa(gone.ID), 2)
	env.rdb.HSet(rctx, g.ARTICLE_LIKE_COUNT, itoa(kept.ID), 1)
	env.rdb.SAdd(rctx, likeSetKey, itoa(gone.ID), itoa(kept.ID))
	env.rdb.Set(rctx, viewVisitorKey, 1, articleViewInterval)

	// 计数备份表里也留一份, 删除后要同步清掉; 保留文章的备份不能动
	assert.Nil(t, model.SaveCounterSnapshots(env.db, []model.CounterSnapshot{
		{Key: g.ARTICLE_VIEW_COUNT, Member: itoa(gone.ID)},
		{Key: g.ARTICLE_VIEW_COUNT, Member: itoa(kept.ID)},
		{Key: g.ARTICLE_LIKE_COUNT, Member: itoa(gone.ID)},
		{Key: g.ARTICLE_LIKE_COUNT, Member: itoa(kept.ID)},
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(comment.ID)},
		{Key: g.COMMENT_LIKE_COUNT, Member: itoa(keptComment.ID)},
		{Key: likeSetKey, Member: itoa(gone.ID), Count: 1},
		{Key: likeSetKey, Member: itoa(kept.ID), Count: 1},
		{Key: commentLikeSetKey, Member: itoa(comment.ID), Count: 1},
		{Key: commentLikeSetKey, Member: itoa(keptComment.ID), Count: 1},
	}))

	resp := env.do(t, http.MethodDelete, "/article", []int{gone.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 备份表: 被删文章 / 其评论的行清掉, 保留文章和它的评论还在
	views, err := model.GetCounterSnapshots(env.db, g.ARTICLE_VIEW_COUNT)
	assert.Nil(t, err)
	assert.Len(t, views, 1)
	assert.Equal(t, itoa(kept.ID), views[0].Member)
	likes, err := model.GetCounterSnapshots(env.db, g.ARTICLE_LIKE_COUNT)
	assert.Nil(t, err)
	assert.Len(t, likes, 1)
	assert.Equal(t, itoa(kept.ID), likes[0].Member)
	commentLikes, err := model.GetCounterSnapshots(env.db, g.COMMENT_LIKE_COUNT)
	assert.Nil(t, err)
	assert.Len(t, commentLikes, 1)
	assert.Equal(t, itoa(keptComment.ID), commentLikes[0].Member)

	// 用户点赞集合的备份同样只保留没被删的 id
	likeSetSnaps, err := model.GetCounterSnapshots(env.db, likeSetKey)
	assert.Nil(t, err)
	assert.Len(t, likeSetSnaps, 1)
	assert.Equal(t, itoa(kept.ID), likeSetSnaps[0].Member)
	commentSetSnaps, err := model.GetCounterSnapshots(env.db, commentLikeSetKey)
	assert.Nil(t, err)
	assert.Len(t, commentSetSnaps, 1)
	assert.Equal(t, itoa(keptComment.ID), commentSetSnaps[0].Member)

	// 被删文章的痕迹全部清掉
	assert.Equal(t, float64(0), env.rdb.ZScore(rctx, g.ARTICLE_VIEW_COUNT, itoa(gone.ID)).Val())
	assert.False(t, env.rdb.HExists(rctx, g.ARTICLE_LIKE_COUNT, itoa(gone.ID)).Val())
	assert.False(t, env.rdb.SIsMember(rctx, likeSetKey, itoa(gone.ID)).Val())
	assert.Equal(t, int64(0), env.rdb.Exists(rctx, viewVisitorKey).Val())

	// 文章下的评论连带删除, 评论点赞数据同步清理
	var commentCount int64
	env.db.Model(&model.Comment{}).Where("topic_id = ?", gone.ID).Count(&commentCount)
	assert.Equal(t, int64(0), commentCount)
	assert.False(t, env.rdb.HExists(rctx, g.COMMENT_LIKE_COUNT, itoa(comment.ID)).Val())
	assert.False(t, env.rdb.SIsMember(rctx, commentLikeSetKey, itoa(comment.ID)).Val())

	// 其他文章的计数不受影响
	assert.Equal(t, float64(3), env.rdb.ZScore(rctx, g.ARTICLE_VIEW_COUNT, itoa(kept.ID)).Val())
	assert.Equal(t, "1", env.rdb.HGet(rctx, g.ARTICLE_LIKE_COUNT, itoa(kept.ID)).Val())
	assert.True(t, env.rdb.SIsMember(rctx, likeSetKey, itoa(kept.ID)).Val())
	assert.Equal(t, "2", env.rdb.HGet(rctx, g.COMMENT_LIKE_COUNT, itoa(keptComment.ID)).Val())
	assert.True(t, env.rdb.SIsMember(rctx, commentLikeSetKey, itoa(keptComment.ID)).Val())
}

// 回归: 浏览去重 key 以前按文章 id 各扫一遍 keyspace; 改成一次扫描后
// 必须按 key 里的文章 id 过滤, 批量删多篇时不能漏删, 也不能误删别的文章
func TestArticleDeleteCleansVisitorKeysByArticleID(t *testing.T) {
	env := newArticleEnv(t)

	a := model.Article{Title: "A", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	b := model.Article{Title: "B", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	c := model.Article{Title: "C", Status: model.STATUS_PUBLIC, Type: model.TYPE_ORIGINAL}
	for _, article := range []*model.Article{&a, &b, &c} {
		assert.Nil(t, env.db.Create(article).Error)
	}
	visitorKey := func(id int, visitor string) string {
		return g.ARTICLE_VIEW_VISITOR + itoa(id) + ":" + visitor
	}
	env.rdb.Set(rctx, visitorKey(a.ID, "f1"), 1, articleViewInterval)
	env.rdb.Set(rctx, visitorKey(b.ID, "f2"), 1, articleViewInterval)
	env.rdb.Set(rctx, visitorKey(c.ID, "f3"), 1, articleViewInterval)

	resp := env.do(t, http.MethodDelete, "/article", []int{a.ID, b.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	assert.Equal(t, int64(0), env.rdb.Exists(rctx, visitorKey(a.ID, "f1")).Val())
	assert.Equal(t, int64(0), env.rdb.Exists(rctx, visitorKey(b.ID, "f2")).Val())
	assert.Equal(t, int64(1), env.rdb.Exists(rctx, visitorKey(c.ID, "f3")).Val())
}

func TestArticleImport(t *testing.T) {
	env := newArticleEnv(t)
	// auth.ID 与 UserInfoId 故意错开: article.user_id 必须用 user_auth 的主键,
	// 否则后台按 user_auth 关联作者、评论通知按 user_auth 找接收人都会错位
	env.user.Model.ID = 9
	env.user.UserInfoId = 3

	resp := env.upload(t, "/article/import", "导入的文章.md", "# 标题\n正文")
	assert.Equal(t, g.SUCCESS, resp.Code)

	var article model.Article
	assert.Nil(t, env.db.First(&article).Error)
	// 文件名去掉 .md 后作为标题, 导入的文章是草稿
	assert.Equal(t, "导入的文章", article.Title)
	assert.Equal(t, "# 标题\n正文", article.Content)
	assert.Equal(t, model.STATUS_DRAFT, article.Status)
	assert.Equal(t, 9, article.UserId, "作者要用 user_auth 的主键, 不是 user_info 的主键")

	// 不带分类和标签, 也不会凭空建出分类标签
	assert.Zero(t, article.CategoryId)

	var count int64
	env.db.Model(&model.ArticleTag{}).Where("article_id", article.ID).Count(&count)
	assert.Zero(t, count)
	env.db.Model(&model.Category{}).Count(&count)
	assert.Zero(t, count, "导入不应该创建分类")
	env.db.Model(&model.Tag{}).Count(&count)
	assert.Zero(t, count, "导入不应该创建标签")
}

// WordPress 导出文件走同一个导入接口: 多篇文章、分类标签都建出来, 但都是草稿
func TestArticleImportWordPress(t *testing.T) {
	env := newArticleEnv(t)
	env.user.Model.ID = 9

	const wxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <item>
      <title>WordPress 文章</title>
      <link>https://old.blog/p/1</link>
      <content:encoded><![CDATA[<p>正文</p>]]></content:encoded>
      <wp:post_date>2020-02-03 04:05:06</wp:post_date>
      <wp:post_type>post</wp:post_type>
      <category domain="category">旧分类</category>
      <category domain="post_tag">旧标签</category>
    </item>
    <item><title>菜单</title><wp:post_type>nav_menu_item</wp:post_type></item>
  </channel>
</rss>`

	resp := env.upload(t, "/article/import", "wordpress.xml", wxr)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var article model.Article
	assert.Nil(t, env.db.First(&article).Error)
	assert.Equal(t, "WordPress 文章", article.Title)
	assert.Equal(t, model.STATUS_DRAFT, article.Status)
	assert.Equal(t, 9, article.UserId)
	assert.Contains(t, article.Content, "<p>正文</p>")
	assert.NotZero(t, article.CategoryId)

	var count int64
	env.db.Model(&model.Tag{}).Count(&count)
	assert.Equal(t, int64(1), count)
}

func TestArticleImportRejectsBrokenWordPressXML(t *testing.T) {
	env := newArticleEnv(t)
	resp := env.upload(t, "/article/import", "broken.xml", "<rss><channel>")
	assert.Equal(t, g.ErrWXRParse.Code(), resp.Code)

	var count int64
	env.db.Model(&model.Article{}).Count(&count)
	assert.Zero(t, count)
}

// 文件名的处理: 短文件名不能 panic, 多字符扩展名要完整去掉
func TestArticleImportFileName(t *testing.T) {
	cases := []struct {
		filename string
		title    string
	}{
		{"a.md", "a"},
		{"ab.md", "ab"},
		{"文章.markdown", "文章"},
		{"带.点.的.名字.md", "带.点.的.名字"},
	}
	for _, tc := range cases {
		t.Run(tc.filename, func(t *testing.T) {
			env := newArticleEnv(t)
			resp := env.upload(t, "/article/import", tc.filename, "正文")
			assert.Equal(t, g.SUCCESS, resp.Code)

			var article model.Article
			assert.Nil(t, env.db.First(&article).Error)
			assert.Equal(t, tc.title, article.Title)
		})
	}
}

// 后缀与大小校验
func TestArticleImportRejectsBadFile(t *testing.T) {
	env := newArticleEnv(t)

	// 非 Markdown 后缀
	for _, name := range []string{"a.txt", "a.png", "README", "a.md.exe"} {
		resp := env.upload(t, "/article/import", name, "正文")
		assert.Equal(t, g.ErrImportType.Code(), resp.Code, name)
	}

	// 只有扩展名, 去掉之后标题是空的
	resp := env.upload(t, "/article/import", ".md", "正文")
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 超过大小上限
	resp = env.upload(t, "/article/import", "big.md", strings.Repeat("x", maxImportSize+1))
	assert.Equal(t, g.ErrFileSize.Code(), resp.Code)

	var count int64
	env.db.Model(&model.Article{}).Count(&count)
	assert.Zero(t, count, "被拒绝的请求不应该写入文章")
}

func TestArticleImportWithoutFile(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodPost, "/article/import", nil)
	assert.Equal(t, g.ErrFileReceive.Code(), resp.Code)
}

// 标签下拉选项
func TestTagGetOption(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/tag/option", (&Tag{}).GetOption)

	assert.Nil(t, env.db.Create(&model.Tag{Name: "Go"}).Error)
	assert.Nil(t, env.db.Create(&model.Tag{Name: "Vue"}).Error)

	resp := env.do(t, http.MethodGet, "/tag/option", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var options []model.OptionVO
	decodeData(t, resp.Data, &options)
	assert.Len(t, options, 2)
	assert.NotZero(t, options[0].ID)
}

// 批量导出: 选中文章打成一个 zip, 文件名用标题且不能带路径分隔符
func TestArticleExportZip(t *testing.T) {
	env := newArticleEnv(t)
	first := &model.Article{Title: `导出/标题: <x>`, Content: "# 一", Status: model.STATUS_DRAFT}
	second := &model.Article{Title: `导出/标题: <x>`, Content: "二", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(first).Error)
	assert.Nil(t, env.db.Create(second).Error)

	req := httptest.NewRequest(http.MethodPost, "/article/export",
		strings.NewReader(fmt.Sprintf("[%d,%d]", first.ID, second.ID)))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "zip")
	assert.Contains(t, w.Header().Get("Content-Disposition"), `filename="articles-`)
	// 前端用这个头部显示实际导出篇数, 不按选中数算
	assert.Equal(t, "2", w.Header().Get("X-Exported-Count"))

	zr, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	assert.Nil(t, err)
	assert.Len(t, zr.File, 2)

	contents := make(map[string]string, 2)
	for _, file := range zr.File {
		rc, err := file.Open()
		assert.Nil(t, err)
		raw, err := io.ReadAll(rc)
		assert.Nil(t, err)
		assert.Nil(t, rc.Close())
		assert.NotContains(t, file.Name, "/", "标题里的斜杠要被替换掉")
		contents[file.Name] = string(raw)
	}
	firstName := exportFileName(first.Title, first.ID)
	secondName := exportFileName(second.Title, second.ID)
	assert.NotEqual(t, firstName, secondName, "同名文章靠 id 区分, 不能互相覆盖")
	assert.Equal(t, "# 一", contents[firstName])
	assert.Equal(t, "二", contents[secondName])
}

// 选中的 id 里有已被删除的文章时, 导出数量按实际存在的算
func TestArticleExportSkipsMissingIDs(t *testing.T) {
	env := newArticleEnv(t)
	article := &model.Article{Title: "还在的文章", Content: "正文", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(article).Error)

	req := httptest.NewRequest(http.MethodPost, "/article/export",
		strings.NewReader(fmt.Sprintf("[%d,999999]", article.ID)))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, "1", w.Header().Get("X-Exported-Count"))
	zr, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	assert.Nil(t, err)
	assert.Len(t, zr.File, 1)
}

// 没选文章时不返回空 zip, 直接给业务错误
func TestArticleExportRejectsEmpty(t *testing.T) {
	env := newArticleEnv(t)
	resp := env.do(t, http.MethodPost, "/article/export", []int{})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
}

// page_size 超过 100 原来被静默截断, 响应却回显请求值: 客户端按 200/页
// 翻页时第二页与第一页后半重复, 最后一段永远看不到
func TestArticleListRejectsOversizedPageSize(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodGet, "/article/list?page_num=1&page_size=101", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	resp = env.do(t, http.MethodGet, "/article/list?page_num=1&page_size=100", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 极大的页码不应因为 int 乘法溢出变成负数 offset
	resp = env.do(t, http.MethodGet, "/article/list?page_num=999999999&page_size=100", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	// page_size=0 / page_num=0 按默认值查询, 响应也要回显实际生效的值
	resp = env.do(t, http.MethodGet, "/article/list?page_num=0&page_size=0", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page PageResult[ArticleVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, 1, page.Page)
	assert.Equal(t, 10, page.Size)
}

// 更新一个不存在的 id 原来返回成功, 还会留下 article_id=999999 的孤儿修订
func TestArticleSaveOrUpdateRejectsMissingID(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"id":      999999,
		"title":   "不存在的文章",
		"content": "内容",
		"type":    model.TYPE_ORIGINAL,
		"status":  model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	var revCount int64
	assert.Nil(t, env.db.Model(&model.ArticleRevision{}).Where("article_id = ?", 999999).Count(&revCount).Error)
	assert.Zero(t, revCount, "更新不存在时不能留下修订记录")

	// 负数 id 不能当成新建, 否则会建出主键为负数的文章
	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"id":      -1,
		"title":   "负数 id",
		"content": "内容",
		"type":    model.TYPE_ORIGINAL,
		"status":  model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 不存在的文章详情应该是 6002 资源不存在, 不是数据库错误
func TestArticleGetDetailMissingReturnsNotExist(t *testing.T) {
	env := newArticleEnv(t)

	resp := env.do(t, http.MethodGet, "/article/999999", nil)
	assert.Equal(t, g.ErrResourceNotExist.Code(), resp.Code)
}

// 页码大到 offset 溢出时不能把第 1 页当成最后一页返回
func TestArticleListOverflowPageReturnsEmpty(t *testing.T) {
	env := newArticleEnv(t)
	env.loginAs(1, "admin")
	assert.Nil(t, env.db.Create(&model.Article{Title: "第一篇", Status: 1}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "第二篇", Status: 1}).Error)

	first := env.do(t, http.MethodGet, "/article/list?page_num=1&page_size=100", nil)
	var page PageResult[ArticleVO]
	decodeData(t, first.Data, &page)
	assert.Len(t, page.List, 2)

	last := env.do(t, http.MethodGet, "/article/list?page_num=9007199254740992&page_size=100", nil)
	assert.Equal(t, g.SUCCESS, last.Code)
	decodeData(t, last.Data, &page)
	assert.Empty(t, page.List)
}

// 批量改状态: 一次把多篇转私密 / 草稿; 公开不允许走批量, 免得空草稿被直接发出去
func TestBatchUpdateArticleStatus(t *testing.T) {
	env := newArticleEnv(t)

	articles := []model.Article{
		{Title: "甲", Content: "内容", Status: model.STATUS_PUBLIC},
		{Title: "乙", Content: "内容", Status: model.STATUS_PUBLIC},
		{Title: "丙", Content: "内容", Status: model.STATUS_PUBLIC},
	}
	for i := range articles {
		assert.Nil(t, env.db.Create(&articles[i]).Error)
	}

	resp := env.do(t, http.MethodPut, "/article/batch/status", map[string]any{
		"ids":    []int{articles[0].ID, articles[1].ID},
		"status": model.STATUS_DRAFT,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data)

	var got []model.Article
	assert.Nil(t, env.db.Order("id").Find(&got).Error)
	assert.Equal(t, model.STATUS_DRAFT, got[0].Status)
	assert.Equal(t, model.STATUS_DRAFT, got[1].Status)
	// 没选中的那篇不受影响
	assert.Equal(t, model.STATUS_PUBLIC, got[2].Status)

	// 公开不在批量范围内: 空草稿也能被直接发出去
	resp = env.do(t, http.MethodPut, "/article/batch/status", map[string]any{
		"ids":    []int{articles[2].ID},
		"status": model.STATUS_PUBLIC,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 空 id 数组给明确提示, 不是静默成功
	resp = env.do(t, http.MethodPut, "/article/batch/status", map[string]any{
		"ids":    []int{},
		"status": model.STATUS_SECRET,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 转私密
	resp = env.do(t, http.MethodPut, "/article/batch/status", map[string]any{
		"ids":    []int{articles[2].ID},
		"status": model.STATUS_SECRET,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var one model.Article
	assert.Nil(t, env.db.First(&one, articles[2].ID).Error)
	assert.Equal(t, model.STATUS_SECRET, one.Status)
}

// 批量改分类: 一次把几篇移到同一个分类, 0 表示未分类; 分类不存在时整批不动
func TestBatchUpdateArticleCategory(t *testing.T) {
	env := newArticleEnv(t)

	category := model.Category{Name: "后端"}
	assert.Nil(t, env.db.Create(&category).Error)

	articles := []model.Article{
		{Title: "甲", Content: "内容", Status: model.STATUS_PUBLIC},
		{Title: "乙", Content: "内容", Status: model.STATUS_PUBLIC},
	}
	for i := range articles {
		assert.Nil(t, env.db.Create(&articles[i]).Error)
	}

	resp := env.do(t, http.MethodPut, "/article/batch/category", map[string]any{
		"ids":         []int{articles[0].ID},
		"category_id": category.ID,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(1), resp.Data)

	load := func(id int) model.Article {
		var a model.Article
		assert.Nil(t, env.db.First(&a, id).Error)
		return a
	}
	assert.Equal(t, category.ID, load(articles[0].ID).CategoryId)
	// 没选中的那篇不变
	assert.Equal(t, 0, load(articles[1].ID).CategoryId)

	// 0 表示移到未分类
	resp = env.do(t, http.MethodPut, "/article/batch/category", map[string]any{
		"ids":         []int{articles[0].ID},
		"category_id": 0,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, 0, load(articles[0].ID).CategoryId)

	// 分类不存在: 报参数错误, 文章保持原样
	resp = env.do(t, http.MethodPut, "/article/batch/category", map[string]any{
		"ids":         []int{articles[1].ID},
		"category_id": 99999,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, 0, load(articles[1].ID).CategoryId)

	// 空 id 数组
	resp = env.do(t, http.MethodPut, "/article/batch/category", map[string]any{
		"ids":         []int{},
		"category_id": category.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 批量改专栏: 一次把几篇归到同一个专栏, 空串表示移出专栏; 超长名字直接报错不写库
func TestBatchUpdateArticleSeries(t *testing.T) {
	env := newArticleEnv(t)

	articles := []model.Article{
		{Title: "甲", Content: "内容", Status: model.STATUS_PUBLIC},
		{Title: "乙", Content: "内容", Status: model.STATUS_PUBLIC},
	}
	for i := range articles {
		assert.Nil(t, env.db.Create(&articles[i]).Error)
	}

	load := func(id int) model.Article {
		var a model.Article
		assert.Nil(t, env.db.First(&a, id).Error)
		return a
	}

	resp := env.do(t, http.MethodPut, "/article/batch/series", map[string]any{
		"ids":    []int{articles[0].ID, articles[1].ID},
		"series": "  Go 进阶  ",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data)
	// 前后空白去掉, 和编辑器里保存专栏时的口径一致
	assert.Equal(t, "Go 进阶", load(articles[0].ID).Series)
	assert.Equal(t, "Go 进阶", load(articles[1].ID).Series)

	// 空串移出专栏: 只动选中的那篇
	resp = env.do(t, http.MethodPut, "/article/batch/series", map[string]any{
		"ids":    []int{articles[0].ID},
		"series": "",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, "", load(articles[0].ID).Series)
	assert.Equal(t, "Go 进阶", load(articles[1].ID).Series)

	// 超过 varchar(50): 报参数错误, 文章保持原样
	resp = env.do(t, http.MethodPut, "/article/batch/series", map[string]any{
		"ids":    []int{articles[1].ID},
		"series": strings.Repeat("专", 51),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, "Go 进阶", load(articles[1].ID).Series)

	// 空 id 数组 / 只有非法 id
	resp = env.do(t, http.MethodPut, "/article/batch/series", map[string]any{
		"ids":    []int{},
		"series": "Go 进阶",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPut, "/article/batch/series", map[string]any{
		"ids":    []int{0, -1},
		"series": "Go 进阶",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}
