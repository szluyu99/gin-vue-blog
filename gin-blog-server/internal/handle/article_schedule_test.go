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
