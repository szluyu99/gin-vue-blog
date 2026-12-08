package handle

import (
	"net/http"
	"testing"
	"time"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"

	"github.com/gin-gonic/gin"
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

// 同一对「触发者 → 接收者」一小时内只发一封评论提醒:
// 一个人连续评论不能把对方的邮箱灌爆, 也不能拿站点文案反复发钓鱼引导
func TestNotifyCommentEmailPerPair(t *testing.T) {
	withEmailConf(t)

	env := newTestEnv(t)
	assert.Nil(t, env.db.Create(&model.Config{Key: g.CONFIG_IS_EMAIL_NOTIFY, Value: "true"}).Error)

	author := model.UserAuth{
		Username: "author", Password: "123456",
		UserInfo: &model.UserInfo{Nickname: "作者", Email: "author@example.com"},
	}
	commenter := model.UserAuth{
		Username: "commenter", Password: "123456",
		UserInfo: &model.UserInfo{Nickname: "评论者", Email: "commenter@example.com"},
	}
	assert.Nil(t, env.db.Create(&author).Error)
	assert.Nil(t, env.db.Create(&commenter).Error)
	article := model.Article{Title: "文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(&article).Error)

	notification := model.Notification{
		UserId: author.ID, FromUserId: commenter.ID, Type: model.NOTIFY_ARTICLE_COMMENT,
		ArticleId: article.ID, CommentId: 1, Content: "评论内容",
	}
	env.engine.POST("/notify-test", func(c *gin.Context) {
		notifyCommentEmail(c, &notification)
		c.JSON(http.StatusOK, gin.H{})
	})

	sent := make(chan string, 2)
	old := sendMail
	sendMail = func(email string, _ *utils.EmailData) error {
		sent <- email
		return nil
	}
	t.Cleanup(func() { sendMail = old })

	env.do(t, http.MethodPost, "/notify-test", nil)
	select {
	case email := <-sent:
		assert.Equal(t, "author@example.com", email)
	case <-time.After(3 * time.Second):
		t.Fatal("第一封提醒没发出")
	}

	// 同一个人接着评论: 不能再来一封
	env.do(t, http.MethodPost, "/notify-test", nil)
	select {
	case <-sent:
		t.Fatal("同一对用户一小时内不该收到第二封")
	case <-time.After(300 * time.Millisecond):
	}

	// 换一个触发者: 照常发
	notification.FromUserId = commenter.ID + 1000
	env.do(t, http.MethodPost, "/notify-test", nil)
	select {
	case <-sent:
	case <-time.After(3 * time.Second):
		t.Fatal("换一个触发者后应该照常发信")
	}
}
