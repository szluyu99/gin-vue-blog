package model

import (
	"strings"

	"gorm.io/gorm"
)

/*
上传记录

后台媒体库用: 每次上传成功后记一行, 列表按时间倒序展示, 删除时连同文件一起删。
本地存储和七牛云都存 key(存储键)与 url(访问地址), 删除走 OSS 的 DeleteFile。

历史文件不在表里 —— 这个功能上线前上传的图片不会出现在媒体库, 但文章照常引用。
*/
type Upload struct {
	Model
	UserId int    `gorm:"index" json:"user_id"`
	Name   string `gorm:"type:varchar(255)" json:"name"`          // 原始文件名, 展示用
	Key    string `gorm:"type:varchar(255);uniqueIndex" json:"-"` // 存储键, 删除用
	Url    string `gorm:"type:varchar(1024)" json:"url"`          // 访问地址
	Size   int64  `json:"size"`                                   // 字节
}

func AddUpload(db *gorm.DB, upload *Upload) error {
	return db.Create(upload).Error
}

func GetUploadList(db *gorm.DB, keyword string, page, size int) (list []Upload, total int64, err error) {
	list = make([]Upload, 0)
	query := db.Model(&Upload{})
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		like := containsLike(keyword)
		query = query.Where("name LIKE ? ESCAPE '!' OR url LIKE ? ESCAPE '!'", like, like)
	}

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err = query.Order("id DESC").Scopes(Paginate(page, size)).Find(&list).Error
	return list, total, err
}

func GetUploadsByIDs(db *gorm.DB, ids []int) (list []Upload, err error) {
	list = make([]Upload, 0)
	if len(ids) == 0 {
		return list, nil
	}
	err = db.Where("id IN ?", ids).Find(&list).Error
	return list, err
}

func DeleteUploads(db *gorm.DB, ids []int) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	result := db.Delete(&Upload{}, ids)
	return result.RowsAffected, result.Error
}
