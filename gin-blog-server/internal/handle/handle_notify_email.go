package handle

import (
	"fmt"
	"html"
	"html/template"
	"log/slog"
	"strings"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"

	"github.com/gin-gonic/gin"
)

/*
评论 / 回复的邮件提醒

站内通知只在用户回到站点时看得到, 邮件是关掉页面后唯一的触达。
默认关闭(is_email_notify=false), 而且必须先配好 SMTP; 两个条件缺一个就静默跳过。

发送放在后台 goroutine 里: SMTP 慢或挂掉不该拖住发评论的请求,
发送失败只记日志, 评论已经落库了。
*/
func notifyCommentEmail(c *gin.Context, n *model.Notification) {
	if n == nil {
		return
	}
	db := GetDB(c)
	if !model.GetConfigBool(db, g.CONFIG_IS_EMAIL_NOTIFY) {
		return
	}
	if g.GetConfig().Email.Host == "" {
		return
	}

	target, err := model.GetNotifyEmailTarget(db, n)
	if err != nil {
		slog.Warn("查询邮件提醒接收者失败", "err", err, "notification_id", n.ID)
		return
	}
	if target == nil || target.Email == "" {
		return
	}

	action := "评论了你的文章"
	subject := fmt.Sprintf("%s 评论了《%s》", target.Commenter, target.ArticleTitle)
	if n.Type == model.NOTIFY_COMMENT_REPLY {
		action = "回复了你的评论"
		subject = fmt.Sprintf("%s 回复了你的评论", target.Commenter)
	}

	// 和站内通知点进去的落点一致: 文章页的 ?comment= 会定位并高亮那条评论
	url := fmt.Sprintf("%s/article/%d?comment=%d",
		strings.TrimRight(siteBaseURL(c), "/"), n.ArticleId, n.CommentId)

	data := &utils.EmailData{
		URL:       template.URL(url),
		UserName:  target.Nickname,
		Subject:   subject,
		Template:  "email-comment-notify.tpl",
		Commenter: target.Commenter,
		Action:    action,
		Title:     target.ArticleTitle,
		Content:   html.UnescapeString(n.Content),
	}
	email := target.Email

	go func() {
		defer func() {
			if r := recover(); r != nil {
				slog.Error("发送评论邮件提醒 panic", "err", r)
			}
		}()
		if err := utils.SendEmail(email, data); err != nil {
			slog.Warn("发送评论邮件提醒失败", "err", err)
		}
	}()
}
