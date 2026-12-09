package handle

import (
	"encoding/json"
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

// 构造一个只跑单个 handler 的测试上下文
func newTestContext() (*gin.Context, *httptest.ResponseRecorder) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	return c, w
}

// 解析响应体, 业务码和消息都在 body 里
func parseBody(t *testing.T, w *httptest.ResponseRecorder) Response[any] {
	var resp Response[any]
	assert.Nil(t, json.Unmarshal(w.Body.Bytes(), &resp))
	return resp
}

func TestReturnSuccess(t *testing.T) {
	c, w := newTestContext()
	ReturnSuccess(c, map[string]any{"name": "test"})

	// 只要请求到达后端, HTTP 状态码就是 200
	assert.Equal(t, http.StatusOK, w.Code)

	resp := parseBody(t, w)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.Equal(t, map[string]any{"name": "test"}, resp.Data)
	assert.False(t, c.IsAborted())
}

func TestReturnErrorWithError(t *testing.T) {
	c, w := newTestContext()
	ReturnError(c, g.ErrRequest, errors.New("参数解析失败"))

	assert.Equal(t, http.StatusOK, w.Code)

	resp := parseBody(t, w)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, g.ErrRequest.Msg(), resp.Message)
	// 原始 error 原文可能带 Go 校验 / strconv 术语, 不透给客户端；
	// 要给用户看的提示用 userErr, 见 TestReturnErrorWithUserError
	assert.Equal(t, g.ErrRequest.Msg(), resp.Data)
	// 出错时必须中断后续 handler
	assert.True(t, c.IsAborted())
}

// 写给用户看的提示放进 message, 前后台拦截器弹的就是它
func TestReturnErrorWithUserError(t *testing.T) {
	c, w := newTestContext()
	ReturnError(c, g.ErrRequest, fmt.Errorf("包一层也认: %w", userErr("评论太长了，请精简后再发")))

	resp := parseBody(t, w)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, "评论太长了，请精简后再发", resp.Message)
}

func TestReturnErrorWithString(t *testing.T) {
	c, w := newTestContext()
	ReturnError(c, g.ErrRequest, "字符串详情")

	resp := parseBody(t, w)
	assert.Equal(t, "字符串详情", resp.Data)
}

func TestReturnErrorWithoutData(t *testing.T) {
	c, w := newTestContext()
	ReturnError(c, g.ErrRequest, nil)

	resp := parseBody(t, w)
	// 没有额外数据时, 详情回落为错误码自带的消息
	assert.Equal(t, g.ErrRequest.Msg(), resp.Data)
}

func TestReturnHttpResponse(t *testing.T) {
	c, w := newTestContext()
	ReturnHttpResponse(c, http.StatusInternalServerError, g.FAIL, "系统错误", nil)

	assert.Equal(t, http.StatusInternalServerError, w.Code)
	resp := parseBody(t, w)
	assert.Equal(t, g.FAIL, resp.Code)
	assert.Equal(t, "系统错误", resp.Message)
}

func TestPageQueryBind(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/?page_num=2&page_size=20&keyword=vue", nil)

	var query PageQuery
	assert.Nil(t, c.ShouldBindQuery(&query))
	assert.Equal(t, 2, query.Page)
	assert.Equal(t, 20, query.Size)
	assert.Equal(t, "vue", query.Keyword)
}

// 系统错误的原文不能返回给客户端: 里面可能有内网地址、SQL、表名
func TestReturnErrorHidesInternalErrorDetail(t *testing.T) {
	internal := errors.New("dial tcp 10.0.0.5:465: connect: connection refused")
	for _, r := range []g.Result{g.ErrDbOp, g.ErrRedisOp, g.ErrSendEmail, g.FailResult, g.ErrUserNotExist, g.ErrUserExist, g.ErrFileUpload, g.ErrTokenCreate, g.ErrRequest} {
		c, w := newTestContext()
		ReturnError(c, r, internal)
		resp := parseBody(t, w)
		assert.Equal(t, r.Code(), resp.Code)
		assert.Equal(t, r.Msg(), resp.Data, r.Msg())
		assert.NotContains(t, w.Body.String(), "10.0.0.5", r.Msg())
	}

	// 写给用户看的错误照常返回
	for _, r := range []g.Result{g.ErrFileType, g.ErrWXRParse} {
		c, w := newTestContext()
		ReturnError(c, r, errors.New("文件格式不对"))
		assert.Equal(t, "文件格式不对", parseBody(t, w).Data, r.Msg())
	}

	// userErr 不论挂在哪个错误码上都返回
	c, w := newTestContext()
	ReturnError(c, g.FailResult, userErr("请稍后再试"))
	resp := parseBody(t, w)
	assert.Equal(t, "请稍后再试", resp.Message)
	assert.Equal(t, "请稍后再试", resp.Data)
}
