package main

import (
	"testing"

	"gin-blog/internal/model"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func newCreateSuperAdminDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		SkipDefaultTransaction: true,
		NamingStrategy:         schema.NamingStrategy{SingularTable: true},
	})
	assert.Nil(t, err)
	assert.Nil(t, model.MakeMigrate(db))
	return db
}

/*
登录 / 注册都会把邮箱账号去空白并转小写后再查库, 运维命令以前按原样保存:
用 Admin@Example.com 创建出来的超管, 用同样的账号密码登录永远报「用户名或密码
错误」。全新部署且这是唯一超管时, 管理员会被锁在后台外。
*/
func TestCreateSuperAdminNormalizesUsername(t *testing.T) {
	db := newCreateSuperAdminDB(t)

	createSuperAdmin(db, "  Admin@Example.com ", "P@ssw0rd")

	var user model.UserAuth
	assert.Nil(t, db.Where("username = ?", "admin@example.com").First(&user).Error)
	assert.Equal(t, "admin@example.com", user.Username)
	assert.True(t, user.IsSuper)
}
