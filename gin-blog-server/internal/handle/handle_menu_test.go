package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 菜单接口: 树形列表 + 删除校验
func TestMenuAPI(t *testing.T) {
	env := newTestEnv(t)
	api := Menu{}
	env.engine.GET("/menu/list", api.GetTreeList)
	env.engine.GET("/menu/option", api.GetOption)
	env.engine.POST("/menu", api.SaveOrUpdate)
	env.engine.DELETE("/menu/:id", api.Delete)

	// 一级菜单
	resp := env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "文章管理", "path": "/article", "component": "Layout", "order_num": 1,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var parent model.Menu
	assert.Nil(t, env.db.Where("name", "文章管理").First(&parent).Error)

	// 二级菜单
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "文章列表", "path": "list", "component": "/article/list/index.vue",
		"parent_id": parent.ID, "order_num": 1,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 名称 + 路由重复要给出明确提示; 编辑自己时保持原名不算重复
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "文章管理", "path": "/article",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"id": parent.ID, "name": "文章管理", "path": "/article",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超过列宽 (名称 20、其余 50) 要返回可读提示
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": strings.Repeat("菜", menuNameMax+1), "path": "/x",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "超长路由", "path": "/" + strings.Repeat("p", menuTextMax),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	// 外链地址 varchar(255): 以前漏在校验之外, MySQL 上会直接报数据库错误
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "超长外链", "path": "/ext", "is_external": true,
		"external_link": "https://example.com/" + strings.Repeat("x", menuLinkMax),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "外链地址")

	// 树形列表
	resp = env.do(t, http.MethodGet, "/menu/list", nil)
	var tree []MenuTreeVO
	decodeData(t, resp.Data, &tree)
	assert.Len(t, tree, 1)
	assert.Equal(t, "文章管理", tree[0].Name)
	assert.Len(t, tree[0].Children, 1)

	child := tree[0].Children[0]

	// 关键字命中子菜单: 父菜单要跟着返回, 否则建树时子项挂不上去, 搜索结果是空表
	resp = env.do(t, http.MethodGet, "/menu/list?keyword="+url.QueryEscape("文章列表"), nil)
	decodeData(t, resp.Data, &tree)
	assert.Len(t, tree, 1)
	assert.Equal(t, "文章管理", tree[0].Name)
	assert.Len(t, tree[0].Children, 1)
	assert.Equal(t, child.ID, tree[0].Children[0].ID)

	// 超长关键字会触发 SQLite 的 LIKE 模式上限(数据库异常): 和其他后台列表一样先拦下
	longKeyword := url.QueryEscape(strings.Repeat("长", filterKeywordMaxRunes+1))
	resp = env.do(t, http.MethodGet, "/menu/list?keyword="+longKeyword, nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 选项列表
	resp = env.do(t, http.MethodGet, "/menu/option", nil)
	var options []TreeOptionVO
	decodeData(t, resp.Data, &options)
	assert.Len(t, options, 1)
	assert.Len(t, options[0].Children, 1)

	// 一级菜单下有子菜单, 不允许删除
	resp = env.do(t, http.MethodDelete, "/menu/"+itoa(parent.ID), nil)
	assert.Equal(t, g.ErrMenuHasChildren.Code(), resp.Code)

	// 被角色使用的菜单, 不允许删除
	env.db.Create(&model.RoleMenu{RoleId: 1, MenuId: child.ID})
	resp = env.do(t, http.MethodDelete, "/menu/"+itoa(child.ID), nil)
	assert.Equal(t, g.ErrMenuUsedByRole.Code(), resp.Code)

	// 不存在的菜单
	resp = env.do(t, http.MethodDelete, "/menu/9999", nil)
	assert.Equal(t, g.ErrMenuNotExist.Code(), resp.Code)

	// 解除角色关联后可以删除
	env.db.Where("menu_id = ?", child.ID).Delete(&model.RoleMenu{})
	resp = env.do(t, http.MethodDelete, "/menu/"+itoa(child.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 当前用户菜单: 超管拿全部, 普通用户只拿角色关联的菜单
func TestMenuGetUserMenu(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/menu/user/list", (&Menu{}).GetUserMenu)

	// 准备两个菜单, 其中一个关联给角色
	menu1 := model.Menu{Name: "文章管理", Path: "/article", OrderNum: 1}
	menu2 := model.Menu{Name: "系统管理", Path: "/system", OrderNum: 2}
	assert.Nil(t, env.db.Create(&menu1).Error)
	assert.Nil(t, env.db.Create(&menu2).Error)

	role, err := model.AddRoleWithResources(env.db, "guest", "访客", nil)
	assert.Nil(t, err)
	assert.Nil(t, env.db.Create(&model.RoleMenu{RoleId: role.ID, MenuId: menu1.ID}).Error)

	// 未登录
	resp := env.do(t, http.MethodGet, "/menu/user/list", nil)
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)

	// 超管: 拿到全部菜单
	super := env.loginAs(1, "admin")
	super.IsSuper = true
	resp = env.do(t, http.MethodGet, "/menu/user/list", nil)
	var menus []MenuTreeVO
	decodeData(t, resp.Data, &menus)
	assert.Len(t, menus, 2)

	// 普通用户: 只拿到角色关联的菜单
	user := model.UserAuth{Username: "guest", Roles: []*model.Role{role}}
	assert.Nil(t, env.db.Create(&user).Error)

	normal := env.loginAs(user.ID, "guest")
	normal.IsSuper = false
	resp = env.do(t, http.MethodGet, "/menu/user/list", nil)
	decodeData(t, resp.Data, &menus)
	assert.Len(t, menus, 1)
	assert.Equal(t, "文章管理", menus[0].Name)
}

// 上级必须存在且不能形成环: 否则菜单保存后从树里消失, 界面上再也改不回来
func TestMenuRejectsInvalidParent(t *testing.T) {
	env := newTestEnv(t)
	api := Menu{}
	env.engine.POST("/menu", api.SaveOrUpdate)
	env.engine.GET("/menu/list", api.GetTreeList)

	root := model.Menu{Name: "文章管理", Path: "/article", Component: "Layout"}
	assert.Nil(t, model.SaveOrUpdateMenu(env.db, &root))
	child := model.Menu{Name: "文章列表", Path: "list", Component: "/article/list/index.vue", ParentId: root.ID}
	assert.Nil(t, model.SaveOrUpdateMenu(env.db, &child))
	other := model.Menu{Name: "系统管理", Path: "/system", Component: "Layout"}
	assert.Nil(t, model.SaveOrUpdateMenu(env.db, &other))

	// 上级不存在
	resp := env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "孤儿菜单", "path": "/orphan", "parent_id": 999999,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "上级不存在")
	assert.Zero(t, countRows(t, env, &model.Menu{})-3, "失败的保存不能留下菜单")

	// 上级是自己
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"id": child.ID, "name": child.Name, "path": child.Path, "parent_id": child.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "上级不能是")

	// 上级是自己的下级 (会形成环)
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"id": root.ID, "name": root.Name, "path": root.Path, "component": root.Component,
		"parent_id": child.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "上级不能是")

	// 上级自己还有上级: 三级节点在列表、侧边栏、角色分配里都渲染不出来
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"name": "三级菜单", "path": "deep", "parent_id": child.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "一级节点")
	assert.Zero(t, countRows(t, env, &model.Menu{})-3, "三级菜单不能写进库")

	// 被移动的菜单自己有子菜单: 挂到另一个根下会让子菜单变成三级, 界面上消失
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"id": root.ID, "name": root.Name, "path": root.Path, "component": root.Component,
		"parent_id": other.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "子项")
	assert.Zero(t, countRows(t, env, &model.Menu{})-3, "失败时不能改动菜单")

	// 树还是原来的两层, 没有节点消失
	var tree []MenuTreeVO
	decodeData(t, env.do(t, http.MethodGet, "/menu/list", nil).Data, &tree)
	rootNames := make([]string, 0, len(tree))
	for _, node := range tree {
		rootNames = append(rootNames, node.Name)
	}
	assert.ElementsMatch(t, []string{"文章管理", "系统管理"}, rootNames)
	for _, node := range tree {
		if node.Name == "文章管理" {
			assert.Len(t, node.Children, 1)
			assert.Equal(t, "文章列表", node.Children[0].Name)
		}
	}

	// 挂到另一个合法的根节点可以
	resp = env.do(t, http.MethodPost, "/menu", map[string]any{
		"id": child.ID, "name": child.Name, "path": child.Path, "component": child.Component,
		"parent_id": other.ID,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 历史数据里可能已经有挂在子菜单下的三级节点: 删除中间层也要拒绝,
// 否则子菜单的 parent_id 指向不存在的记录, 从列表里消失且再也删不掉
func TestMenuDeleteRejectsChildrenOfAnyLevel(t *testing.T) {
	env := newTestEnv(t)
	api := Menu{}
	env.engine.DELETE("/menu/:id", api.Delete)

	root := model.Menu{Name: "文章管理", Path: "/article", Component: "Layout"}
	assert.Nil(t, model.SaveOrUpdateMenu(env.db, &root))
	child := model.Menu{Name: "文章列表", Path: "list", Component: "list", ParentId: root.ID}
	assert.Nil(t, model.SaveOrUpdateMenu(env.db, &child))
	// 绕过保存接口写入一条历史三级节点
	grand := model.Menu{Name: "三级菜单", Path: "deep", ParentId: child.ID}
	assert.Nil(t, model.SaveOrUpdateMenu(env.db, &grand))

	resp := env.do(t, http.MethodDelete, "/menu/"+strconv.Itoa(child.ID), nil)
	assert.Equal(t, g.ErrMenuHasChildren.Code(), resp.Code)
	assert.Nil(t, env.db.First(&model.Menu{}, child.ID).Error, "子菜单还在时不能删掉中间层")

	// 删掉叶子后, 中间层可以正常删除
	resp = env.do(t, http.MethodDelete, "/menu/"+strconv.Itoa(grand.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodDelete, "/menu/"+strconv.Itoa(child.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
}
