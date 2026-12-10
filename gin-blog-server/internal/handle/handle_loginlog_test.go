package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 登录日志列表: 按关键字过滤(用户名/昵称/IP), 支持批量删除
func TestLoginLogList(t *testing.T) {
	env := newTestEnv(t)
	api := LoginLog{}
	env.engine.GET("/login/log/list", api.GetList)
	env.engine.DELETE("/login/log", api.Delete)

	// 登录时间显式指定到不同日期, 用来验证时间范围过滤
	day := func(d int) time.Time {
		return time.Date(2026, 3, d, 15, 0, 0, 0, time.Local)
	}
	logs := []model.LoginLog{
		{Model: model.Model{CreatedAt: day(5)}, Username: "admin", Nickname: "管理员", IpAddress: "10.0.0.1", IpSource: "内网IP", Status: model.LOGIN_SUCCESS},
		{Model: model.Model{CreatedAt: day(6)}, Username: "guest", Nickname: "游客", IpAddress: "10.0.0.2", IpSource: "内网IP", Status: model.LOGIN_FAIL, Message: "用户名或密码错误"},
		{Model: model.Model{CreatedAt: day(6)}, Username: "nobody", IpAddress: "1.2.3.4", IpSource: "美国", Status: model.LOGIN_FAIL, Message: "用户名或密码错误"},
	}
	for i := range logs {
		assert.Nil(t, env.db.Create(&logs[i]).Error)
	}

	var page PageResult[model.LoginLog]
	resp := env.do(t, http.MethodGet, "/login/log/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(3), page.Total)

	// 关键字命中用户名
	decodeData(t, env.do(t, http.MethodGet, "/login/log/list?keyword=admin", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "管理员", page.List[0].Nickname)

	// 关键字命中昵称
	decodeData(t, env.do(t, http.MethodGet, "/login/log/list?keyword=游客", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)

	// 关键字命中 IP
	decodeData(t, env.do(t, http.MethodGet, "/login/log/list?keyword=1.2.3.4", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "nobody", page.List[0].Username)

	// 时间范围: 起止都含当天, 只有 3-05 的 admin
	decodeData(t, env.do(t, http.MethodGet, "/login/log/list?date_from=2026-03-05&date_to=2026-03-05", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "admin", page.List[0].Username)

	// 关键字与时间范围是 AND 关系: guest 在 3-06, 和 3-05 的范围不能同时命中
	decodeData(t, env.do(t, http.MethodGet, "/login/log/list?keyword=guest&date_from=2026-03-05&date_to=2026-03-05", nil).Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 两种日期都写错 / 起止颠倒: 直接报参数错误, 不是静默返回全部
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/login/log/list?date_from=not-a-date", nil).Code)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/login/log/list?date_from=2026-03-06&date_to=2026-03-05", nil).Code)

	// 批量删除
	resp = env.do(t, http.MethodDelete, "/login/log", []int{logs[0].ID, logs[1].ID})
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, float64(2), resp.Data)

	decodeData(t, env.do(t, http.MethodGet, "/login/log/list", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)

	// 请求体不是 ID 数组
	resp = env.do(t, http.MethodDelete, "/login/log", map[string]any{"ids": 1})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}
