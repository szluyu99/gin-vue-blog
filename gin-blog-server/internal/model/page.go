package model

import (
	"gorm.io/gorm"
)

type Page struct {
	Model
	Name  string `gorm:"unique;type:varchar(20)" json:"name"`
	Label string `gorm:"unique;type:varchar(30)" json:"label"`
	Cover string `gorm:"type:varchar(255)" json:"cover"`
}

func GetPageList(db *gorm.DB) ([]Page, int64, error) {
	var pages = make([]Page, 0)
	var total int64

	result := db.Model(&Page{}).Count(&total).Find(&pages)
	return pages, total, result.Error
}

func SaveOrUpdatePage(db *gorm.DB, id int, name, label, cover string) (*Page, error) {
	page := Page{
		Model: Model{ID: id},
		Name:  name,
		Label: label,
		Cover: cover,
	}

	var result *gorm.DB
	if id != 0 {
		// 页面可能已经被别的后台删了: 不先确认就会返回成功和一份不存在的数据
		if err := EnsureExists(db, &Page{}, id); err != nil {
			return nil, err
		}
		// 封面可以是空: 结构体 Updates 会跳过零值, 不 Select 就永远清不掉
		result = db.Model(&page).Select("name", "label", "cover").Updates(&page)
	} else {
		result = db.Create(&page)
	}

	return &page, result.Error
}
