package g

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
)

func confWith(mode, secret, salt string) *Config {
	conf := &Config{}
	conf.Server.Mode = mode
	conf.JWT.Secret = secret
	conf.Session.Salt = salt
	return conf
}

// release 模式下空密钥或仓库里的示例密钥必须拒绝启动:
// 以前完全不校验, 部署的人不改也能跑起来, 等于 token 和 session 都可以被伪造
func TestCheckSecretsRejectsWeakSecretsInRelease(t *testing.T) {
	cases := map[string]*Config{
		"密钥为空":   confWith("release", "", "a-real-salt"),
		"盐为空":    confWith("release", "a-real-secret", ""),
		"密钥是示例值": confWith("release", sampleJWTSecret, "a-real-salt"),
		"盐是示例值":  confWith("release", "a-real-secret", sampleSessionSalt),
	}

	for name, conf := range cases {
		t.Run(name, func(t *testing.T) {
			assert.Panics(t, func() { CheckSecrets(conf) })
		})
	}
}

// release 模式下配了真实密钥就正常通过
func TestCheckSecretsPassesWithRealSecrets(t *testing.T) {
	assert.NotPanics(t, func() {
		CheckSecrets(confWith("release", "a-real-secret", "a-real-salt"))
	})
}

// debug 模式不打断本地开发, 但要把仓库里的示例密钥换成随机的,
// 否则知道示例值的人可以直接伪造 admin 的 token
func TestCheckSecretsReplacesWeakSecretsInDebug(t *testing.T) {
	conf := confWith("debug", sampleJWTSecret, sampleSessionSalt)
	assert.NotPanics(t, func() { CheckSecrets(conf) })
	assert.NotEqual(t, sampleJWTSecret, conf.JWT.Secret)
	assert.NotEqual(t, sampleSessionSalt, conf.Session.Salt)
	assert.Len(t, conf.JWT.Secret, 64)
	assert.Len(t, conf.Session.Salt, 64)

	empty := confWith("debug", "", "")
	assert.NotPanics(t, func() { CheckSecrets(empty) })
	assert.NotEmpty(t, empty.JWT.Secret)
	assert.NotEmpty(t, empty.Session.Salt)

	// 每次启动都不同, 不落盘也不会被猜到
	other := confWith("debug", sampleJWTSecret, sampleSessionSalt)
	CheckSecrets(other)
	assert.NotEqual(t, conf.JWT.Secret, other.JWT.Secret)
}

// debug 模式下已经配了真实密钥就不要动它, 保证本地登录态跨重启可用
func TestCheckSecretsKeepsRealSecretsInDebug(t *testing.T) {
	conf := confWith("debug", "a-real-secret", "a-real-salt")
	CheckSecrets(conf)
	assert.Equal(t, "a-real-secret", conf.JWT.Secret)
	assert.Equal(t, "a-real-salt", conf.Session.Salt)
}

// 仓库自带的两份配置都默认保留 180 天; 环境变量 LOG_RETENTION_DAYS 可以覆盖
func TestLogRetentionDaysConfig(t *testing.T) {
	// config.docker.yml 是 release 模式, 示例密钥会被拒绝, 用环境变量注入
	t.Setenv("JWT_SECRET", "test-jwt-secret-value")
	t.Setenv("SESSION_SALT", "test-session-salt-value")
	for _, path := range []string{"../../config.yml", "../../config.docker.yml"} {
		assert.Equal(t, 180, ReadConfig(path).Server.LogRetentionDays, path)
	}

	t.Setenv("LOG_RETENTION_DAYS", "0")
	assert.Equal(t, 0, ReadConfig("../../config.yml").Server.LogRetentionDays)
}

// SMTP 默认校验证书, 只有显式设置环境变量才跳过
func TestEmailInsecureSkipVerifyConfig(t *testing.T) {
	t.Setenv("JWT_SECRET", "test-jwt-secret-value")
	t.Setenv("SESSION_SALT", "test-session-salt-value")
	for _, path := range []string{"../../config.yml", "../../config.docker.yml"} {
		assert.False(t, ReadConfig(path).Email.InsecureSkipVerify, path)
	}

	t.Setenv("EMAIL_INSECURE_SKIP_VERIFY", "true")
	assert.True(t, ReadConfig("../../config.yml").Email.InsecureSkipVerify)
	t.Setenv("EMAIL_INSECURE_SKIP_VERIFY", "false")
	assert.False(t, ReadConfig("../../config.yml").Email.InsecureSkipVerify)
}

// 上传后端写错大小写 / 带空格时以前会静默退回本地, 但静态文件路由只在
// OssType == "local" 时注册, 结果上传成功、图片全部 404。这里统一规范化,
// 未知值启动即失败; 留空按 local 处理。
func TestNormalizeUpload(t *testing.T) {
	cases := map[string]string{
		"":        "local",
		" local ": "local",
		"LOCAL":   "local",
		" Qiniu ": "qiniu",
		"qiniu":   "qiniu",
	}
	for in, want := range cases {
		conf := &Config{}
		conf.Upload.OssType = in
		normalizeUpload(conf)
		assert.Equal(t, want, conf.Upload.OssType, in)
	}

	conf := &Config{}
	conf.Upload.OssType = "s3"
	assert.Panics(t, func() { normalizeUpload(conf) })
}

// 确保 ReadConfig 真的走了规范化, 而不是只测到函数本身
func TestReadConfigNormalizesUploadOssType(t *testing.T) {
	t.Setenv("JWT_SECRET", "test-jwt-secret-value")
	t.Setenv("SESSION_SALT", "test-session-salt-value")

	path := filepath.Join(t.TempDir(), "config.yml")
	assert.Nil(t, os.WriteFile(path, []byte("server:\n  mode: debug\nupload:\n  osstype: \" LOCAL \"\n"), 0600))

	assert.Equal(t, "local", ReadConfig(path).Upload.OssType)
}
