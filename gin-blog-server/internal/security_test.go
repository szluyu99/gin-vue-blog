package ginblog

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

func newSecurityEnv(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file::memory:"), &gorm.Config{})
	assert.Nil(t, err)
	assert.Nil(t, db.AutoMigrate(&model.UserAuth{}))
	return db
}

// g.Config 的 Server 是匿名结构体, 不能用复合字面量构造
func releaseConfig() *g.Config {
	conf := &g.Config{}
	conf.Server.Mode = "release"
	return conf
}

func debugConfig() *g.Config {
	conf := &g.Config{}
	conf.Server.Mode = "debug"
	return conf
}

func seedAuth(t *testing.T, db *gorm.DB, username, password string, super bool) model.UserAuth {
	t.Helper()
	hash, err := utils.BcryptHash(password)
	assert.Nil(t, err)
	auth := model.UserAuth{Username: username, Password: hash, IsSuper: super}
	assert.Nil(t, db.Create(&auth).Error)
	return auth
}

// release 模式: 管理员默认密码换成随机密码, 演示账号直接禁用
func TestHardenDefaultAccountsInRelease(t *testing.T) {
	db := newSecurityEnv(t)

	admin := seedAuth(t, db, "admin", "123456", false)
	guest := seedAuth(t, db, "guest", "123456", false)
	superadmin := seedAuth(t, db, "superadmin", "superadmin", true)
	demo := seedAuth(t, db, "test@qq.com", "11111", false)
	normal := seedAuth(t, db, "me@qq.com", "a-strong-password", false)

	HardenDefaultAccounts(db, releaseConfig())

	// admin 的密码不再是默认值, 但仍然可用
	var got model.UserAuth
	assert.Nil(t, db.First(&got, admin.ID).Error)
	assert.False(t, utils.BcryptCheck("123456", got.Password))
	assert.NotEmpty(t, got.Password)
	assert.False(t, got.IsDisable)

	// 演示账号被禁用, superadmin 的超管标记被清掉
	for _, id := range []int{guest.ID, demo.ID} {
		var u model.UserAuth
		assert.Nil(t, db.First(&u, id).Error)
		assert.True(t, u.IsDisable, "演示账号 %s 应该被禁用", u.Username)
	}
	var gotSuper model.UserAuth
	assert.Nil(t, db.First(&gotSuper, superadmin.ID).Error)
	assert.True(t, gotSuper.IsDisable)
	assert.False(t, gotSuper.IsSuper)

	// 已经是强密码的普通账号不动
	var gotNormal model.UserAuth
	assert.Nil(t, db.First(&gotNormal, normal.ID).Error)
	assert.True(t, utils.BcryptCheck("a-strong-password", gotNormal.Password))
	assert.False(t, gotNormal.IsDisable)
}

// debug 模式不动: 本地开发要用 admin / 123456 登录
func TestHardenDefaultAccountsInDebug(t *testing.T) {
	db := newSecurityEnv(t)
	admin := seedAuth(t, db, "admin", "123456", false)

	HardenDefaultAccounts(db, debugConfig())

	var got model.UserAuth
	assert.Nil(t, db.First(&got, admin.ID).Error)
	assert.True(t, utils.BcryptCheck("123456", got.Password))
	assert.False(t, got.IsDisable)
}

// 重复执行是幂等的: 第二次不会再把刚改过的密码改一遍
func TestHardenDefaultAccountsTwice(t *testing.T) {
	db := newSecurityEnv(t)
	admin := seedAuth(t, db, "admin", "123456", false)
	conf := releaseConfig()

	HardenDefaultAccounts(db, conf)
	var first model.UserAuth
	assert.Nil(t, db.First(&first, admin.ID).Error)

	HardenDefaultAccounts(db, conf)
	var second model.UserAuth
	assert.Nil(t, db.First(&second, admin.ID).Error)
	assert.Equal(t, first.Password, second.Password)
}
