package handle

import (
	"testing"

	"gin-blog/internal/model"

	"github.com/stretchr/testify/assert"
)

// 文章的邮件提醒: 评论 / 回复两种说法, 都跳到文章页
func TestNotifyEmailActionArticle(t *testing.T) {
	target := &model.NotifyEmailTarget{Commenter: "小明", ArticleTitle: "文章标题"}

	action, subject, path := notifyEmailAction(&model.Notification{Type: model.NOTIFY_ARTICLE_COMMENT}, target)
	assert.Equal(t, "评论了你的文章", action)
	assert.Contains(t, subject, "小明")
	assert.Contains(t, subject, "文章标题")
	assert.Equal(t, "/article/%d?comment=%d", path)

	action, subject, path = notifyEmailAction(&model.Notification{Type: model.NOTIFY_COMMENT_REPLY}, target)
	assert.Equal(t, "回复了你的评论", action)
	assert.Equal(t, "小明 回复了你的评论", subject)
	assert.Equal(t, "/article/%d?comment=%d", path)
}

// 说说的邮件提醒要跳说说页, 不能把说说 id 拼进 /article/
func TestNotifyEmailActionTalk(t *testing.T) {
	target := &model.NotifyEmailTarget{Commenter: "小明"}

	action, subject, path := notifyEmailAction(&model.Notification{Type: model.NOTIFY_TALK_COMMENT}, target)
	assert.Equal(t, "评论了你的说说", action)
	assert.Equal(t, "小明 评论了你的说说", subject)
	assert.Equal(t, "/talk/%d?comment=%d", path)

	action, _, path = notifyEmailAction(&model.Notification{Type: model.NOTIFY_TALK_REPLY}, target)
	assert.Equal(t, "回复了你的评论", action)
	assert.Equal(t, "/talk/%d?comment=%d", path)
}
