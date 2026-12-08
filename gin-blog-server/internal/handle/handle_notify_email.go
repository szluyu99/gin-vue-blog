package handle

import (
	"fmt"
	"html"
	"html/template"
	"log/slog"
	"time"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"

	"github.com/gin-gonic/gin"
)

/*
通知邮件的文案和落点。

文章和说说用不同的说法和地址: 以前只能通知文章, 把说说的 id 拼进 /article/ 会跳到
另一篇文章 (或者 404)。返回的 path 带两个 %d (主题 id, 评论 id)。
*/
func notifyEmailAction(n *model.Notification, target *model.NotifyEmailTarget) (action, subject, path string) {
	switch n.Type {
	case model.NOTIFY_TALK_COMMENT:
		return "评论了你的说说", fmt.Sprintf("%s 评论了你的说说", target.Commenter), "/talk/%d?comment=%d"
	case model.NOTIFY_TALK_REPLY:
		return "回复了你的评论", fmt.Sprintf("%s 回复了你的评论", target.Commenter), "/talk/%d?comment=%d"
	case model.NOTIFY_COMMENT_REPLY:
		return "回复了你的评论", fmt.Sprintf("%s 回复了你的评论", target.Commenter), "/article/%d?comment=%d"
	default:
		return "评论了你的文章", fmt.Sprintf("%s 评论了《%s》", target.Commenter, target.ArticleTitle), "/article/%d?comment=%d"
	}
}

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

	// 同一对「触发者 → 接收者」每小时最多一封: 一个人连续评论 / 回复,
	// 不能把对方的邮箱灌爆, 也不能拿站点的品牌文案反复发钓鱼引导
	if !AllowPairQuota(c, "comment-mail", n.UserId, n.FromUserId, 1, time.Hour) {
		slog.Debug("同一对用户一小时内已发过评论提醒, 跳过这封",
			"to", n.UserId, "from", n.FromUserId, "notification_id", n.ID)
		return
	}

	action, subject, path := notifyEmailAction(n, target)
	// 邮件里的链接不能用请求 Host 拼 (可被伪造): 没配可信站点地址时跳过这封信
	baseURL, ok := trustedSiteBaseURL()
	if !ok {
		slog.Warn("未配置 SITE_URL / 跨域白名单, 跳过评论通知邮件", "notification_id", n.ID)
		return
	}
	// 和站内通知点进去的落点一致: ?comment= 会定位并高亮那条评论
	url := baseURL + fmt.Sprintf(path, n.ArticleId, n.CommentId)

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
		if err := sendMail(email, data); err != nil {
			slog.Warn("发送评论邮件提醒失败", "err", err)
		}
	}()
}
