package model

import (
	"gorm.io/gorm"
)

type FriendLink struct {
	Model
	Name    string `gorm:"type:varchar(50)" json:"name"`
	Avatar  string `gorm:"type:varchar(255)" json:"avatar"`
	Address string `gorm:"type:varchar(255)" json:"address"`
	Intro   string `gorm:"type:varchar(255)" json:"intro"`
}

func GetLinkList(db *gorm.DB, num, size int, keyword string) (list []FriendLink, total int64, err error) {
	db = db.Model(&FriendLink{})
	if keyword != "" {
		db = db.Where("name LIKE ? ESCAPE '!'", containsLike(keyword))
		db = db.Or("address LIKE ? ESCAPE '!'", containsLike(keyword))
		db = db.Or("intro LIKE ? ESCAPE '!'", containsLike(keyword))
	}
	db.Count(&total)
	result := db.Order("created_at DESC, id DESC").
		Scopes(Paginate(num, size)).
		Find(&list)
	return list, total, result.Error
}

func SaveOrUpdateLink(db *gorm.DB, id int, name, avatar, address, intro string) (*FriendLink, error) {
	link := FriendLink{
		Model:   Model{ID: id},
		Name:    name,
		Avatar:  avatar,
		Address: address,
		Intro:   intro,
	}

	var result *gorm.DB
	if id != 0 {
		// 友链可能已经被别的后台删了: 不先确认就会返回成功和一份不存在的数据
		if err := EnsureExists(db, &FriendLink{}, id); err != nil {
			return nil, err
		}
		// 头像 / 简介可以是空: 不 Select 的话零值会被跳过, 旧值清不掉
		result = db.Model(&link).Select("name", "avatar", "address", "intro").Updates(&link)
	} else {
		result = db.Create(&link)
	}

	return &link, result.Error
}
