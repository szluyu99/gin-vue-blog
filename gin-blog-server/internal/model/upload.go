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
	// 是否已在相册里, 列表查询时补上; 不落库
	InAlbum bool `gorm:"-" json:"in_album"`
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
	if err := query.Order("id DESC").Scopes(Paginate(page, size)).Find(&list).Error; err != nil {
		return nil, 0, err
	}
	markUploadsInAlbum(db, list)
	return list, total, nil
}

// 这一页里哪些已在相册: 一次 IN 查询补齐, 不逐行查
func markUploadsInAlbum(db *gorm.DB, list []Upload) {
	if len(list) == 0 {
		return
	}
	ids := make([]int, 0, len(list))
	for i := range list {
		ids = append(ids, list[i].ID)
	}
	var inAlbum []int
	// 补标记失败只影响展示的标签, 不该让媒体库整个报错
	if err := db.Model(&AlbumPhoto{}).Where("upload_id IN ?", ids).Pluck("upload_id", &inAlbum).Error; err != nil {
		return
	}
	set := make(map[int]bool, len(inAlbum))
	for _, id := range inAlbum {
		set[id] = true
	}
	for i := range list {
		list[i].InAlbum = set[list[i].ID]
	}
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

// 媒体库用量: 记录条数与总字节数, 后台展示「共多少、占多少空间」
type UploadUsageVO struct {
	Count     int64 `json:"count"`
	TotalSize int64 `json:"total_size"`
}

func GetUploadUsage(db *gorm.DB) (UploadUsageVO, error) {
	var usage UploadUsageVO
	err := db.Model(&Upload{}).
		Select("COUNT(*) AS count, COALESCE(SUM(size), 0) AS total_size").
		Scan(&usage).Error
	return usage, err
}
