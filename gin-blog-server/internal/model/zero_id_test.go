package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

// 回归: 结构体主键为 0 时 GORM 会省略主键条件, 详情查询直接返回第一条记录。
// id=0 必须当作不存在, 不能把第一个账号 / 第一篇文章「查」出来。
func TestZeroIDDoesNotReturnFirstRow(t *testing.T) {
	db := newModelDB(t)
	first := seedArticle(t, db, Article{Title: "第一篇", Status: STATUS_PUBLIC})
	_ = seedArticle(t, db, Article{Title: "第二篇", Status: STATUS_PUBLIC})

	for _, id := range []int{0, -1} {
		_, err := GetArticle(db, id)
		assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
		_, err = GetBlogArticle(db, id)
		assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	}

	got, err := GetArticle(db, first.ID)
	assert.Nil(t, err)
	assert.Equal(t, first.ID, got.ID)
}

func TestGetUserAuthInfoByIdRejectsZero(t *testing.T) {
	db := newModelDB(t)
	first := UserAuth{Username: "admin", Password: "x", UserInfo: &UserInfo{Nickname: "管理员"}}
	assert.Nil(t, db.Create(&first).Error)

	for _, id := range []int{0, -1} {
		_, err := GetUserAuthInfoById(db, id)
		assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	}

	got, err := GetUserAuthInfoById(db, first.ID)
	assert.Nil(t, err)
	assert.Equal(t, "admin", got.Username)
	assert.Equal(t, "管理员", got.UserInfo.Nickname)
}
