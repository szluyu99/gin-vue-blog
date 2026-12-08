package middleware

import (
	"encoding/json"
	g "gin-blog/internal/global"
	"gin-blog/internal/handle"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

type bodyResp struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    string `json:"data"`
}

func newBodyLimitEngine(limit int64) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(MaxBodySize(limit))
	r.POST("/echo", func(c *gin.Context) {
		var v map[string]any
		if err := c.ShouldBindJSON(&v); err != nil {
			handle.ReturnError(c, g.ErrRequest, err)
			return
		}
		handle.ReturnSuccess(c, v["key"])
	})
	return r
}

// 有 Content-Length 的超大请求在中间件就直接拒绝, 不会再读 body
func TestMaxBodySizeRejectsByContentLength(t *testing.T) {
	r := newBodyLimitEngine(10)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/echo", strings.NewReader(`{"key":"0123456789"}`))

	r.ServeHTTP(w, req)

	assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
	var resp bodyResp
	assert.Nil(t, json.Unmarshal(w.Body.Bytes(), &resp))
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, "请求内容过大", resp.Message)
}

// 分块传输没有 Content-Length, 读书超限时要把 "... body too large" 换成人话
func TestMaxBodySizeRejectsChunkedBody(t *testing.T) {
	r := newBodyLimitEngine(10)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/echo", strings.NewReader(`{"key":"0123456789"}`))
	req.ContentLength = -1

	r.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)
	var resp bodyResp
	assert.Nil(t, json.Unmarshal(w.Body.Bytes(), &resp))
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Equal(t, "请求内容过大", resp.Message)
	assert.Equal(t, "请求内容过大", resp.Data)
}

// 上限之内的请求照常解析
func TestMaxBodySizeAllowsNormalBody(t *testing.T) {
	r := newBodyLimitEngine(1024)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/echo", strings.NewReader(`{"key":"ok"}`))

	r.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), `"ok"`)
}
