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

// 内置角色不能改也不能删: user 是注册流程依赖的角色, 给它加资源等于
// 给所有注册用户发后台权限; admin 持有全部后台资源, 只允许超管动
func TestRoleCannotModifyBuiltin(t *testing.T) {
	env := newTestEnv(t)
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)
	env.engine.DELETE("/role", api.Delete)

	userRole := model.Role{Name: model.FrontUserRoleName, Label: "普通用户"}
	adminRole := model.Role{Name: model.AdminRoleName, Label: "管理员"}
	assert.Nil(t, env.db.Create(&userRole).Error)
	assert.Nil(t, env.db.Create(&adminRole).Error)

	super := &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	env.user = super

	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"id": userRole.ID, "name": userRole.Name, "label": userRole.Label,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 超管可以改 admin 角色本身
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": adminRole.ID, "name": adminRole.Name, "label": adminRole.Label,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 普通管理员不能改
	env.user = createUser(t, env, "operator", "操作人", "123456")
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": adminRole.ID, "name": adminRole.Name, "label": adminRole.Label, "is_disable": true,
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	var got model.Role
	assert.Nil(t, env.db.First(&got, adminRole.ID).Error)
	assert.False(t, got.IsDisable)

	// 内置角色都不能删
	env.user = super
	for _, id := range []int{userRole.ID, adminRole.ID} {
		resp = env.do(t, http.MethodDelete, "/role", []int{id})
		assert.Equal(t, g.ErrRequest.Code(), resp.Code, "内置角色 %d 不能删", id)
		assert.Nil(t, env.db.First(&model.Role{}, id).Error)
	}
}

// 非超管只能授予 / 收回自己拥有的资源与菜单, 否则可以新建全权角色再挂到自己账号上
func TestRoleCannotGrantUnowned(t *testing.T) {
	env := newTestEnv(t)
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)

	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论审核", "/comment/review", "PUT", false)
	assert.Nil(t, err)
	m1 := model.Menu{Name: "文章管理", Path: "/article"}
	m2 := model.Menu{Name: "评论管理", Path: "/comment"}
	assert.Nil(t, env.db.Create(&m1).Error)
	assert.Nil(t, env.db.Create(&m2).Error)

	own := model.Role{Name: "operator-role", Label: "操作人角色"}
	assert.Nil(t, env.db.Create(&own).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{
		{RoleId: own.ID, ResourceId: r1.ID},
	}).Error)
	assert.Nil(t, env.db.Create(&model.RoleMenu{RoleId: own.ID, MenuId: m1.ID}).Error)

	operator := createUser(t, env, "operator", "操作人", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: own.ID}).Error)
	env.user = operator

	// 拥有的资源 / 菜单可以授出
	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "new-role", "label": "新角色",
		"resource_ids": []int{r1.ID}, "menu_ids": []int{m1.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 没有的资源 / 菜单不能授出
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "escalate", "label": "越权角色", "resource_ids": []int{r1.ID, r2.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "escalate2", "label": "越权角色2", "menu_ids": []int{m1.ID, m2.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	// 失败的请求不能留下角色
	var count int64
	env.db.Model(&model.Role{}).Where("name IN ?", []string{"escalate", "escalate2"}).Count(&count)
	assert.Equal(t, int64(0), count)

	// 编辑一个本来就持有更高权限的角色: 原样提交可以, 但撤销自己没有的权限不行
	privileged := model.Role{Name: "privileged", Label: "高权角色"}
	assert.Nil(t, env.db.Create(&privileged).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{
		{RoleId: privileged.ID, ResourceId: r2.ID},
	}).Error)
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": privileged.ID, "name": privileged.Name, "label": privileged.Label,
		"resource_ids": []int{r2.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": privileged.ID, "name": privileged.Name, "label": privileged.Label,
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	ids, err := model.GetResourceIdsByRoleId(env.db, privileged.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{r2.ID}, ids)
}

// 新建角色时 is_disable 不能被丢掉: 想先建一个禁用角色的调用方
// 实际建出来的是启用状态, 分配出去后立刻就能参与鉴权
func TestRoleCreateKeepsDisabled(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)

	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "auditor", "label": "审计", "is_disable": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var role model.Role
	assert.Nil(t, env.db.Where("name", "auditor").First(&role).Error)
	assert.True(t, role.IsDisable)
}

// 资源 / 菜单 id 不存在时不能写进关联表: 关联表没有外键, 写进去之后
// 前端会把这条查不到主人的关联当成一项权限勾上
func TestRoleRejectsMissingGrants(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)

	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "ghost", "label": "ghost", "resource_ids": []int{999999},
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "资源或菜单不存在")
	assert.Zero(t, countRows(t, env, &model.Role{}), "校验失败不能留下角色")
	assert.Zero(t, countRows(t, env, &model.RoleResource{}))

	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "ghost", "label": "ghost", "menu_ids": []int{999999},
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Zero(t, countRows(t, env, &model.Role{}))

	// 编辑已有角色: 传不存在的资源 id 时整体回滚, 原有授权不变
	resource, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"name": "editor", "label": "编辑", "resource_ids": []int{resource.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var role model.Role
	assert.Nil(t, env.db.Where("name", "editor").First(&role).Error)
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": role.ID, "name": "editor", "label": "编辑", "resource_ids": []int{999999},
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	var grants []model.RoleResource
	assert.Nil(t, env.db.Where("role_id = ?", role.ID).Find(&grants).Error)
	assert.Len(t, grants, 1)
	assert.Equal(t, resource.ID, grants[0].ResourceId)
}

// 禁用角色只是把入口关掉: 非超管不能直接把它重新启用
func TestRoleReenableRequiresOwnership(t *testing.T) {
	env := newTestEnv(t)
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)

	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论审核", "/comment/review", "PUT", false)
	assert.Nil(t, err)

	own := model.Role{Name: "operator-role", Label: "操作人角色"}
	assert.Nil(t, env.db.Create(&own).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: own.ID, ResourceId: r1.ID}}).Error)
	operator := createUser(t, env, "operator", "操作人", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: own.ID}).Error)

	privileged := model.Role{Name: "privileged", Label: "高权角色", IsDisable: true}
	assert.Nil(t, env.db.Create(&privileged).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: privileged.ID, ResourceId: r2.ID}}).Error)

	env.user = operator
	enable := func() Response[any] {
		return env.do(t, http.MethodPost, "/role", map[string]any{
			"id": privileged.ID, "name": privileged.Name, "label": privileged.Label,
			"is_disable": false, "resource_ids": []int{r2.ID},
		})
	}

	// 原样提交(资源没变)也不能启用: 启用的效果是把 r2 的权限发出去
	resp := enable()
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	var got model.Role
	assert.Nil(t, env.db.First(&got, privileged.ID).Error)
	assert.True(t, got.IsDisable, "没启用的角色仍然是禁用状态")

	// 调用者关联着一个同样拥有 r2 的禁用角色: 禁用角色不参与鉴权, 不算「拥有」
	disabledOwn := model.Role{Name: "disabled-own", Label: "禁用角色", IsDisable: true}
	assert.Nil(t, env.db.Create(&disabledOwn).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: disabledOwn.ID, ResourceId: r2.ID}}).Error)
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: disabledOwn.ID}).Error)
	resp = enable()
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)

	// 超管不受限
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	resp = enable()
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Nil(t, env.db.First(&got, privileged.ID).Error)
	assert.False(t, got.IsDisable)
}

// 禁用权限更高的角色会让持有者瞬间失去后台入口, 非超管此后也无法再启用:
// 和删除同一口径, 只能禁权限不超过自己的角色
func TestRoleDisableRequiresOwnership(t *testing.T) {
	env := newTestEnv(t)
	api := Role{}
	env.engine.POST("/role", api.SaveOrUpdate)

	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论审核", "/comment/review", "PUT", false)
	assert.Nil(t, err)

	own := model.Role{Name: "operator-role", Label: "操作人角色"}
	assert.Nil(t, env.db.Create(&own).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: own.ID, ResourceId: r1.ID}}).Error)
	operator := createUser(t, env, "operator", "操作人", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: own.ID}).Error)

	privileged := model.Role{Name: "privileged", Label: "高权角色"}
	assert.Nil(t, env.db.Create(&privileged).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: privileged.ID, ResourceId: r2.ID}}).Error)

	env.user = operator
	// 原样提交(资源没变)也不能禁用: 生效的是把 r2 的权限收走
	resp := env.do(t, http.MethodPost, "/role", map[string]any{
		"id": privileged.ID, "name": privileged.Name, "label": privileged.Label,
		"is_disable": true, "resource_ids": []int{r2.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	var got model.Role
	assert.Nil(t, env.db.First(&got, privileged.ID).Error)
	assert.False(t, got.IsDisable, "权限更高的角色不能被禁用")

	// 和自己权限相同的角色可以禁用
	same := model.Role{Name: "same-role", Label: "同级角色"}
	assert.Nil(t, env.db.Create(&same).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: same.ID, ResourceId: r1.ID}}).Error)
	resp = env.do(t, http.MethodPost, "/role", map[string]any{
		"id": same.ID, "name": same.Name, "label": same.Label,
		"is_disable": true, "resource_ids": []int{r1.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	var gotSame model.Role
	assert.Nil(t, env.db.First(&gotSame, same.ID).Error)
	assert.True(t, gotSame.IsDisable)
}

// 拿到「删除角色」一项权限不等于能删掉权限更高的角色
func TestRoleDeleteRequiresOwnership(t *testing.T) {
	env := newTestEnv(t)
	api := Role{}
	env.engine.DELETE("/role", api.Delete)

	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论审核", "/comment/review", "PUT", false)
	assert.Nil(t, err)

	own := model.Role{Name: "operator-role", Label: "操作人角色"}
	assert.Nil(t, env.db.Create(&own).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: own.ID, ResourceId: r1.ID}}).Error)
	operator := createUser(t, env, "operator", "操作人", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: own.ID}).Error)

	privileged := model.Role{Name: "privileged", Label: "高权角色"}
	assert.Nil(t, env.db.Create(&privileged).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: privileged.ID, ResourceId: r2.ID}}).Error)

	env.user = operator
	resp := env.do(t, http.MethodDelete, "/role", []int{privileged.ID})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	assert.Nil(t, env.db.First(&model.Role{}, privileged.ID).Error, "权限更高的角色不能被删掉")

	// 和自己权限相同的角色可以删
	peer := model.Role{Name: "peer", Label: "同级角色"}
	assert.Nil(t, env.db.Create(&peer).Error)
	assert.Nil(t, env.db.Create(&[]model.RoleResource{{RoleId: peer.ID, ResourceId: r1.ID}}).Error)
	resp = env.do(t, http.MethodDelete, "/role", []int{peer.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超管可以删
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	resp = env.do(t, http.MethodDelete, "/role", []int{privileged.ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
}
