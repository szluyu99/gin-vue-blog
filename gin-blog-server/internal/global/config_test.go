package g

import (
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
