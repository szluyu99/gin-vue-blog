package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 角色接口: 新增/编辑时维护 role_resource 与 role_menu 关联
func TestRoleAPI(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Role{}
	env.engine.GET("/role/list", api.GetTreeList)
	env.engine.GET("/role/option", api.GetOption)
	env.engine.POST("/role", api.SaveOrUpdate)
	env.engine.DELETE("/role", api.Delete)

	// 准备一个资源和一个菜单
	resource, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	menu := model.Menu{Name: "文章管理", Path: "/article"}
	assert.Nil(t, env.db.Create(&menu).Error)

	// 新增角色: 只传名称和标签
	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "editor", "label": "编辑",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var role model.Role
	assert.Nil(t, env.db.Where("name", "editor").First(&role).Error)

	// 名称 / 标识重复要给出明确提示, 而不是数据库异常
	resp = env.do(t, http.MethodPost, "/role", map[string]any{"name": "editor", "label": "另一个编辑"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/role", map[string]any{"name": "editor2", "label": "编辑"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 缺少必填的 label
	resp = env.do(t, http.MethodPost, "/role", map[string]any{"name": "no-label"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 编辑角色: 关联资源和菜单
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": role.ID, "name": "editor", "label": "编辑者",
		"resource_ids": []int{resource.ID}, "menu_ids": []int{menu.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 列表中带出关联的 id
	resp = env.do(t, http.MethodGet, "/role/list?page_num=1&page_size=10", nil)
	var page PageResult[model.RoleVO]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "编辑者", page.List[0].Label)
	assert.Equal(t, []int{resource.ID}, page.List[0].ResourceIds)
	assert.Equal(t, []int{menu.ID}, page.List[0].MenuIds)

	// 关联生效后, 权限校验应通过
	pass, err := model.CheckRoleAuth(env.db, role.ID, "/article/list", "GET")
	assert.Nil(t, err)
	assert.True(t, pass)

	// 选项列表
	resp = env.do(t, http.MethodGet, "/role/option", nil)
	var options []model.OptionVO
	decodeData(t, resp.Data, &options)
	assert.Len(t, options, 1)

	// 删除角色, 关联关系一并清理
	resp = env.do(t, http.MethodDelete, "/role", []int{role.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var count int64
	env.db.Model(&model.RoleResource{}).Where("role_id = ?", role.ID).Count(&count)
	assert.Equal(t, int64(0), count)
	env.db.Model(&model.RoleMenu{}).Where("role_id = ?", role.ID).Count(&count)
	assert.Equal(t, int64(0), count)

	resp = env.do(t, http.MethodGet, "/role/list", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 内置的前台用户角色不允许删除: 注册流程依赖它, 删了新用户就注册不了
	builtin := model.Role{Name: model.FrontUserRoleName, Label: "普通用户"}
	assert.Nil(t, env.db.Create(&builtin).Error)
	resp = env.do(t, http.MethodDelete, "/role", []int{builtin.ID})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Nil(t, env.db.First(&model.Role{}, builtin.ID).Error, "内置角色要还在")
}

// 新增角色时带上的资源与菜单要保存下来, 以前这两个字段在新增分支被丢弃了
func TestRoleCreateKeepsRelations(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)
	env.engine.GET("/role/list", api.GetTreeList)

	resource, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	menu := model.Menu{Name: "文章管理", Path: "/article"}
	assert.Nil(t, env.db.Create(&menu).Error)

	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "editor", "label": "编辑",
		"resource_ids": []int{resource.ID}, "menu_ids": []int{menu.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[model.RoleVO]
	decodeData(t, env.do(t, http.MethodGet, "/role/list?page_num=1&page_size=10", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, []int{resource.ID}, page.List[0].ResourceIds)
	assert.Equal(t, []int{menu.ID}, page.List[0].MenuIds)

	// 新角色立刻就有权限, 不需要再编辑一次
	pass, err := model.CheckRoleAuth(env.db, page.List[0].ID, "/article/list", "GET")
	assert.Nil(t, err)
	assert.True(t, pass)
}

// 角色列表: 每个角色带出各自的关联, 没有关联的给 []; 查关联出错要报错,
// 不能带着空权限返回 (编辑弹窗回填后一保存就把权限清空了)
func TestRoleListRelationsBatch(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Role{}
	env.engine.GET("/role/list", api.GetTreeList)

	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论列表", "/comment/list", "GET", false)
	assert.Nil(t, err)
	m1 := model.Menu{Name: "文章管理", Path: "/article"}
	assert.Nil(t, env.db.Create(&m1).Error)

	roles := []model.Role{{Name: "a", Label: "A"}, {Name: "b", Label: "B"}, {Name: "c", Label: "C"}}
	for i := range roles {
		assert.Nil(t, env.db.Create(&roles[i]).Error)
	}
	assert.Nil(t, env.db.Create(&[]model.RoleResource{
		{RoleId: roles[0].ID, ResourceId: r2.ID},
		{RoleId: roles[0].ID, ResourceId: r1.ID},
		{RoleId: roles[1].ID, ResourceId: r2.ID},
	}).Error)
	assert.Nil(t, env.db.Create(&model.RoleMenu{RoleId: roles[1].ID, MenuId: m1.ID}).Error)

	resp := env.do(t, http.MethodGet, "/role/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var page PageResult[model.RoleVO]
	decodeData(t, resp.Data, &page)
	assert.Len(t, page.List, 3)
	assert.Equal(t, []string{"a", "b", "c"}, []string{page.List[0].Name, page.List[1].Name, page.List[2].Name})
	assert.Equal(t, []int{r1.ID, r2.ID}, page.List[0].ResourceIds)
	assert.Equal(t, []int{}, page.List[0].MenuIds)
	assert.Equal(t, []int{r2.ID}, page.List[1].ResourceIds)
	assert.Equal(t, []int{m1.ID}, page.List[1].MenuIds)
	assert.Equal(t, []int{}, page.List[2].ResourceIds)

	// 关联表查询失败: 必须报错, 不能返回空权限
	assert.Nil(t, env.db.Migrator().DropTable(&model.RoleMenu{}))
	resp = env.do(t, http.MethodGet, "/role/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.ErrDbOp.Code(), resp.Code)
}

// 不能禁用 / 删除自己正在用的角色: 禁用的角色不参与鉴权, 删掉连关联都没了,
// 自己的后台权限会一起消失, 而且再也进不了这个页面把它恢复
func TestRoleCannotDisableOrDeleteSelfRole(t *testing.T) {
	env := newTestEnv(t)
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)
	env.engine.DELETE("/role", api.Delete)
	env.engine.GET("/role/list", api.GetTreeList)

	mine := model.Role{Name: "mine", Label: "我的角色"}
	other := model.Role{Name: "other", Label: "别的角色"}
	assert.Nil(t, env.db.Create(&mine).Error)
	assert.Nil(t, env.db.Create(&other).Error)
	user := createUser(t, env, "admin", "管理员", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: user.ID, RoleId: mine.ID}).Error)
	env.user = user

	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"id": mine.ID, "name": mine.Name, "label": mine.Label, "is_disable": true,
	})
	assert.Equal(t, g.ErrRoleSelfUse.Code(), resp.Code)
	var got model.Role
	assert.Nil(t, env.db.First(&got, mine.ID).Error)
	assert.False(t, got.IsDisable)

	// 列表里标出当前账号在用的角色, 前端据此置灰
	var page PageResult[model.RoleVO]
	decodeData(t, env.do(t, http.MethodGet, "/role/list?page_num=1&page_size=10", nil).Data, &page)
	assert.Len(t, page.List, 2)
	for _, role := range page.List {
		assert.Equal(t, role.ID == mine.ID, role.IsSelfRole, role.Name)
	}

	// 删除自己的角色也要拦下
	resp = env.do(t, http.MethodDelete, "/role", []int{mine.ID})
	assert.Equal(t, g.ErrRoleSelfUse.Code(), resp.Code)
	assert.Nil(t, env.db.First(&model.Role{}, mine.ID).Error)

	// 别的角色照常可以删
	resp = env.do(t, http.MethodDelete, "/role", []int{other.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超管不靠角色鉴权, 自己的角色照样能禁用
	env.user = &model.UserAuth{Model: model.Model{ID: user.ID}, Username: user.Username, IsSuper: true}
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": mine.ID, "name": mine.Name, "label": mine.Label, "is_disable": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}
