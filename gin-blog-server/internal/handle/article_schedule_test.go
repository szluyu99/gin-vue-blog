package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 定时发布: 保存时带上未来时间, 文章以 status=4 入库, 前台查不到;
// 之后再改成公开时要把定时时间清掉, 不能留下旧排期
func TestArticleSaveScheduled(t *testing.T) {
	env := newArticleEnv(t)

	when := time.Now().Add(2 * time.Hour).Truncate(time.Second)
	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title":      "定时文章",
		"content":    "内容",
		"type":       model.TYPE_ORIGINAL,
		"status":     model.STATUS_SCHEDULED,
		"publish_at": when.Format(time.RFC3339),
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Article
	decodeData(t, resp.Data, &created)
	assert.Equal(t, model.STATUS_SCHEDULED, created.Status)
	assert.NotNil(t, created.PublishAt)
	assert.WithinDuration(t, when, *created.PublishAt, time.Second)

	// 改成公开: publish_at 必须清空
	resp = env.do(t, http.MethodPost, "/article", map[string]any{
		"id":         created.ID,
		"title":      "定时文章",
		"content":    "内容",
		"type":       model.TYPE_ORIGINAL,
		"status":     model.STATUS_PUBLIC,
		"publish_at": when.Format(time.RFC3339),
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var detail model.Article
	decodeData(t, env.do(t, http.MethodGet, "/article/"+itoa(created.ID), nil).Data, &detail)
	assert.Equal(t, model.STATUS_PUBLIC, detail.Status)
	assert.Nil(t, detail.PublishAt)
}

// 回归: 后台按 UTC 提交时间, 保存后到点判断必须按真实时刻,
// 不能因为 SQLite 文本比较忽略偏移而提前 8 小时发布
func TestArticleSaveScheduledUTCTimeNotPublishedEarly(t *testing.T) {
	env := newArticleEnv(t)

	when := time.Now().Add(2 * time.Hour).UTC().Truncate(time.Second)
	resp := env.do(t, http.MethodPost, "/article", map[string]any{
		"title":      "UTC 定时文章",
		"content":    "内容",
		"type":       model.TYPE_ORIGINAL,
		"status":     model.STATUS_SCHEDULED,
		"publish_at": when.Format(time.RFC3339),
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Article
	decodeData(t, resp.Data, &created)
	assert.NotNil(t, created.PublishAt)
	assert.WithinDuration(t, when, *created.PublishAt, time.Second)

	// 还差 2 小时: 到点任务不能把它转公开
	rows, err := model.PublishScheduledArticles(env.db, time.Now())
	assert.Nil(t, err)
	assert.Zero(t, rows)
}

// 立即发布: 定时文章立刻公开, 混进来的草稿原样不动, 返回实际发布与跳过的数量
func TestArticlePublishNow(t *testing.T) {
	env := newArticleEnv(t)

	when := time.Now().Add(3 * time.Hour)
	scheduled := model.Article{Title: "定时", Content: "正文", Status: model.STATUS_SCHEDULED, PublishAt: &when}
	draft := model.Article{Title: "草稿", Content: "正文", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(&scheduled).Error)
	assert.Nil(t, env.db.Create(&draft).Error)

	resp := env.do(t, http.MethodPut, "/article/publish-now", map[string]any{
		"ids": []int{scheduled.ID, draft.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var result PublishArticlesNowVO
	decodeData(t, resp.Data, &result)
	assert.Equal(t, int64(1), result.Published)
	assert.Equal(t, int64(1), result.Skipped)

	var got model.Article
	assert.Nil(t, env.db.First(&got, scheduled.ID).Error)
	assert.Equal(t, model.STATUS_PUBLIC, got.Status)
	assert.Nil(t, got.PublishAt)

	// 空 ids / 不带 ids 都是参数错误
	resp = env.do(t, http.MethodPut, "/article/publish-now", map[string]any{"ids": []int{}})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodPut, "/article/publish-now", map[string]any{})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
}

// 定时发布必须有未来时间: 缺失或已经过去都直接拒绝
func TestArticleSaveScheduledRequiresFutureTime(t *testing.T) {
	env := newArticleEnv(t)

	body := func(publishAt any) map[string]any {
		return map[string]any{
			"title":      "定时文章",
			"content":    "内容",
			"type":       model.TYPE_ORIGINAL,
			"status":     model.STATUS_SCHEDULED,
			"publish_at": publishAt,
		}
	}

	resp := env.do(t, http.MethodPost, "/article", body(nil))
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	past := time.Now().Add(-time.Minute).Format(time.RFC3339)
	resp = env.do(t, http.MethodPost, "/article", body(past))
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	var count int64
	assert.Nil(t, env.db.Model(&model.Article{}).Count(&count).Error)
	assert.Zero(t, count, "校验失败不应落库")
}
