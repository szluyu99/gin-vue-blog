package main

import (
	"gin-blog/internal/model"
	"strings"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

// 回归: 迁移以前只在「刚创建 user 角色」那一次跑, 中途失败后角色已经存在,
// 旧注册用户会永远留在 guest 角色上; 现在每次启动对账, 删旧 / 建新在同一事务里
func TestMigrateRegistrantsRunsEvenWhenUserRoleExists(t *testing.T) {
	db := newSeedDB(t)
	assert.Nil(t, db.AutoMigrate(&model.UserAuth{}, &model.UserAuthRole{}))

	adminRole := model.Role{Name: model.AdminRoleName, Label: "管理员"}
	guestRole := model.Role{Name: "guest", Label: "游客"}
	userRole := model.Role{Name: model.FrontUserRoleName, Label: "普通用户"}
	for _, role := range []*model.Role{&adminRole, &guestRole, &userRole} {
		assert.Nil(t, db.Create(role).Error)
	}
	reader := model.UserAuth{Username: "reader@qq.com", Password: "x"}
	assert.Nil(t, db.Create(&reader).Error)
	assert.Nil(t, db.Create(&model.UserAuthRole{UserAuthId: reader.ID, RoleId: guestRole.ID}).Error)

	// firstInit=false: 三个角色都已经存在, 走的就是「user 角色不是这次创建」的路径
	generateDefaultRolesAndUsers(db, false, false)

	var links []model.UserAuthRole
	assert.Nil(t, db.Where("user_auth_id = ?", reader.ID).Find(&links).Error)
	assert.Len(t, links, 1)
	assert.Equal(t, userRole.ID, links[0].RoleId)
}

func newSeedDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:" + strings.NewReplacer("/", "_", " ", "_").Replace(t.Name()) + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	assert.Nil(t, err)
	assert.Nil(t, db.AutoMigrate(&model.Page{}, &model.Resource{}, &model.Role{}, &model.RoleResource{}))
	return db
}

// 容器每次启动都会执行 generate-data: 默认页面只能灌一次,
// 管理员删掉 / 改名的页面不能被重启流程复活或改回去
func TestGenerateDefaultPagesOnlySeedsEmptyTable(t *testing.T) {
	db := newSeedDB(t)

	generateDefaultPages(db)
	var count int64
	assert.Nil(t, db.Model(&model.Page{}).Count(&count).Error)
	assert.Equal(t, int64(13), count)

	assert.Nil(t, db.Model(&model.Page{}).Where("label = ?", "home").Update("name", "新首页").Error)
	assert.Nil(t, db.Where("label = ?", "archive").Delete(&model.Page{}).Error)

	generateDefaultPages(db)
	assert.Nil(t, db.Model(&model.Page{}).Count(&count).Error)
	assert.Equal(t, int64(12), count, "删除的页面不能重建")

	var home model.Page
	assert.Nil(t, db.Where("label = ?", "home").First(&home).Error)
	assert.Equal(t, "新首页", home.Name, "改名后的页面不能被改回去")
}

// 降级到旧版本时, 新版本加的接口会被判成「代码里不存在」。如果它已经被
// 自定义角色授权, 清理时不能连授权一起删: 再升级回来只重建资源, 不恢复授权
func TestResourceReconcileKeepsGrantsForDowngrade(t *testing.T) {
	db := newSeedDB(t)
	generateDefaultResources(db, false)

	custom := model.Role{Name: "custom", Label: "自定义"}
	assert.Nil(t, db.Create(&custom).Error)
	// 模拟新版本才有的接口, 当前代码的资源表里没有
	future := model.Resource{Name: "未来接口", Url: "/future/api", Method: "GET"}
	assert.Nil(t, db.Create(&future).Error)
	assert.Nil(t, db.Create(&model.RoleResource{RoleId: custom.ID, ResourceId: future.ID}).Error)

	// 只被 admin 引用的过期资源仍然照常清理
	admin := model.Role{Name: model.AdminRoleName, Label: "管理员"}
	assert.Nil(t, db.Create(&admin).Error)
	old := model.Resource{Name: "旧接口", Url: "/old/api", Method: "GET"}
	assert.Nil(t, db.Create(&old).Error)
	assert.Nil(t, db.Create(&model.RoleResource{RoleId: admin.ID, ResourceId: old.ID}).Error)

	generateDefaultResources(db, false)

	var got model.Resource
	assert.Nil(t, db.First(&got, future.ID).Error, "自定义角色引用的过期资源要保留")
	var links int64
	assert.Nil(t, db.Model(&model.RoleResource{}).
		Where("role_id = ? AND resource_id = ?", custom.ID, future.ID).Count(&links).Error)
	assert.Equal(t, int64(1), links, "自定义角色的授权不能丢")

	assert.ErrorIs(t, db.First(&model.Resource{}, old.ID).Error, gorm.ErrRecordNotFound)
}
