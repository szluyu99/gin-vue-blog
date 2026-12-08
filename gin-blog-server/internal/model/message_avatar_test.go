package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

func columnLength(t *testing.T, db *gorm.DB, dest any, name string) int64 {
	t.Helper()
	cols, err := db.Migrator().ColumnTypes(dest)
	assert.Nil(t, err)
	for _, col := range cols {
		if col.Name() != name {
			continue
		}
		length, ok := col.Length()
		assert.True(t, ok, name)
		return length
	}
	t.Fatalf("%s 列不存在", name)
	return 0
}

// 回归: message.avatar 只有 255, 而 user_info.avatar 允许 1024。
// 用户换了长头像地址后发留言, MySQL 上会直接报 Data too long, 留言丢失。
func TestMessageAvatarColumnMatchesUserInfo(t *testing.T) {
	db := newModelDB(t)
	assert.GreaterOrEqual(t,
		columnLength(t, db, &Message{}, "avatar"),
		columnLength(t, db, &UserInfo{}, "avatar"),
	)
}
