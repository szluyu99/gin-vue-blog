package main

import (
	"gin-blog/internal/model"
	"strings"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

func newSeedDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:" + strings.NewReplacer("/", "_", " ", "_").Replace(t.Name()) + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	assert.Nil(t, err)
	assert.Nil(t, db.AutoMigrate(&model.Page{}))
	return db
}

// 容器每次启动都会执行 generate-data: 默认页面只能灌一次,
// 管理员删掉 / 改名的页面不能被重启流程复活或改回去
func TestGenerateDefaultPagesOnlySeedsEmptyTable(t *testing.T) {
	db := newSeedDB(t)

	generateDefaultPages(db)
	var count int64
	assert.Nil(t, db.Model(&model.Page{}).Count(&count).Error)
	assert.Equal(t, int64(12), count)

	assert.Nil(t, db.Model(&model.Page{}).Where("label = ?", "home").Update("name", "新首页").Error)
	assert.Nil(t, db.Where("label = ?", "archive").Delete(&model.Page{}).Error)

	generateDefaultPages(db)
	assert.Nil(t, db.Model(&model.Page{}).Count(&count).Error)
	assert.Equal(t, int64(11), count, "删除的页面不能重建")

	var home model.Page
	assert.Nil(t, db.Where("label = ?", "home").First(&home).Error)
	assert.Equal(t, "新首页", home.Name, "改名后的页面不能被改回去")
}
