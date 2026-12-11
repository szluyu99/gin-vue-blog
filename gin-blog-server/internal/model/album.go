package model

import (
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ErrCollectionNameExists 合集重名: 由 handler 转成用户看得懂的提示
var ErrCollectionNameExists = errors.New("合集名称已存在")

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
	// 所属合集; 0 表示未分组。合集删除时照片回到未分组, 不会被一起删掉
	CollectionId int `gorm:"index" json:"collection_id"`
	// 展示顺序: 小的在前。新加入的都是 0, 同值按 id 倒序 (新加的排最前);
	// 管理员调整顺序时把同一合集里的照片重排成 0..n-1
	Sort int `gorm:"index" json:"sort"`
}

// 相册合集: 前台按合集筛选, 管理员可以新建 / 改名 / 删除
type AlbumCollection struct {
	Model
	Name string `gorm:"type:varchar(50);uniqueIndex" json:"name"`
	Sort int    `gorm:"index" json:"sort"`
}

// 后台 / 前台共用的合集条目: count 是该合集里的照片数
type AlbumCollectionVO struct {
	Id       int    `json:"id"`
	Name     string `json:"name"`
	Sort     int    `json:"sort"`
	Count    int64  `json:"count"`
	CoverUrl string `json:"cover_url"` // 合集里排序最靠前的一张, 前台做合集卡片封面
}

// 后台相册管理列表的一行
type AlbumAdminVO struct {
	Id             int       `json:"id"`
	UploadId       int       `json:"upload_id"`
	Url            string    `json:"url"`
	Name           string    `json:"name"`
	Caption        string    `json:"caption"` // 原始说明, 不做文件名回落, 供编辑
	CollectionId   int       `json:"collection_id"`
	CollectionName string    `json:"collection_name"`
	Sort           int       `json:"sort"`
	CreatedAt      time.Time `json:"created_at"`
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
// 上传记录被删的关联查不到, 自然不出现。collectionID=0 表示全部照片。
func GetAlbumPhotos(db *gorm.DB, collectionID, page, size int) (list []AlbumPhotoVO, total int64, err error) {
	list = make([]AlbumPhotoVO, 0)
	base := db.Table("album_photo AS ap").
		Joins("JOIN upload AS u ON u.id = ap.upload_id")
	if collectionID > 0 {
		base = base.Where("ap.collection_id = ?", collectionID)
	}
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
		Joins("JOIN upload AS u ON u.id = ap.upload_id").
		Joins("LEFT JOIN album_collection AS c ON c.id = ap.collection_id")
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err = base.
		Select("ap.id, ap.upload_id, u.url AS url, u.name AS name, ap.caption, ap.collection_id, COALESCE(c.name, '') AS collection_name, ap.sort, ap.created_at").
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

// 上移 / 下移一位。第一次调整时把同一合集里的照片重排成 0..n-1, 之后相邻两项交换,
// 这样「同 sort 按 id 倒序」的初始展示顺序不会因为部分行有值而乱掉。
// 只在照片所属合集内排序, 不会把别的合集里的照片挤乱。
func MoveAlbumPhoto(db *gorm.DB, id int, up bool) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var current AlbumPhoto
		if err := tx.First(&current, id).Error; err != nil {
			return err
		}
		var list []AlbumPhoto
		// 这里查的是 album_photo 单表, 不能用带 ap. 前缀的 join 排序
		if err := tx.Where("collection_id = ?", current.CollectionId).
			Order("sort ASC, id DESC").Find(&list).Error; err != nil {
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

// 按 sort 返回全部合集, 带上每个合集里的照片数。空合集也返回:
// 后台要能改名 / 删除, 前台可以自行决定是否隐藏 count=0 的合集。
func GetAlbumCollections(db *gorm.DB) (list []AlbumCollectionVO, err error) {
	list = make([]AlbumCollectionVO, 0)
	err = db.Table("album_collection AS c").
		Select(`c.id, c.name, c.sort, COUNT(ap.id) AS count,
			COALESCE((
				SELECT u2.url FROM album_photo AS p2
				JOIN upload AS u2 ON u2.id = p2.upload_id
				WHERE p2.collection_id = c.id
				ORDER BY p2.sort ASC, p2.id DESC
				LIMIT 1
			), '') AS cover_url`).
		// 只统计前台真的能看到的照片: 上传记录被删、清理又失败时会留下
		// 没有 upload 的关联行, 不 join 的话合集显示 N 张、点进去 0 张
		Joins("LEFT JOIN album_photo AS ap ON ap.collection_id = c.id " +
			"AND EXISTS (SELECT 1 FROM upload AS u WHERE u.id = ap.upload_id)").
		Group("c.id, c.name, c.sort").
		Order("c.sort ASC, c.id ASC").
		Scan(&list).Error
	return list, err
}

// 新建合集, 排在现有合集后面; 重名直接拒绝, 不让两个同名合集在筛选器里分不清
func CreateAlbumCollection(db *gorm.DB, name string) (AlbumCollection, error) {
	var exists int64
	if err := db.Model(&AlbumCollection{}).Where("name = ?", name).Count(&exists).Error; err != nil {
		return AlbumCollection{}, err
	}
	if exists > 0 {
		return AlbumCollection{}, ErrCollectionNameExists
	}
	var maxSort int
	if err := db.Model(&AlbumCollection{}).Select("COALESCE(MAX(sort), -1)").Scan(&maxSort).Error; err != nil {
		return AlbumCollection{}, err
	}
	collection := AlbumCollection{Name: name, Sort: maxSort + 1}
	if err := db.Create(&collection).Error; err != nil {
		return AlbumCollection{}, err
	}
	return collection, nil
}

// 合集改名; 改成和别的合集同名时拒绝
func RenameAlbumCollection(db *gorm.DB, id int, name string) error {
	var exists int64
	if err := db.Model(&AlbumCollection{}).
		Where("name = ? AND id <> ?", name, id).
		Count(&exists).Error; err != nil {
		return err
	}
	if exists > 0 {
		return ErrCollectionNameExists
	}
	result := db.Model(&AlbumCollection{}).Where("id = ?", id).Update("name", name)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// 删除合集: 合集里的照片回到未分组, 不会被一起删掉
func DeleteAlbumCollection(db *gorm.DB, id int) error {
	return db.Transaction(func(tx *gorm.DB) error {
		// 先锁合集行: 和「把照片放进合集」按同一个顺序加锁, 不会互相等成死锁,
		// 也保证检查到删除之间没有别的事务把照片再挂进来
		if err := ensureCollectionExists(tx, id); err != nil {
			return err
		}
		if err := tx.Model(&AlbumPhoto{}).Where("collection_id = ?", id).
			Update("collection_id", 0).Error; err != nil {
			return err
		}
		result := tx.Delete(&AlbumCollection{}, id)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

// 把一张照片放进合集; collectionID=0 表示移回未分组。
// 合集不存在时返回 ErrRecordNotFound, 不会留下一行指向不存在的合集。
//
// 存在性检查和更新在同一个事务里, 并且锁住合集行: 原来分成两条语句,
// 检查通过后合集被并发删掉, 更新仍然会把照片挂到一个已经不存在的合集上,
// 照片从所有合集筛选里消失, 后台也清不掉。
func SetAlbumPhotoCollection(db *gorm.DB, uploadId, collectionId int) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := ensureCollectionExists(tx, collectionId); err != nil {
			return err
		}
		result := tx.Model(&AlbumPhoto{}).Where("upload_id = ?", uploadId).Update("collection_id", collectionId)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

// 批量放进 / 移出合集, 返回实际更新的照片数
func SetAlbumPhotosCollection(db *gorm.DB, uploadIds []int, collectionId int) (int64, error) {
	if len(uploadIds) == 0 {
		return 0, nil
	}
	var rows int64
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := ensureCollectionExists(tx, collectionId); err != nil {
			return err
		}
		result := tx.Model(&AlbumPhoto{}).
			Where("upload_id IN ?", uploadIds).
			Update("collection_id", collectionId)
		rows = result.RowsAffected
		return result.Error
	})
	if err != nil {
		return 0, err
	}
	return rows, nil
}

// 合集存在性检查; 在事务里时锁住这一行 (MySQL), 和删除合集串行。
// SQLite 不支持 FOR UPDATE, 靠事务本身串行。
func ensureCollectionExists(db *gorm.DB, collectionId int) error {
	if collectionId <= 0 {
		return nil
	}
	query := db.Model(&AlbumCollection{}).Where("id = ?", collectionId)
	if db.Dialector.Name() == "mysql" {
		query = query.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var ids []int
	if err := query.Limit(1).Pluck("id", &ids).Error; err != nil {
		return err
	}
	if len(ids) == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
