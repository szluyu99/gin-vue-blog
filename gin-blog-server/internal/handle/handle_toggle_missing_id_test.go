package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 列表里的开关（置顶 / 禁用用户 / 匿名访问）都是先乐观改前端状态再发请求。
// 记录已经被别的后台删掉时, 原来更新 0 行也返回成功, 开关停在错误的位置;
// 现在返回「xxx不存在」, 前端照常回滚并提示。
func TestToggleEndpointsRejectMissingRecord(t *testing.T) {
	env := newTestEnv(t)
	// 资源匿名开关只允许超管改, 这里要看的是「记录不存在」的报错, 用超管隔离权限判断
	env.loginAs(9, "blogger").IsSuper = true

	article := &Article{}
	resource := &Resource{}
	user := &User{}
	env.engine.PUT("/article/top", article.UpdateTop)
	env.engine.PUT("/resource/anonymous", resource.UpdateAnonymous)
	env.engine.PUT("/user/disable", user.UpdateDisable)

	cases := []struct {
		name string
		path string
		body map[string]any
		word string
	}{
		{"文章置顶", "/article/top", map[string]any{"is_top": true}, "文章"},
		{"资源匿名", "/resource/anonymous", map[string]any{"is_anonymous": true}, "资源"},
		{"用户禁用", "/user/disable", map[string]any{"is_disable": true}, "用户"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			for _, id := range []int{999999, -1} {
				body := map[string]any{"id": id}
				for k, v := range c.body {
					body[k] = v
				}
				resp := env.do(t, http.MethodPut, c.path, body)
				assert.Equal(t, g.ErrRequest.Code(), resp.Code, "id=%d", id)
				assert.True(t, strings.Contains(resp.Message, c.word+"不存在"), resp.Message)
			}
		})
	}

	assert.Zero(t, countRows(t, env, &model.Article{}))
	assert.Zero(t, countRows(t, env, &model.Resource{}))
	assert.Zero(t, countRows(t, env, &model.UserAuth{}))
}
