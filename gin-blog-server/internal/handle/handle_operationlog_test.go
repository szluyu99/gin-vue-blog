package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 操作日志列表: 关键字匹配模块名/描述, 支持按操作日期过滤
func TestOperationLogList(t *testing.T) {
	env := newTestEnv(t)
	api := OperationLog{}
	env.engine.GET("/operation/log/list", api.GetList)

	day := func(d int) time.Time {
		return time.Date(2026, 4, d, 15, 0, 0, 0, time.Local)
	}
	logs := []model.OperationLog{
		{Model: model.Model{CreatedAt: day(1)}, OptModule: "文章", OptDesc: "新增文章", RequestMethod: "POST"},
		{Model: model.Model{CreatedAt: day(2)}, OptModule: "用户", OptDesc: "修改用户", RequestMethod: "PUT"},
		{Model: model.Model{CreatedAt: day(2)}, OptModule: "评论", OptDesc: "审核评论", RequestMethod: "PUT"},
	}
	for i := range logs {
		assert.Nil(t, env.db.Create(&logs[i]).Error)
	}

	var page PageResult[model.OperationLog]
	decodeData(t, env.do(t, http.MethodGet, "/operation/log/list", nil).Data, &page)
	assert.Equal(t, int64(3), page.Total)

	// 关键字命中模块名 / 描述
	decodeData(t, env.do(t, http.MethodGet, "/operation/log/list?keyword=用户", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	decodeData(t, env.do(t, http.MethodGet, "/operation/log/list?keyword=审核", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)

	// 时间范围: 起止都含当天
	decodeData(t, env.do(t, http.MethodGet, "/operation/log/list?date_from=2026-04-02&date_to=2026-04-02", nil).Data, &page)
	assert.Equal(t, int64(2), page.Total)

	// 关键字与时间是 AND 关系: 文章那条在 4-01, 不能因为关键字命中就绕过日期
	decodeData(t, env.do(t, http.MethodGet, "/operation/log/list?keyword=文章&date_from=2026-04-02&date_to=2026-04-02", nil).Data, &page)
	assert.Equal(t, int64(0), page.Total)

	// 日期格式错误 / 起止颠倒报参数错误
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/operation/log/list?date_to=2026-13-01", nil).Code)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodGet, "/operation/log/list?date_from=2026-04-03&date_to=2026-04-02", nil).Code)
}
