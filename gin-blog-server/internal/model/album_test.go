package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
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

	list, total, err := GetAlbumPhotos(db, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, list, 2)

	// 第二张后加入, 排在前面
	assert.Equal(t, "海边", list[0].Caption)
	assert.Equal(t, "public/uploaded/2.png", list[0].Url)
	assert.Equal(t, "第一张.png", list[1].Caption)

	// 分页: 每页 1 条
	page2, _, err := GetAlbumPhotos(db, 2, 1)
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
