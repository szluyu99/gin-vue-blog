package utils

import (
	"net/url"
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
