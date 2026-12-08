package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

/*
名称 / 标题 / 正文的纯空白校验

Gin 的 binding:"required" 只拦空字符串, "   " 能一路存进库; 带首尾空白的名称
还会和正常名称一起通过唯一索引, 在后台列表里两个条目看起来一模一样。
*/
func TestBlankRequiredFields(t *testing.T) {
	env := newTestEnv(t)
	env.loginAs(1, "admin")

	category, tag, article := &Category{}, &Tag{}, &Article{}
	link, page, menu := &Link{}, &Page{}, &Menu{}
	role, resource, talk := &Role{}, &Resource{}, &Talk{}
	front := &Front{}

	env.engine.POST("/category", category.SaveOrUpdate)
	env.engine.POST("/tag", tag.SaveOrUpdate)
	env.engine.POST("/article", article.SaveOrUpdate)
	env.engine.POST("/link", link.SaveOrUpdate)
	env.engine.POST("/page", page.SaveOrUpdate)
	env.engine.POST("/menu", menu.SaveOrUpdate)
	env.engine.POST("/role", role.SaveOrUpdate)
	env.engine.POST("/resource", resource.SaveOrUpdate)
	env.engine.POST("/talk", talk.SaveOrUpdate)
	env.engine.POST("/front/comment", front.SaveComment)
	env.engine.POST("/front/message", front.SaveMessage)

	articleBody := func(title, content string) map[string]any {
		return map[string]any{"title": title, "content": content, "type": 1, "status": 1}
	}

	cases := []struct {
		name string
		path string
		body any
		msg  string
	}{
		{"分类名", "/category", map[string]any{"name": "   "}, "分类名称不能为空"},
		{"标签名", "/tag", map[string]any{"name": "   "}, "标签名称不能为空"},
		{"文章标题", "/article", articleBody("   ", "正文"), "标题不能为空"},
		{"文章正文", "/article", articleBody("标题", " \n\t "), "正文不能为空"},
		{"友链名称", "/link", map[string]any{"name": "  ", "address": "https://example.com"}, "名称不能为空"},
		{"友链地址", "/link", map[string]any{"name": "友链", "address": "   "}, "地址不能为空"},
		{"页面名", "/page", map[string]any{"name": "  ", "label": "关于"}, "页面名不能为空"},
		{"菜单名称", "/menu", map[string]any{"name": "  ", "path": "/about"}, "菜单名称不能为空"},
		{"角色名称", "/role", map[string]any{"name": "  ", "label": "auditor"}, "角色名称不能为空"},
		{"资源名", "/resource", map[string]any{"name": "  "}, "资源名不能为空"},
		{"说说内容", "/talk", map[string]any{"content": "  \n "}, "说说内容不能为空"},
		{"评论内容", "/front/comment", map[string]any{"content": "   ", "type": 1, "topic_id": 1}, "评论内容不能为空"},
		{"留言内容", "/front/message", map[string]any{"content": "   "}, "留言内容不能为空"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := env.do(t, http.MethodPost, tc.path, tc.body)
			assert.Equal(t, g.ErrRequest.Code(), resp.Code)
			// message 给用户看, data 里的原文同样要是这句可读提示
			assert.Equal(t, tc.msg, resp.Message)
			assert.Equal(t, tc.msg, resp.Data)
		})
	}
}

// 首尾空白直接去掉再存: 后台看到的名字和用户输入的一致, 也不会绕过重名检查
func TestNameFieldsTrimmedBeforeSave(t *testing.T) {
	env := newTestEnv(t)
	api := &Category{}
	env.engine.POST("/category", api.SaveOrUpdate)

	resp := env.do(t, http.MethodPost, "/category", map[string]any{"name": "  前端  "})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var created model.Category
	decodeData(t, resp.Data, &created)
	assert.Equal(t, "前端", created.Name)

	// " 前端" 去空白后和已有分类重名, 要给出明确提示
	resp = env.do(t, http.MethodPost, "/category", map[string]any{"name": " 前端"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, "分类名称已存在", resp.Message)
}
