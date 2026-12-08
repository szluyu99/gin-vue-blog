package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 编辑一个已经不存在的 id: 以前 Updates 影响 0 行也返回成功, 接口回一份
// 并不存在的数据; 负数 id 更会被当成新建, 直接建出负主键的记录.
// 这里逐个资源确认返回「参数错误 + 不存在」, 并且没有留下任何数据.
func TestSaveOrUpdateRejectsMissingAndNegativeID(t *testing.T) {
	env := newTestEnv(t)
	author := env.loginAs(9, "blogger")
	assert.Nil(t, env.db.Create(&model.UserAuth{
		Model: model.Model{ID: author.ID}, Username: "blogger", Password: "x",
		UserInfo: &model.UserInfo{Nickname: "博主"},
	}).Error)

	talk := &Talk{}
	page := &Page{}
	link := &Link{}
	category := &Category{}
	tag := &Tag{}
	menu := &Menu{}
	resource := &Resource{}
	role := &Role{}
	env.engine.POST("/talk", talk.SaveOrUpdate)
	env.engine.GET("/talk/:id", talk.GetDetail)
	env.engine.POST("/page", page.SaveOrUpdate)
	env.engine.POST("/link", link.SaveOrUpdate)
	env.engine.POST("/category", category.SaveOrUpdate)
	env.engine.POST("/tag", tag.SaveOrUpdate)
	env.engine.POST("/menu", menu.SaveOrUpdate)
	env.engine.POST("/resource", resource.SaveOrUpdate)
	env.engine.POST("/role", role.SaveOrUpdate)

	cases := []struct {
		name string
		path string
		body map[string]any
	}{
		{"说说", "/talk", map[string]any{"content": "改一条不存在的说说"}},
		{"页面", "/page", map[string]any{"name": "ghost", "label": "不存在"}},
		{"友链", "/link", map[string]any{"name": "ghost", "address": "https://example.com"}},
		{"分类", "/category", map[string]any{"name": "ghost"}},
		{"标签", "/tag", map[string]any{"name": "ghost"}},
		{"菜单", "/menu", map[string]any{"name": "ghost", "path": "/ghost"}},
		{"资源", "/resource", map[string]any{"name": "ghost", "url": "/v1/ghost", "request_method": "GET"}},
		{"角色", "/role", map[string]any{"name": "ghost", "label": "ghost"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			for _, id := range []int{999999, -1} {
				body := map[string]any{"id": id}
				for k, v := range c.body {
					body[k] = v
				}
				resp := env.do(t, http.MethodPost, c.path, body)
				assert.Equal(t, g.ErrRequest.Code(), resp.Code, "id=%d", id)
				assert.Contains(t, resp.Message, "不存在", "id=%d", id)
			}
		})
	}

	// 说说详情: 不存在时是「资源不存在」, 不再报数据库异常
	resp := env.do(t, http.MethodGet, "/talk/999999", nil)
	assert.Equal(t, g.ErrResourceNotExist.Code(), resp.Code)

	// 不该留下任何记录: 负数 id 以前会走 Create, 建出负主键的说说 / 页面 / 友链...
	assert.Zero(t, countRows(t, env, &model.Talk{}))
	assert.Zero(t, countRows(t, env, &model.Page{}))
	assert.Zero(t, countRows(t, env, &model.FriendLink{}))
	assert.Zero(t, countRows(t, env, &model.Category{}))
	assert.Zero(t, countRows(t, env, &model.Tag{}))
	assert.Zero(t, countRows(t, env, &model.Menu{}))
	assert.Zero(t, countRows(t, env, &model.Resource{}))
	assert.Zero(t, countRows(t, env, &model.Role{}))
}

// 更新不存在的角色时, 事务里不该再给这个角色写资源 / 菜单关联
func TestUpdateMissingRoleLeavesNoRelation(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(9, "blogger")

	role := &Role{}
	env.engine.POST("/role", role.SaveOrUpdate)
	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"id": 999999, "name": "ghost", "label": "ghost",
		"resource_ids": []int{1, 2}, "menu_ids": []int{3},
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "角色不存在")

	assert.Zero(t, countRows(t, env, &model.RoleResource{}))
	assert.Zero(t, countRows(t, env, &model.RoleMenu{}))
}

// 顺手确认提示里带上资源名, 而不是笼统的「数据库操作异常」
func TestMissingIDMessageNamesTheResource(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(9, "blogger")
	category := &Category{}
	env.engine.POST("/category", category.SaveOrUpdate)

	resp := env.do(t, http.MethodPost, "/category", map[string]any{"id": 999999, "name": "ghost"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.True(t, strings.Contains(resp.Message, "分类不存在"))
}

func countRows(t *testing.T, env *testEnv, dest any) int64 {
	t.Helper()
	var n int64
	assert.Nil(t, env.db.Model(dest).Count(&n).Error)
	return n
}
