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

// 资源接口: 树形结构 + 删除前的各种校验
func TestResourceAPI(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Resource{}
	env.engine.GET("/resource/list", api.GetTreeList)
	env.engine.GET("/resource/option", api.GetOption)
	env.engine.POST("/resource", api.SaveOrUpdate)
	env.engine.PUT("/resource/anonymous", api.UpdateAnonymous)
	env.engine.DELETE("/resource/:id", api.Delete)

	// 新增模块(一级资源)与其下的接口
	resp := env.do(t, http.MethodPost, "/resource", map[string]any{"name": "文章模块"})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var module model.Resource
	assert.Nil(t, env.db.Where("name", "文章模块").First(&module).Error)

	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"name": "文章列表", "url": "/article/list", "request_method": "GET", "parent_id": module.ID,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超过列宽 (名称 50、地址 255、方法 10) 要返回可读提示
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"name": strings.Repeat("资", resourceNameMax+1),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"name": "超长地址", "url": "/" + strings.Repeat("u", resourceURLMax),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"name": "超长方法", "url": "/x", "request_method": strings.Repeat("G", resourceMethodMax+1),
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 树形列表: 模块下带一个子资源
	resp = env.do(t, http.MethodGet, "/resource/list", nil)
	var tree []ResourceTreeVO
	decodeData(t, resp.Data, &tree)
	assert.Len(t, tree, 1)
	assert.Equal(t, "文章模块", tree[0].Name)
	assert.Len(t, tree[0].Children, 1)
	assert.Equal(t, "/article/list", tree[0].Children[0].Url)

	// 关键字命中子接口: 父模块要跟着返回, 否则建树时整棵被丢掉
	resp = env.do(t, http.MethodGet, "/resource/list?keyword="+url.QueryEscape("文章列表"), nil)
	decodeData(t, resp.Data, &tree)
	assert.Len(t, tree, 1)
	assert.Equal(t, "文章模块", tree[0].Name)
	assert.Len(t, tree[0].Children, 1)
	assert.Equal(t, "/article/list", tree[0].Children[0].Url)

	// 超长关键字会触发 SQLite 的 LIKE 模式上限(数据库异常): 和其他后台列表一样先拦下
	longKeyword := url.QueryEscape(strings.Repeat("长", filterKeywordMaxRunes+1))
	resp = env.do(t, http.MethodGet, "/resource/list?keyword="+longKeyword, nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 选项列表结构一致
	resp = env.do(t, http.MethodGet, "/resource/option", nil)
	var options []TreeOptionVO
	decodeData(t, resp.Data, &options)
	assert.Len(t, options, 1)
	assert.Len(t, options[0].Children, 1)

	child := tree[0].Children[0]

	// 修改匿名访问 (匿名开关会关掉接口鉴权, 只有超管能改)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	resp = env.do(t, http.MethodPut, "/resource/anonymous", map[string]any{
		"id": child.ID, "is_anonymous": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	got, _ := model.GetResourceById(env.db, child.ID)
	assert.True(t, got.Anonymous)

	// 模块下有子资源, 不允许删除
	resp = env.do(t, http.MethodDelete, "/resource/"+itoa(module.ID), nil)
	assert.Equal(t, g.ErrResourceHasChildren.Code(), resp.Code)

	// 被角色使用的资源, 不允许删除
	model.AddRoleWithResources(env.db, "role", "角色", []int{child.ID})
	resp = env.do(t, http.MethodDelete, "/resource/"+itoa(child.ID), nil)
	assert.Equal(t, g.ErrResourceUsedByRole.Code(), resp.Code)

	// 不存在的资源
	resp = env.do(t, http.MethodDelete, "/resource/9999", nil)
	assert.Equal(t, g.ErrResourceNotExist.Code(), resp.Code)

	// id 不是数字
	resp = env.do(t, http.MethodDelete, "/resource/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 解除角色关联后可以删除, 模块随之变成空模块也能删除
	env.db.Where("resource_id = ?", child.ID).Delete(&model.RoleResource{})
	resp = env.do(t, http.MethodDelete, "/resource/"+itoa(child.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodDelete, "/resource/"+itoa(module.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 匿名开关会同时关掉接口的登录要求和权限校验, 只允许超管改
func TestResourceAnonymousRequiresSuper(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/resource/anonymous", (&Resource{}).UpdateAnonymous)

	resource, err := model.AddResource(env.db, "删除文章", "/article", "DELETE", false)
	assert.Nil(t, err)

	env.user = createUser(t, env, "operator", "操作人", "123456")
	resp := env.do(t, http.MethodPut, "/resource/anonymous", map[string]any{
		"id": resource.ID, "is_anonymous": true,
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	var got model.Resource
	assert.Nil(t, env.db.First(&got, resource.ID).Error)
	assert.False(t, got.Anonymous)

	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	resp = env.do(t, http.MethodPut, "/resource/anonymous", map[string]any{
		"id": resource.ID, "is_anonymous": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Nil(t, env.db.First(&got, resource.ID).Error)
	assert.True(t, got.Anonymous)
}

// 资源的上级同样要校验: 不存在的上级或环会让节点从权限树里消失
func TestResourceRejectsInvalidParent(t *testing.T) {
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	api := Resource{}
	env.engine.POST("/resource", api.SaveOrUpdate)
	env.engine.GET("/resource/list", api.GetTreeList)

	root, err := model.AddResource(env.db, "文章模块", "", "", false)
	assert.Nil(t, err)
	child, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	assert.Nil(t, env.db.Model(child).Update("parent_id", root.ID).Error)
	other, err := model.AddResource(env.db, "系统模块", "", "", false)
	assert.Nil(t, err)

	resp := env.do(t, http.MethodPost, "/resource", map[string]any{
		"name": "孤儿资源", "url": "/orphan", "request_method": "GET", "parent_id": 999999,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "上级不存在")
	assert.Zero(t, countRows(t, env, &model.Resource{})-3)

	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": child.ID, "name": child.Name, "url": child.Url, "request_method": child.Method,
		"parent_id": child.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "上级不能是")

	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": root.ID, "name": root.Name, "parent_id": child.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "上级不能是")

	// 上级自己还有上级: 三级资源在权限树里渲染不出来
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"name": "三级资源", "url": "/deep", "request_method": "GET", "parent_id": child.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "一级节点")
	assert.Zero(t, countRows(t, env, &model.Resource{})-3, "三级资源不能写进库")

	// 树里两个根节点都还在
	var tree []TreeOptionVO
	decodeData(t, env.do(t, http.MethodGet, "/resource/list", nil).Data, &tree)
	assert.Len(t, tree, 2)

	// 根资源下有子资源: 挂到另一个根下会让子资源变成三级, 权限树里消失
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": root.ID, "name": root.Name, "url": root.Url, "request_method": root.Method,
		"parent_id": other.ID,
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "子项")

	// 换成另一个合法上级可以
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": child.ID, "name": child.Name, "url": child.Url, "request_method": child.Method,
		"parent_id": other.ID,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 历史数据里可能已经有挂在子资源下的三级节点: 删除中间层也要拒绝,
// 否则子资源的 parent_id 指向不存在的记录, 从权限树里消失且再也删不掉
func TestResourceDeleteRejectsChildrenOfAnyLevel(t *testing.T) {
	env := newTestEnv(t)
	api := Resource{}
	env.engine.DELETE("/resource/:id", api.Delete)

	root, err := model.AddResource(env.db, "文章模块", "", "", false)
	assert.Nil(t, err)
	child, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	assert.Nil(t, env.db.Model(child).Update("parent_id", root.ID).Error)
	// 绕过保存接口写入一条历史三级资源
	grand, err := model.AddResource(env.db, "三级资源", "/deep", "GET", false)
	assert.Nil(t, err)
	assert.Nil(t, env.db.Model(grand).Update("parent_id", child.ID).Error)

	resp := env.do(t, http.MethodDelete, "/resource/"+strconv.Itoa(child.ID), nil)
	assert.Equal(t, g.ErrResourceHasChildren.Code(), resp.Code)
	assert.Nil(t, env.db.First(&model.Resource{}, child.ID).Error, "子资源还在时不能删掉中间层")

	// 删掉叶子后, 中间层可以正常删除
	resp = env.do(t, http.MethodDelete, "/resource/"+strconv.Itoa(grand.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodDelete, "/resource/"+strconv.Itoa(child.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
}

/*
非超管不能把已有资源改指到别的接口

权限校验按 (url, method) 实时匹配, 把角色里已有的 GET /tag/list 改成
PUT /user 就等于给自己加了一项权限, 绕过了「只能授出自己拥有的权限」。
*/
func TestResourceRepointRequiresSuper(t *testing.T) {
	env := newTestEnv(t)
	api := Resource{}
	env.engine.POST("/resource", api.SaveOrUpdate)

	resource, err := model.AddResource(env.db, "标签列表", "/tag/list", "GET", false)
	assert.Nil(t, err)

	env.user = createUser(t, env, "operator", "操作人", "123456")

	// 改名字但接口不变: 允许
	resp := env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": resource.ID, "name": "标签", "url": "/tag/list", "request_method": "GET",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 改指向: 拒绝, 原值不变
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": resource.ID, "name": "标签", "url": "/user", "request_method": "PUT",
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	got, err := model.GetResourceById(env.db, resource.ID)
	assert.Nil(t, err)
	assert.Equal(t, "/tag/list", got.Url)
	assert.Equal(t, "GET", got.Method)

	// 超管可以改
	env.user = &model.UserAuth{Model: model.Model{ID: 1}, Username: "super", IsSuper: true}
	resp = env.do(t, http.MethodPost, "/resource", map[string]any{
		"id": resource.ID, "name": "标签", "url": "/user", "request_method": "PUT",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}
