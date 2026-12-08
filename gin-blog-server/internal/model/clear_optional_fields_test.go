package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 回归: 页面封面 / 友链头像和简介 / 资源的父级和地址都是可空字段。
// 结构体 Updates 会跳过零值, 编辑时清空这些字段接口返回成功, 重新加载却还是旧值。
func TestUpdateCanClearOptionalFields(t *testing.T) {
	db := newModelDB(t)

	page, err := SaveOrUpdatePage(db, 0, "关于", "About", "public/uploaded/cover.png")
	assert.Nil(t, err)
	_, err = SaveOrUpdatePage(db, page.ID, "关于", "About", "")
	assert.Nil(t, err)
	var gotPage Page
	assert.Nil(t, db.First(&gotPage, page.ID).Error)
	assert.Equal(t, "", gotPage.Cover)

	link, err := SaveOrUpdateLink(db, 0, "友链", "public/uploaded/a.png", "https://a.example", "简介")
	assert.Nil(t, err)
	_, err = SaveOrUpdateLink(db, link.ID, "友链", "", "https://a.example", "")
	assert.Nil(t, err)
	var gotLink FriendLink
	assert.Nil(t, db.First(&gotLink, link.ID).Error)
	assert.Equal(t, "", gotLink.Avatar)
	assert.Equal(t, "", gotLink.Intro)

	err = SaveOrUpdateResource(db, 0, 0, "父级", "/v1/parent", "GET")
	assert.Nil(t, err)
	var parent Resource
	assert.Nil(t, db.Where("url = ?", "/v1/parent").First(&parent).Error)

	err = SaveOrUpdateResource(db, 0, parent.ID, "子级", "/v1/child", "POST")
	assert.Nil(t, err)
	var child Resource
	assert.Nil(t, db.Where("name = ?", "子级").First(&child).Error)

	err = SaveOrUpdateResource(db, child.ID, 0, "子级", "", "")
	assert.Nil(t, err)
	var gotResource Resource
	assert.Nil(t, db.First(&gotResource, child.ID).Error)
	assert.Equal(t, 0, gotResource.ParentId)
	assert.Equal(t, "", gotResource.Url)
	assert.Equal(t, "", gotResource.Method)
}
