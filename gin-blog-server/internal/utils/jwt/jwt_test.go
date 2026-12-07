package jwt

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/stretchr/testify/assert"
)

func TestGenAndParseToken(t *testing.T) {
	secret := "secret"
	issuer := "issuer"
	expire := 10

	token, err := GenToken(secret, issuer, expire, 1, []int{1, 2}, 0)
	assert.Nil(t, err)
	assert.NotEmpty(t, token)

	mc, err := ParseToken(secret, issuer, token)
	assert.Nil(t, err)
	assert.Equal(t, 1, mc.UserId)
	assert.Len(t, mc.RoleIds, 2)
}

func TestParseTokenError(t *testing.T) {
	tokenString := "tokenString"

	_, err := ParseToken("secret", "", tokenString)
	assert.ErrorIs(t, err, ErrTokenMalformed)
}

func signWith(t *testing.T, method jwt.SigningMethod, claims MyClaims) string {
	t.Helper()
	s, err := jwt.NewWithClaims(method, claims).SignedString([]byte("secret"))
	assert.Nil(t, err)
	return s
}

// 只收自己签发格式的 token: HS256、带过期时间、issuer 对得上
func TestParseTokenIsStrict(t *testing.T) {
	valid := MyClaims{UserId: 1, RegisteredClaims: jwt.RegisteredClaims{
		Issuer:    "issuer",
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	}}

	_, err := ParseToken("secret", "issuer", signWith(t, jwt.SigningMethodHS256, valid))
	assert.Nil(t, err)

	// 同一个密钥, 换个 HMAC 算法
	_, err = ParseToken("secret", "issuer", signWith(t, jwt.SigningMethodHS512, valid))
	assert.ErrorIs(t, err, ErrTokenInvalid)

	// 没有过期时间
	noExp := valid
	noExp.ExpiresAt = nil
	_, err = ParseToken("secret", "issuer", signWith(t, jwt.SigningMethodHS256, noExp))
	assert.NotNil(t, err)

	// 别的站点签的 (issuer 不同)
	other := valid
	other.Issuer = "other-site"
	_, err = ParseToken("secret", "issuer", signWith(t, jwt.SigningMethodHS256, other))
	assert.NotNil(t, err)

	// 配置里 issuer 为空时不校验
	_, err = ParseToken("secret", "", signWith(t, jwt.SigningMethodHS256, other))
	assert.Nil(t, err)
}
