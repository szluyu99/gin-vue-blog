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
	// 展示顺序: 小的在前。新加入的都是 0, 同值按 id 倒序 (新加的排最前);
	// 管理员调整顺序时把整张表重排成 0..n-1, 之后新加的仍按 id 落在对应位置
	Sort int `gorm:"index" json:"sort"`
}

// 后台相册管理列表的一行
type AlbumAdminVO struct {
	Id        int       `json:"id"`
	UploadId  int       `json:"upload_id"`
	Url       string    `json:"url"`
	Name      string    `json:"name"`
	Caption   string    `json:"caption"` // 原始说明, 不做文件名回落, 供编辑
	Sort      int       `json:"sort"`
	CreatedAt time.Time `json:"created_at"`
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

// 相册展示顺序: sort 小的在前, 同值的按 id 倒序 (新加的照片排在前面)
const albumOrder = "ap.sort ASC, ap.id DESC"

// 前台相册列表。说明为空时退回文件名, 相册里总得有个标题可读;
// 上传记录被删的关联查不到, 自然不出现。
func GetAlbumPhotos(db *gorm.DB, page, size int) (list []AlbumPhotoVO, total int64, err error) {
	list = make([]AlbumPhotoVO, 0)
	base := db.Table("album_photo AS ap").
		Joins("JOIN upload AS u ON u.id = ap.upload_id")
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err = base.
		Select("ap.id, u.url AS url, COALESCE(NULLIF(ap.caption, ''), u.name) AS caption, ap.created_at").
		Order(albumOrder).
		Scopes(Paginate(page, size)).
		Scan(&list).Error
	return list, total, err
}

// 后台相册管理: 带原始说明与文件名, 顺序和前台一致 (分页也一致, 方便对照)
func GetAlbumAdminList(db *gorm.DB, page, size int) (list []AlbumAdminVO, total int64, err error) {
	list = make([]AlbumAdminVO, 0)
	base := db.Table("album_photo AS ap").
		Joins("JOIN upload AS u ON u.id = ap.upload_id")
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err = base.
		Select("ap.id, ap.upload_id, u.url AS url, u.name AS name, ap.caption, ap.sort, ap.created_at").
		Order(albumOrder).
		Scopes(Paginate(page, size)).
		Scan(&list).Error
	return list, total, err
}

// 修改一张照片的说明; 不在相册里时返回 ErrRecordNotFound
func UpdateAlbumCaption(db *gorm.DB, uploadId int, caption string) error {
	result := db.Model(&AlbumPhoto{}).Where("upload_id = ?", uploadId).Update("caption", caption)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// 上移 / 下移一位。第一次调整时把整表重排成 0..n-1, 之后相邻两项交换,
// 这样「同 sort 按 id 倒序」的初始展示顺序不会因为部分行有值而乱掉。
func MoveAlbumPhoto(db *gorm.DB, id int, up bool) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var list []AlbumPhoto
		// 这里查的是 album_photo 单表, 不能用带 ap. 前缀的 join 排序
		if err := tx.Order("sort ASC, id DESC").Find(&list).Error; err != nil {
			return err
		}
		index := -1
		for i := range list {
			if list[i].ID == id {
				index = i
				break
			}
		}
		if index < 0 {
			return gorm.ErrRecordNotFound
		}
		target := index + 1
		if up {
			target = index - 1
		}
		// 已经在两端: 不动, 也不算失败
		if target < 0 || target >= len(list) {
			return nil
		}
		list[index], list[target] = list[target], list[index]
		for i := range list {
			if err := tx.Model(&AlbumPhoto{}).Where("id = ?", list[i].ID).
				Update("sort", i).Error; err != nil {
				return err
			}
		}
		return nil
	})
}
