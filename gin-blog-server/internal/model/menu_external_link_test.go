package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 回归: 更新菜单的 Select 列表漏了 external_link, 编辑外链菜单时地址
// 永远改不掉 —— 接口返回成功, 重新加载还是旧地址。
func TestMenuUpdatePersistsExternalLink(t *testing.T) {
	db := newModelDB(t)

	menu := &Menu{
		Name: "GitHub", Path: "/gh", External: true,
		ExternalLink: "https://github.com/old",
	}
	assert.Nil(t, SaveOrUpdateMenu(db, menu))

	menu.ExternalLink = "https://github.com/new"
	assert.Nil(t, SaveOrUpdateMenu(db, menu))

	got, err := GetMenuById(db, menu.ID)
	assert.Nil(t, err)
	assert.Equal(t, "https://github.com/new", got.ExternalLink)

	// 清空也要落库
	menu.ExternalLink = ""
	assert.Nil(t, SaveOrUpdateMenu(db, menu))
	got, err = GetMenuById(db, menu.ID)
	assert.Nil(t, err)
	assert.Equal(t, "", got.ExternalLink)
}
