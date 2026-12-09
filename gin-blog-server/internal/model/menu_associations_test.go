package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

/*
菜单保存接口绑定的是完整的 model.Menu, 其中带 Roles 关联。GORM 的 Create
默认会连同关联一起写: 一个只有「新增菜单」权限的账号可以在请求里夹带
roles / resources / users, 创建新角色并把自己挂上去, 下一个请求就多出
对应权限。新增菜单时只允许写菜单自身。
*/
func TestSaveOrUpdateMenuIgnoresAssociations(t *testing.T) {
	db, err := initModelDB()
	assert.Nil(t, err)

	attacker := UserAuth{Username: "attacker", Password: "x"}
	assert.Nil(t, db.Create(&attacker).Error)
	admin := Role{Name: "admin", Label: "admin"}
	assert.Nil(t, db.Create(&admin).Error)

	menu := Menu{
		Name:      "pwn",
		Path:      "/pwn",
		Component: "Layout",
		Roles: []*Role{
			{
				Name:  "pwn_role",
				Label: "pwn_label",
				Resources: []Resource{
					{Name: "pwn_user_put", Url: "/user", Method: "PUT"},
				},
				Users: []UserAuth{{Model: Model{ID: attacker.ID}}},
			},
			{Model: Model{ID: admin.ID}},
		},
	}
	assert.Nil(t, SaveOrUpdateMenu(db, &menu))

	var count int64
	assert.Nil(t, db.Model(&Menu{}).Count(&count).Error)
	assert.Equal(t, int64(1), count) // 菜单本身正常保存

	assert.Nil(t, db.Model(&Role{}).Count(&count).Error)
	assert.Equal(t, int64(1), count) // 没有新增角色

	assert.Nil(t, db.Model(&Resource{}).Count(&count).Error)
	assert.Equal(t, int64(0), count)

	assert.Nil(t, db.Model(&RoleMenu{}).Count(&count).Error)
	assert.Equal(t, int64(0), count)

	assert.Nil(t, db.Model(&RoleResource{}).Count(&count).Error)
	assert.Equal(t, int64(0), count)

	assert.Nil(t, db.Model(&UserAuthRole{}).Count(&count).Error)
	assert.Equal(t, int64(0), count)
}
