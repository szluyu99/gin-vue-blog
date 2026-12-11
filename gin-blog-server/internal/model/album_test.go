package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

// 加入相册: 只收真实的上传记录, 重复加入不新增, 返回新增数量
func TestAddAlbumPhotos(t *testing.T) {
	db := newModelDB(t)

	a := Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	b := Upload{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png"}
	assert.Nil(t, db.Create(&a).Error)
	assert.Nil(t, db.Create(&b).Error)

	rows, err := AddAlbumPhotos(db, []int{a.ID, b.ID, 999})
	assert.Nil(t, err)
	assert.Equal(t, int64(2), rows, "不存在的上传记录不能凭空建一行")

	// 再加一次: 已在相册里的跳过, 不重复计数
	rows, err = AddAlbumPhotos(db, []int{a.ID})
	assert.Nil(t, err)
	assert.Zero(t, rows)

	var count int64
	assert.Nil(t, db.Model(&AlbumPhoto{}).Count(&count).Error)
	assert.Equal(t, int64(2), count)

	// 空列表不报错
	rows, err = AddAlbumPhotos(db, nil)
	assert.Nil(t, err)
	assert.Zero(t, rows)
}

// 移出相册只删关联, 不动上传记录
func TestDeleteAlbumPhotosByUploadIds(t *testing.T) {
	db := newModelDB(t)

	a := Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	b := Upload{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png"}
	assert.Nil(t, db.Create(&a).Error)
	assert.Nil(t, db.Create(&b).Error)
	_, err := AddAlbumPhotos(db, []int{a.ID, b.ID})
	assert.Nil(t, err)

	rows, err := DeleteAlbumPhotosByUploadIds(db, []int{a.ID})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)

	var albumLeft int64
	assert.Nil(t, db.Model(&AlbumPhoto{}).Count(&albumLeft).Error)
	assert.Equal(t, int64(1), albumLeft)

	var uploadLeft int64
	assert.Nil(t, db.Model(&Upload{}).Count(&uploadLeft).Error)
	assert.Equal(t, int64(2), uploadLeft, "移出相册不能删上传记录")
}

// 前台列表: 按加入顺序倒序, 说明为空时退回文件名, 上传记录被删的不出现
func TestGetAlbumPhotos(t *testing.T) {
	db := newModelDB(t)

	first := Upload{Name: "第一张.png", Key: "k1", Url: "public/uploaded/1.png"}
	second := Upload{Name: "第二张.png", Key: "k2", Url: "public/uploaded/2.png"}
	gone := Upload{Name: "被删的.png", Key: "k3", Url: "public/uploaded/3.png"}
	for _, u := range []*Upload{&first, &second, &gone} {
		assert.Nil(t, db.Create(u).Error)
	}
	_, err := AddAlbumPhotos(db, []int{first.ID, second.ID, gone.ID})
	assert.Nil(t, err)
	// 给第二张写个说明: 有说明时用它, 没有的用文件名
	assert.Nil(t, db.Model(&AlbumPhoto{}).Where("upload_id = ?", second.ID).
		Update("caption", "海边").Error)
	// 上传记录被删 (走的是完整删除流程时会顺带清关联, 这里只验证 join 本身不露断链)
	assert.Nil(t, db.Delete(&Upload{}, gone.ID).Error)

	list, total, err := GetAlbumPhotos(db, 0, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, list, 2)

	// 第二张后加入, 排在前面
	assert.Equal(t, "海边", list[0].Caption)
	assert.Equal(t, "public/uploaded/2.png", list[0].Url)
	assert.Equal(t, "第一张.png", list[1].Caption)

	// 分页: 每页 1 条
	page2, _, err := GetAlbumPhotos(db, 0, 2, 1)
	assert.Nil(t, err)
	assert.Len(t, page2, 1)
	assert.Equal(t, "第一张.png", page2[0].Caption)
}

// 媒体库列表补 in_album 标记
func TestGetUploadListMarksAlbum(t *testing.T) {
	db := newModelDB(t)

	a := Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	b := Upload{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png"}
	assert.Nil(t, db.Create(&a).Error)
	assert.Nil(t, db.Create(&b).Error)
	_, err := AddAlbumPhotos(db, []int{a.ID})
	assert.Nil(t, err)

	list, total, err := GetUploadList(db, "", 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	for _, item := range list {
		if item.ID == a.ID {
			assert.True(t, item.InAlbum)
		} else {
			assert.False(t, item.InAlbum)
		}
	}
}

// 说明可以改, 后台列表给的是原始说明 (不做文件名回落), 前台才回落
func TestUpdateAlbumCaption(t *testing.T) {
	db := newModelDB(t)

	a := Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	assert.Nil(t, db.Create(&a).Error)
	_, err := AddAlbumPhotos(db, []int{a.ID})
	assert.Nil(t, err)

	assert.Nil(t, UpdateAlbumCaption(db, a.ID, "海边"))
	front, _, err := GetAlbumPhotos(db, 0, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, "海边", front[0].Caption)

	// 后台列表: 原始说明与文件名都在
	admin, total, err := GetAlbumAdminList(db, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "海边", admin[0].Caption)
	assert.Equal(t, "a.png", admin[0].Name)
	assert.Equal(t, a.ID, admin[0].UploadId)

	// 清空说明: 前台退回文件名
	assert.Nil(t, UpdateAlbumCaption(db, a.ID, ""))
	front, _, _ = GetAlbumPhotos(db, 0, 1, 10)
	assert.Equal(t, "a.png", front[0].Caption)

	// 不在相册里的上传记录: 返回未找到
	assert.ErrorIs(t, UpdateAlbumCaption(db, 999, "x"), gorm.ErrRecordNotFound)
}

// 上移 / 下移: 相邻交换并把整表重排成 0..n-1; 两端不动; 不存在的 id 报未找到
func TestMoveAlbumPhoto(t *testing.T) {
	db := newModelDB(t)

	var uploads []Upload
	for _, name := range []string{"a.png", "b.png", "c.png"} {
		u := Upload{Name: name, Key: "k-" + name, Url: "public/uploaded/" + name}
		assert.Nil(t, db.Create(&u).Error)
		uploads = append(uploads, u)
	}
	ids := []int{uploads[0].ID, uploads[1].ID, uploads[2].ID}
	_, err := AddAlbumPhotos(db, ids)
	assert.Nil(t, err)

	order := func() []string {
		list, _, err := GetAlbumAdminList(db, 1, 10)
		assert.Nil(t, err)
		names := make([]string, 0, len(list))
		for _, item := range list {
			names = append(names, item.Name)
		}
		return names
	}

	// 初始: 同 sort=0, 按 id 倒序, 最后加进来的 c 在最前
	assert.Equal(t, []string{"c.png", "b.png", "a.png"}, order())

	// c 下移一位: c 与 b 交换
	assert.Nil(t, MoveAlbumPhoto(db, adminIdOf(t, db, uploads[2].ID), false))
	assert.Equal(t, []string{"b.png", "c.png", "a.png"}, order())

	// a 上移两次: [b,c,a] -> [b,a,c] -> [a,b,c]
	assert.Nil(t, MoveAlbumPhoto(db, adminIdOf(t, db, uploads[0].ID), true))
	assert.Equal(t, []string{"b.png", "a.png", "c.png"}, order())
	assert.Nil(t, MoveAlbumPhoto(db, adminIdOf(t, db, uploads[0].ID), true))
	assert.Equal(t, []string{"a.png", "b.png", "c.png"}, order())

	// 已经在最前再上移: 不动, 也不报错
	assert.Nil(t, MoveAlbumPhoto(db, adminIdOf(t, db, uploads[0].ID), true))
	assert.Equal(t, []string{"a.png", "b.png", "c.png"}, order())

	// 重排后 sort 是 0..n-1
	admin, _, err := GetAlbumAdminList(db, 1, 10)
	assert.Nil(t, err)
	for i, item := range admin {
		assert.Equal(t, i, item.Sort)
	}

	// 不存在的相册照片
	assert.ErrorIs(t, MoveAlbumPhoto(db, 999, true), gorm.ErrRecordNotFound)
}

// 取某条上传记录在相册里的行 id
func adminIdOf(t *testing.T, db *gorm.DB, uploadId int) int {
	t.Helper()
	var photo AlbumPhoto
	assert.Nil(t, db.Where("upload_id = ?", uploadId).First(&photo).Error)
	return photo.ID
}

// 合集: 新建排序、重名拒绝、改名、删除后照片回到未分组
func TestAlbumCollections(t *testing.T) {
	db := newModelDB(t)

	travel, err := CreateAlbumCollection(db, "旅行")
	assert.Nil(t, err)
	daily, err := CreateAlbumCollection(db, "日常")
	assert.Nil(t, err)
	assert.Equal(t, travel.Sort+1, daily.Sort, "新合集排在已有合集后面")

	// 重名直接拒绝: 筛选器里不能出现两个同名合集
	_, err = CreateAlbumCollection(db, "旅行")
	assert.ErrorIs(t, err, ErrCollectionNameExists)

	// 改名成已有的名字同样拒绝, 改成新名字可以
	assert.ErrorIs(t, RenameAlbumCollection(db, daily.ID, "旅行"), ErrCollectionNameExists)
	assert.Nil(t, RenameAlbumCollection(db, daily.ID, "生活"))
	assert.ErrorIs(t, RenameAlbumCollection(db, 999, "不存在"), gorm.ErrRecordNotFound)

	a := Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	b := Upload{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png"}
	for _, u := range []*Upload{&a, &b} {
		assert.Nil(t, db.Create(u).Error)
	}
	_, err = AddAlbumPhotos(db, []int{a.ID, b.ID})
	assert.Nil(t, err)
	assert.Nil(t, SetAlbumPhotoCollection(db, a.ID, travel.ID))
	assert.Nil(t, SetAlbumPhotoCollection(db, b.ID, travel.ID))
	// 不存在的合集不能挂上去
	assert.ErrorIs(t, SetAlbumPhotoCollection(db, a.ID, 999), gorm.ErrRecordNotFound)
	// 不在相册里的上传记录
	c := Upload{Name: "c.png", Key: "k-c", Url: "public/uploaded/c.png"}
	assert.Nil(t, db.Create(&c).Error)
	assert.ErrorIs(t, SetAlbumPhotoCollection(db, c.ID, 0), gorm.ErrRecordNotFound)

	list, err := GetAlbumCollections(db)
	assert.Nil(t, err)
	assert.Len(t, list, 2)
	assert.Equal(t, "旅行", list[0].Name)
	assert.Equal(t, int64(2), list[0].Count)
	// 合集封面取排序最靠前的一张 (同 sort 按 id 倒序)
	assert.Equal(t, b.Url, list[0].CoverUrl)

	// 前台按合集筛选: 只有这个合集里的照片
	photos, total, err := GetAlbumPhotos(db, travel.ID, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, photos, 2)
	// 空合集
	photos, total, err = GetAlbumPhotos(db, daily.ID, 1, 10)
	assert.Nil(t, err)
	assert.Zero(t, total)
	assert.Empty(t, photos)

	// 删除合集: 照片回到未分组, 不会被一起删
	assert.Nil(t, DeleteAlbumCollection(db, travel.ID))
	var moved int64
	assert.Nil(t, db.Model(&AlbumPhoto{}).Where("collection_id = ?", travel.ID).Count(&moved).Error)
	assert.Zero(t, moved)
	var left int64
	assert.Nil(t, db.Model(&AlbumPhoto{}).Count(&left).Error)
	assert.Equal(t, int64(2), left)
	assert.ErrorIs(t, DeleteAlbumCollection(db, travel.ID), gorm.ErrRecordNotFound)
}

// 排序只在自己所属合集的范围内生效, 不能把别的合集里的照片挤乱
func TestMoveAlbumPhotoWithinCollection(t *testing.T) {
	db := newModelDB(t)

	travel, err := CreateAlbumCollection(db, "旅行")
	assert.Nil(t, err)
	daily, err := CreateAlbumCollection(db, "日常")
	assert.Nil(t, err)

	uploads := make([]Upload, 3)
	for i := range uploads {
		uploads[i] = Upload{Name: string(rune('a'+i)) + ".png", Key: "k" + string(rune('a'+i)), Url: "public/uploaded/x.png"}
		assert.Nil(t, db.Create(&uploads[i]).Error)
	}
	_, err = AddAlbumPhotos(db, []int{uploads[0].ID, uploads[1].ID, uploads[2].ID})
	assert.Nil(t, err)
	assert.Nil(t, SetAlbumPhotoCollection(db, uploads[0].ID, travel.ID))
	assert.Nil(t, SetAlbumPhotoCollection(db, uploads[1].ID, travel.ID))
	assert.Nil(t, SetAlbumPhotoCollection(db, uploads[2].ID, daily.ID))

	// 旅行合集里把第二张上移: 两张互换, 日常里的那张不受影响
	assert.Nil(t, MoveAlbumPhoto(db, adminIdOf(t, db, uploads[0].ID), true))
	travelPhotos, _, err := GetAlbumPhotos(db, travel.ID, 1, 10)
	assert.Nil(t, err)
	assert.Len(t, travelPhotos, 2)
	dailyPhotos, _, err := GetAlbumPhotos(db, daily.ID, 1, 10)
	assert.Nil(t, err)
	assert.Len(t, dailyPhotos, 1)
}

// 上传记录被清理、关联行却留下来时, 合集计数要和前台实际能看到的照片一致
func TestAlbumCollectionCountIgnoresOrphanPhotos(t *testing.T) {
	db := newModelDB(t)

	collection, err := CreateAlbumCollection(db, "旅行")
	assert.Nil(t, err)
	upload := Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	assert.Nil(t, db.Create(&upload).Error)
	_, err = AddAlbumPhotos(db, []int{upload.ID})
	assert.Nil(t, err)
	assert.Nil(t, SetAlbumPhotoCollection(db, upload.ID, collection.ID))

	// 模拟媒体清理失败: upload 行没了, album_photo 关联还在
	assert.Nil(t, db.Where("id = ?", upload.ID).Delete(&Upload{}).Error)

	list, err := GetAlbumCollections(db)
	assert.Nil(t, err)
	var got AlbumCollectionVO
	for _, item := range list {
		if item.Id == collection.ID {
			got = item
		}
	}
	assert.Equal(t, collection.ID, got.Id)
	assert.Zero(t, got.Count, "合集计数只算 upload 还在的照片")
	assert.Empty(t, got.CoverUrl)

	photos, total, err := GetAlbumPhotos(db, collection.ID, 1, 10)
	assert.Nil(t, err)
	assert.Zero(t, total)
	assert.Empty(t, photos)
}
