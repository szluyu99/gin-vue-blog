package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func newAlbumEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newTestEnv(t)
	api := Album{}
	env.engine.PUT("/album", api.Add)
	env.engine.DELETE("/album", api.Remove)
	env.engine.GET("/album/list", api.GetList)
	env.engine.PATCH("/album", api.UpdateCaption)
	env.engine.PUT("/album/move", api.Move)
	env.engine.GET("/album/collections", api.GetCollections)
	env.engine.POST("/album/collection", api.CreateCollection)
	env.engine.PATCH("/album/collection", api.RenameCollection)
	env.engine.DELETE("/album/collection", api.RemoveCollection)
	env.engine.PUT("/album/collection", api.SetPhotoCollection)
	env.engine.PUT("/album/collection/batch", api.SetPhotosCollection)
	env.engine.GET("/front/album", api.FrontList)
	env.engine.GET("/front/album/collections", api.FrontCollections)
	return env
}

// 后台相册列表 / 改说明 / 调顺序
func TestAlbumManage(t *testing.T) {
	env := newAlbumEnv(t)

	a := model.Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	b := model.Upload{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png"}
	assert.Nil(t, env.db.Create(&a).Error)
	assert.Nil(t, env.db.Create(&b).Error)
	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodPut, "/album", map[string]any{
		"upload_ids": []int{a.ID, b.ID},
	}).Code)

	var page PageResult[model.AlbumAdminVO]
	decodeData(t, env.do(t, http.MethodGet, "/album/list", nil).Data, &page)
	assert.Equal(t, int64(2), page.Total)
	// 同 sort 按 id 倒序: 后加的 b 在前
	assert.Equal(t, "b.png", page.List[0].Name)
	assert.Empty(t, page.List[0].Caption)

	// 改说明: 前后空格去掉, 前台跟着变
	resp := env.do(t, http.MethodPatch, "/album", map[string]any{"upload_id": a.ID, "caption": "  第一张  "})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var front PageResult[model.AlbumPhotoVO]
	decodeData(t, env.do(t, http.MethodGet, "/front/album", nil).Data, &front)
	assert.Equal(t, "第一张", front.List[1].Caption)

	// 说明超过 255 字: 参数错误
	resp = env.do(t, http.MethodPatch, "/album", map[string]any{
		"upload_id": a.ID, "caption": strings.Repeat("长", 256),
	})
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	// 不在相册里的上传记录
	resp = env.do(t, http.MethodPatch, "/album", map[string]any{"upload_id": 999, "caption": "x"})
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	// a 上移一位: 排到 b 前面
	decodeData(t, env.do(t, http.MethodGet, "/album/list", nil).Data, &page)
	aRow := page.List[1]
	resp = env.do(t, http.MethodPut, "/album/move", map[string]any{"id": aRow.Id, "direction": "up"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, env.do(t, http.MethodGet, "/album/list", nil).Data, &page)
	assert.Equal(t, "a.png", page.List[0].Name)

	// 非法方向
	resp = env.do(t, http.MethodPut, "/album/move", map[string]any{"id": aRow.Id, "direction": "left"})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
}

// 加入 / 移出相册: 返回实际变更数量, 前台列表跟着变
func TestAlbumAddRemove(t *testing.T) {
	env := newAlbumEnv(t)

	a := model.Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	assert.Nil(t, env.db.Create(&a).Error)

	resp := env.do(t, http.MethodPut, "/album", map[string]any{"upload_ids": []int{a.ID}})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var added int64
	decodeData(t, resp.Data, &added)
	assert.Equal(t, int64(1), added)

	// 重复加入不新增
	resp = env.do(t, http.MethodPut, "/album", map[string]any{"upload_ids": []int{a.ID}})
	decodeData(t, resp.Data, &added)
	assert.Zero(t, added)

	resp = env.do(t, http.MethodGet, "/front/album", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page PageResult[model.AlbumPhotoVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "a.png", page.List[0].Caption)

	// 移出后前台为空
	resp = env.do(t, http.MethodDelete, "/album", map[string]any{"upload_ids": []int{a.ID}})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var removed int64
	decodeData(t, resp.Data, &removed)
	assert.Equal(t, int64(1), removed)

	page = PageResult[model.AlbumPhotoVO]{}
	decodeData(t, env.do(t, http.MethodGet, "/front/album", nil).Data, &page)
	assert.Zero(t, page.Total)
}

// 空 id 列表是参数错误; 不存在的上传记录不建行
func TestAlbumRejectsEmptyAndMissing(t *testing.T) {
	env := newAlbumEnv(t)

	resp := env.do(t, http.MethodPut, "/album", map[string]any{"upload_ids": []int{}})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodDelete, "/album", map[string]any{"upload_ids": []int{}})
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	resp = env.do(t, http.MethodPut, "/album", map[string]any{"upload_ids": []int{999}})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var added int64
	decodeData(t, resp.Data, &added)
	assert.Zero(t, added)

	var count int64
	assert.Nil(t, env.db.Model(&model.AlbumPhoto{}).Count(&count).Error)
	assert.Zero(t, count)
}

// 相册合集: 新建 / 改名 / 分照片 / 前台筛选 / 删除后回到未分组
func TestAlbumCollections(t *testing.T) {
	env := newAlbumEnv(t)

	// 新建两个合集, 重名报参数错误
	resp := env.do(t, http.MethodPost, "/album/collection", map[string]any{"name": "  旅行  "})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var travel model.AlbumCollection
	decodeData(t, resp.Data, &travel)
	assert.Equal(t, "旅行", travel.Name, "名称前后空格要去掉")

	resp = env.do(t, http.MethodPost, "/album/collection", map[string]any{"name": "日常"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var daily model.AlbumCollection
	decodeData(t, resp.Data, &daily)

	resp = env.do(t, http.MethodPost, "/album/collection", map[string]any{"name": "旅行"})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodPost, "/album/collection", map[string]any{"name": "   "})
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	// 改名成已有名称被拒绝, 改成新名字成功
	resp = env.do(t, http.MethodPatch, "/album/collection", map[string]any{"id": daily.ID, "name": "旅行"})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodPatch, "/album/collection", map[string]any{"id": daily.ID, "name": "生活"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	a := model.Upload{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png"}
	b := model.Upload{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png"}
	assert.Nil(t, env.db.Create(&a).Error)
	assert.Nil(t, env.db.Create(&b).Error)
	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodPut, "/album", map[string]any{
		"upload_ids": []int{a.ID, b.ID},
	}).Code)

	// 单张放进旅行; 批量把两张都放进旅行
	resp = env.do(t, http.MethodPut, "/album/collection", map[string]any{"upload_id": a.ID, "collection_id": travel.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodPut, "/album/collection/batch", map[string]any{
		"upload_ids": []int{a.ID, b.ID}, "collection_id": travel.ID,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var updated int64
	decodeData(t, resp.Data, &updated)
	assert.Equal(t, int64(2), updated)

	// 不存在的合集 / 照片
	resp = env.do(t, http.MethodPut, "/album/collection", map[string]any{"upload_id": a.ID, "collection_id": 999})
	assert.NotEqual(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodPut, "/album/collection/batch", map[string]any{
		"upload_ids": []int{}, "collection_id": 0,
	})
	assert.NotEqual(t, g.SUCCESS, resp.Code)

	// 合集列表带照片数
	var collections []model.AlbumCollectionVO
	decodeData(t, env.do(t, http.MethodGet, "/album/collections", nil).Data, &collections)
	assert.Len(t, collections, 2)
	assert.Equal(t, "旅行", collections[0].Name)
	assert.Equal(t, int64(2), collections[0].Count)
	assert.Equal(t, b.Url, collections[0].CoverUrl)

	// 前台按合集筛选
	var front PageResult[model.AlbumPhotoVO]
	decodeData(t, env.do(t, http.MethodGet, "/front/album?collection_id="+itoa(travel.ID), nil).Data, &front)
	assert.Equal(t, int64(2), front.Total)
	decodeData(t, env.do(t, http.MethodGet, "/front/album?collection_id="+itoa(daily.ID), nil).Data, &front)
	assert.Zero(t, front.Total)
	// 前台合集列表
	decodeData(t, env.do(t, http.MethodGet, "/front/album/collections", nil).Data, &collections)
	assert.Len(t, collections, 2)

	// 删除合集: 照片回到未分组, 没有被删
	resp = env.do(t, http.MethodDelete, "/album/collection?id="+itoa(travel.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, env.do(t, http.MethodGet, "/front/album", nil).Data, &front)
	assert.Equal(t, int64(2), front.Total)
	resp = env.do(t, http.MethodDelete, "/album/collection?id="+itoa(travel.ID), nil)
	assert.NotEqual(t, g.SUCCESS, resp.Code)
}
