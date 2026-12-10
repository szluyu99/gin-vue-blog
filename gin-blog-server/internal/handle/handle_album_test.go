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
	env.engine.GET("/front/album", api.FrontList)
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
