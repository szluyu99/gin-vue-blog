package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

func newAlbumEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newTestEnv(t)
	api := Album{}
	env.engine.PUT("/album", api.Add)
	env.engine.DELETE("/album", api.Remove)
	env.engine.GET("/front/album", api.FrontList)
	return env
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
