package utils

import (
	"html/template"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestFormat(t *testing.T) {
	assert.Equal(t, "abc@qq.com", Format("ABC@qq.com"))
	assert.Equal(t, "abc@qq.com", Format("  abc@qq.com  "))
	assert.Equal(t, "abc@qq.com", Format(" AbC@Qq.Com\n"))
	assert.Equal(t, "", Format("   "))
}

func TestGetCode(t *testing.T) {
	code := GetCode()
	assert.Len(t, code, 24)
	// 随机生成, 两次不应相同
	assert.NotEqual(t, code, GetCode())
}

func TestEncodeDecode(t *testing.T) {
	cases := []string{"", "abc@qq.com", "带中文的内容|123456", "a|b|c"}
	for _, c := range cases {
		got, err := Decode(Encode(c))
		assert.Nil(t, err)
		assert.Equal(t, c, got)
	}

	// 非法 base64
	_, err := Decode("这不是 base64")
	assert.NotNil(t, err)
}

func TestEmailVerificationInfo(t *testing.T) {
	// 正常流程: 生成的信息能解析出邮箱和密码
	info := GenEmailVerificationInfo("abc@qq.com", "123456")
	email, password, err := ParseEmailVerificationInfo(info)
	assert.Nil(t, err)
	assert.Equal(t, "abc@qq.com", email)
	assert.Equal(t, "123456", password)

	// 密码中含分隔符时, 会被切成多段, 属于已知限制
	info = GenEmailVerificationInfo("abc@qq.com", "12|34")
	_, _, err = ParseEmailVerificationInfo(info)
	assert.NotNil(t, err)

	// 被篡改: 不是 base64
	_, _, err = ParseEmailVerificationInfo("not-base64-@@@")
	assert.NotNil(t, err)

	// 被篡改: 是 base64 但段数不对
	_, _, err = ParseEmailVerificationInfo(Encode("abc@qq.com|123456"))
	assert.NotNil(t, err)
}

func TestGetEmailData(t *testing.T) {
	info := GenEmailVerificationInfo("abc@qq.com", "123456")
	data := GetEmailData("abc@qq.com", info, "https://blog.example.com/")

	assert.Equal(t, "abc@qq.com", data.UserName)
	assert.NotEmpty(t, data.Subject)
	assert.Equal(t, "email-verify.tpl", data.Template)

	// 链接用调用方给的域名, 不再写死 localhost:8765
	u, err := url.Parse(string(data.URL))
	assert.Nil(t, err)
	assert.Equal(t, "https://blog.example.com/api/email/verify", u.Scheme+"://"+u.Host+u.Path)
	// info 是 base64, 可能含 + / =, 必须转义后再拼进 query
	assert.Equal(t, info, u.Query().Get("info"))
}

func TestGetResetPasswordEmailData(t *testing.T) {
	link := "https://blog.example.com/reset-password?code=AbC123"
	data := GetResetPasswordEmailData("abc@qq.com", link)

	assert.Equal(t, link, string(data.URL))
	assert.Equal(t, "abc@qq.com", data.UserName)
	assert.NotEmpty(t, data.Subject)
	assert.Equal(t, "email-reset-password.tpl", data.Template)
}

// 评论提醒模板要能被解析并渲染, 且评论正文按 HTML 转义, 不能把用户输入原样塞进来
func TestCommentNotifyTemplateRenders(t *testing.T) {
	tmpl, err := ParseEmailTemplate("../../assets/templates", "email-comment-notify.tpl")
	assert.Nil(t, err)

	var body strings.Builder
	data := &EmailData{
		URL:       template.URL("https://blog.example.com/article/3?comment=9"),
		UserName:  "收件人",
		Subject:   "评论者 回复了你的评论",
		Template:  "email-comment-notify.tpl",
		Commenter: "评论者",
		Action:    "回复了你的评论",
		Title:     "一篇文章",
		Content:   "<script>alert(1)</script>",
	}
	err = tmpl.ExecuteTemplate(&body, "email-comment-notify.tpl", data)
	assert.Nil(t, err)

	rendered := body.String()
	assert.Contains(t, rendered, "评论者")
	assert.Contains(t, rendered, "回复了你的评论")
	assert.Contains(t, rendered, "https://blog.example.com/article/3?comment=9")
	assert.NotContains(t, rendered, "<script>alert(1)</script>", "评论内容必须转义")
	assert.Contains(t, rendered, "&lt;script&gt;")
}

// 每封邮件各有自己的 content, 一起解析会互相覆盖 —— 之前所有邮件都渲染成
// 最后解析的那封(重置密码邮件里出现的是注册激活文案)
func TestEmailTemplatesDoNotOverwriteEachOther(t *testing.T) {
	var verify, reset strings.Builder
	for _, c := range []struct {
		name   string
		marker string
		out    *strings.Builder
	}{
		{"email-verify.tpl", "激活您的账户", &verify},
		{"email-reset-password.tpl", "重置你账号密码", &reset},
	} {
		tmpl, err := ParseEmailTemplate("../../assets/templates", c.name)
		assert.Nil(t, err)
		assert.Nil(t, tmpl.ExecuteTemplate(c.out, c.name, &EmailData{UserName: "u", Subject: "s"}))
		assert.Contains(t, c.out.String(), c.marker, c.name+" 应渲染自己的正文")
	}
	assert.NotContains(t, verify.String(), "重置你账号密码")
	assert.NotContains(t, reset.String(), "激活您的账户")
}
