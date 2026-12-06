package handle

import (
	"context"
	g "gin-blog/internal/global"
	"net/http"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 同一访客多次上报: 累计人数和地域只算一次, 当天访问次数每次都加
func TestReportCountsUniqueVisitorOnce(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/report", (&BlogInfo{}).Report)
	ua := map[string]string{"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0 Safari/537.36"}

	for i := 0; i < 3; i++ {
		assert.Equal(t, 0, env.doWithHeader(t, http.MethodPost, "/report", nil, ua).Code)
	}

	ctx := context.Background()
	views, _ := env.rdb.Get(ctx, g.VIEW_COUNT).Int()
	assert.Equal(t, 1, views)
	day, _ := env.rdb.Get(ctx, g.VIEW_COUNT_DAY+time.Now().Format(viewDayLayout)).Int()
	assert.Equal(t, 3, day)
	areaTotal := 0
	for _, v := range env.rdb.HGetAll(ctx, g.VISITOR_AREA).Val() {
		n, err := strconv.Atoi(v)
		assert.Nil(t, err)
		areaTotal += n
	}
	assert.Equal(t, 1, areaTotal)

	// 换一个访客 (不同 IP) 才算第二个人
	other := map[string]string{"User-Agent": ua["User-Agent"], "X-Real-IP": "203.0.113.9"}
	env.doWithHeader(t, http.MethodPost, "/report", nil, other)
	views, _ = env.rdb.Get(ctx, g.VIEW_COUNT).Int()
	assert.Equal(t, 2, views)
}

// 同一访客并发上报 (两个标签页同时打开) 不能被算成多个人
func TestReportConcurrentSameVisitor(t *testing.T) {
	env := newTestEnv(t)
	env.engine.POST("/report", (&BlogInfo{}).Report)

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			env.doWithHeader(t, http.MethodPost, "/report", nil, nil)
		}()
	}
	wg.Wait()

	views, _ := env.rdb.Get(context.Background(), g.VIEW_COUNT).Int()
	assert.Equal(t, 1, views)
}
