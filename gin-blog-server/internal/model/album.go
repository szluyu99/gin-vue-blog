package model

import (
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

/*
相册照片

相册不是「所有上传的图片」: 媒体库里还有草稿 / 私密文章用的图, 全部公开
会连没发布的文章配图一起露出去。所以相册是一张挑选表, 只登记管理员主动
加进来的上传记录, 一个文件最多一次。

只存 upload_id 不存 url: 文件地址跟着媒体库走, 换图床 / 改路径不用同步两边。
删除上传记录时这里一并清掉 (DeleteAlbumPhotosByUploadIds), 不会留下断链。
*/
type AlbumPhoto struct {
	Model
	UploadId int    `gorm:"uniqueIndex" json:"upload_id"`
	Caption  string `gorm:"type:varchar(255)" json:"caption"` // 可选说明, 空时前台显示文件名
}

// 前台相册的一格
type AlbumPhotoVO struct {
	Id        int       `json:"id"`
	Url       string    `json:"url"`
	Caption   string    `json:"caption"`
	CreatedAt time.Time `json:"created_at"`
}

// 把上传记录加入相册; 已在相册里的跳过, 返回真正新增的数量。
// 只收确实存在的上传记录, 传进来的 id 里混了已删除的不会凭空建一行。
func AddAlbumPhotos(db *gorm.DB, uploadIds []int) (int64, error) {
	if len(uploadIds) == 0 {
		return 0, nil
	}
	var existing []int
	if err := db.Model(&Upload{}).Where("id IN ?", uploadIds).Pluck("id", &existing).Error; err != nil {
		return 0, err
	}

	var added int64
	for _, id := range existing {
		// 重复加入时靠唯一索引兜住: 先查再插在两次点击并发时会撞索引,
		// DoNothing 在 MySQL / SQLite 上都按「已存在就跳过」处理
		result := db.Clauses(clause.OnConflict{DoNothing: true}).
			Create(&AlbumPhoto{UploadId: id})
		if result.Error != nil {
			return added, result.Error
		}
		added += result.RowsAffected
	}
	return added, nil
}

// 按上传记录移出相册: 只删关联, 不动文件和媒体库记录
func DeleteAlbumPhotosByUploadIds(db *gorm.DB, uploadIds []int) (int64, error) {
	if len(uploadIds) == 0 {
		return 0, nil
	}
	result := db.Where("upload_id IN ?", uploadIds).Delete(&AlbumPhoto{})
	return result.RowsAffected, result.Error
}

// 前台相册列表: 按加入顺序倒序, 新人选的排前面。
// 说明为空时退回文件名, 相册里总得有个标题可读; 上传记录被删的关联查不到, 自然不出现。
func GetAlbumPhotos(db *gorm.DB, page, size int) (list []AlbumPhotoVO, total int64, err error) {
	list = make([]AlbumPhotoVO, 0)
	base := db.Table("album_photo AS ap").
		Joins("JOIN upload AS u ON u.id = ap.upload_id")
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err = base.
		Select("ap.id, u.url AS url, COALESCE(NULLIF(ap.caption, ''), u.name) AS caption, ap.created_at").
		Order("ap.id DESC").
		Scopes(Paginate(page, size)).
		Scan(&list).Error
	return list, total, err
}
