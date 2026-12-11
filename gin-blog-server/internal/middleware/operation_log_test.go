package middleware

import (
	"fmt"
	"gin-blog/internal/model"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func countLogs(e *mwEnv) int64 {
	var count int64
	e.db.Model(&model.OperationLog{}).Count(&count)
	return count
}

// GET 请求不记录 (量太大)
func TestOperationLogSkipGet(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodGet, "/article/list", OperationLog())

	w := e.get("/api/article/list")

	assert.Equal(t, http.StatusOK, w.Code)
	assert.True(t, e.handlerRan)
	assert.Equal(t, int64(0), countLogs(e))
}

// 文件上传也要记一条 (请求体只记大小): 以前因为请求体太长整条跳过,
// 审计看不到谁传了什么图
func TestOperationLogRecordsUpload(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/upload", OperationLog())

	body := "binary..."
	w := e.request(http.MethodPost, "/api/upload", body,
		map[string]string{"Content-Type": "multipart/form-data; boundary=x"})

	assert.Equal(t, http.StatusOK, w.Code)
	assert.True(t, e.handlerRan)
	assert.Equal(t, int64(1), countLogs(e))

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.Equal(t, http.MethodPost, log.RequestMethod)
	assert.Equal(t, fmt.Sprintf("[multipart 请求体未记录, %d 字节]", len(body)), log.RequestParam)
	assert.Contains(t, log.ResponseData, `"code":0`)
}

// Content-Type 的媒体类型大小写不敏感: Multipart/Form-Data 也要走「只记大小」
func TestOperationLogMultipartCaseInsensitive(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/upload", OperationLog())

	body := "binary..."
	w := e.request(http.MethodPost, "/api/upload", body,
		map[string]string{"Content-Type": "Multipart/Form-Data; boundary=x"})

	assert.Equal(t, http.StatusOK, w.Code)
	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.Equal(t, fmt.Sprintf("[multipart 请求体未记录, %d 字节]", len(body)), log.RequestParam)
}

// 分块请求没有 Content-Length, 超过上限时不能把截断的请求体交给 handler,
// 也不能吞掉 MaxBytesError 变成「参数格式错误」
func TestOperationLogOversizedChunkedBody(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/article", MaxBodySize(16), OperationLog())

	req := httptest.NewRequest(http.MethodPost, "/api/article", strings.NewReader(strings.Repeat("a", 64)))
	req.ContentLength = -1 // 分块传输, 没有长度提前量
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	e.engine.ServeHTTP(w, req)

	assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
	assert.False(t, e.handlerRan)
	assert.Equal(t, int64(0), countLogs(e))
}

// 写操作: 请求体和响应体都要落库, 并记录操作人
func TestOperationLogRecordWrite(t *testing.T) {
	e := newMwEnv(t)
	user := e.seedUser("test", false)
	e.loginId = user.ID
	e.handle(http.MethodPost, "/article", OperationLog())

	w := e.request(http.MethodPost, "/api/article", `{"title":"hello"}`, nil)

	assert.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(1), countLogs(e))

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.Equal(t, "/api/article", log.OptUrl)
	assert.Equal(t, http.MethodPost, log.RequestMethod)
	assert.Equal(t, `{"title":"hello"}`, log.RequestParam)
	assert.Contains(t, log.ResponseData, `"code":0`)
	assert.Equal(t, user.ID, log.UserId)
	assert.Equal(t, "test-nickname", log.Nickname)
	// handler 依然拿得到完整请求体 (中间件读完要还原)
	assert.Contains(t, w.Body.String(), `"code":0`)
}

// 操作日志的 user_id 必须是 user_auth.id: 导入 / 恢复数据后 user_info 和
// user_auth 的 id 会错位, 记成 user_info_id 会指向另一个账号, 审计追不到人
func TestOperationLogRecordsUserAuthId(t *testing.T) {
	e := newMwEnv(t)
	// 先建一条 user_info, 让新账号的 UserInfoId 与 UserAuth.ID 不相等
	extra := model.UserInfo{Nickname: "其他用户", Email: "other@test.com"}
	assert.Nil(t, e.db.Create(&extra).Error)
	user := e.seedUser("test", false)
	assert.NotEqual(t, user.ID, user.UserInfoId, "用例需要两个 id 错位才能区分")

	e.loginId = user.ID
	e.handle(http.MethodPost, "/article", OperationLog())
	e.request(http.MethodPost, "/api/article", `{"title":"hello"}`, nil)

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.Equal(t, user.ID, log.UserId)
}

// 未登录时也要能记录, 不能因为拿不到用户就 nil 解引用
func TestOperationLogWithoutLogin(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodDelete, "/article", OperationLog())

	w := e.request(http.MethodDelete, "/api/article", `[1]`, nil)

	assert.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, int64(1), countLogs(e))

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.Equal(t, 0, log.UserId)
	assert.Empty(t, log.Nickname)
}

// handler 里读到的请求体没有被中间件消费掉
func TestOperationLogRequestBodyReusable(t *testing.T) {
	e := newMwEnv(t)
	var got string
	api := e.engine.Group("/api")
	api.Use(OperationLog())
	api.POST("/article", func(c *gin.Context) {
		var body map[string]string
		_ = c.ShouldBindJSON(&body)
		got = body["title"]
		c.JSON(http.StatusOK, gin.H{"code": 0})
	})

	e.request(http.MethodPost, "/api/article", `{"title":"hello"}`, nil)

	assert.Equal(t, "hello", got)
}

// 改密码接口就挂在这个中间件下, 明文密码不能落库
func TestOperationLogMasksPassword(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPut, "/user/current/password", OperationLog())

	body := `{"old_password":"111111","new_password":"222222"}`
	w := e.request(http.MethodPut, "/api/user/current/password", body, nil)

	assert.Equal(t, http.StatusOK, w.Code)

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.NotContains(t, log.RequestParam, "111111")
	assert.NotContains(t, log.RequestParam, "222222")
	assert.Contains(t, log.RequestParam, sensitiveMask)
	// handler 拿到的仍是原文
	assert.Contains(t, w.Body.String(), `"code":0`)
}

func TestMaskSensitive(t *testing.T) {
	// 不含敏感字段: 原样返回, 不重新序列化
	plain := `{"title":"hello","desc":"world"}`
	assert.Equal(t, plain, maskSensitive(plain))
	assert.Equal(t, "", maskSensitive(""))

	// 嵌套与数组里的敏感字段同样要脱敏, 非敏感字段保留
	got := maskSensitive(`{"user":{"name":"n","password":"p"},"list":[{"token":"t"}]}`)
	assert.NotContains(t, got, `"p"`)
	assert.NotContains(t, got, `"t"`)
	assert.Contains(t, got, `"name":"n"`)

	// 大小写与变体字段名都算敏感
	assert.NotContains(t, maskSensitive(`{"Password":"p","secretKey":"s"}`), `"p"`)

	// 不是合法 JSON 又带敏感字样(表单编码): 整体丢弃
	assert.Equal(t, sensitiveMask, maskSensitive("password=111111&name=x"))

	// 不是 JSON 也不含敏感字样: 保持原样
	assert.Equal(t, "[1,2", maskSensitive("[1,2"))
}

func TestGetOptString(t *testing.T) {
	assert.Equal(t, "新增或修改", GetOptString(http.MethodPost))
	assert.Equal(t, "修改", GetOptString(http.MethodPut))
	// PATCH /config 是保存网站设置的唯一入口, 以前 opt_type 落库为空
	assert.Equal(t, "修改", GetOptString(http.MethodPatch))
	assert.Equal(t, "删除", GetOptString(http.MethodDelete))
	assert.Equal(t, "文章", GetOptString("Article"))
	assert.Equal(t, "文件", GetOptString("Upload"))
	assert.Empty(t, GetOptString("Unknown"))
}

// manager.go 里 auth 组用到的处理函数接收者类型, 每一个都要有中文模块名。
// 以前友链 (协议是 Link 不是 FriendLink)、说说、登录日志、前端错误、相册都漏了,
// 这几类操作落库后模块列是空的。
//
// 类型清单从 registerAdminHandler 的路由注册里现场解析, 不再手写一份:
// 手写的清单会和 optMap 一起漏 (相册就是两处都漏才一直没红)
func TestOptMapCoversAdminHandlers(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "manager.go"))
	assert.NoError(t, err)

	start := strings.Index(string(src), "func registerAdminHandler")
	assert.GreaterOrEqual(t, start, 0, "manager.go 里找不到 registerAdminHandler")
	body := string(src[start:])
	if i := strings.Index(body, "\nfunc "); i >= 0 {
		body = body[:i]
	}

	// 后台路由都写成 xxxAPI.Method, 变量名首字母大写就是接收者类型名
	re := regexp.MustCompile(`\b([a-z]\w*)API\.`)
	seen := map[string]bool{}
	for _, m := range re.FindAllStringSubmatch(body, -1) {
		name := strings.ToUpper(m[1][:1]) + m[1][1:]
		if seen[name] {
			continue
		}
		seen[name] = true
		assert.NotEmpty(t, GetOptString(name), "缺少模块名: "+name)
	}
	// 正则或 manager.go 的写法变了导致一个都没解析到时, 不能让测试空跑通过
	assert.GreaterOrEqual(t, len(seen), 18, "没有从 registerAdminHandler 解析到处理函数类型")
}

func TestGetOptResource(t *testing.T) {
	assert.Equal(t, "Resource", getOptResource("gin-blog/api/v1.(*Resource).Delete-fm"))
	assert.Equal(t, "Article", getOptResource("gin-blog/internal/handle.(*Article).Save-fm"))
}

// 导入这类 multipart 请求只记大小, 不把整个文件写进日志; handler 仍然拿得到完整请求体
func TestOperationLogSkipsMultipartBody(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/article/import", OperationLog())

	body := "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.md\"\r\n\r\n" +
		strings.Repeat("正文", 50000) + "\r\n--x--\r\n"
	w := e.request(http.MethodPost, "/api/article/import", body,
		map[string]string{"Content-Type": "multipart/form-data; boundary=x"})
	assert.Equal(t, http.StatusOK, w.Code)
	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.Equal(t, fmt.Sprintf("[multipart 请求体未记录, %d 字节]", len(body)), log.RequestParam)
}

// 大请求体 (整篇文章) 截断到上限, 切在合法 UTF-8 边界上并注明原长度
func TestOperationLogCapsLargeBody(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPost, "/article", OperationLog())

	body := `{"title":"长文","content":"` + strings.Repeat("中文内容", 20000) + `"}`
	e.request(http.MethodPost, "/api/article", body, nil)

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.True(t, utf8.ValidString(log.RequestParam))
	assert.Less(t, len(log.RequestParam), operationLogFieldMax+100)
	assert.True(t, strings.HasPrefix(log.RequestParam, `{"title":"长文"`))
	assert.Contains(t, log.RequestParam, fmt.Sprintf("共 %d 字节", len(body)))
}

func TestCapLogField(t *testing.T) {
	assert.Equal(t, "short", capLogField("short"))
	exact := strings.Repeat("a", operationLogFieldMax)
	assert.Equal(t, exact, capLogField(exact))
	// 第 8192 字节落在一个汉字中间时往前退到字符边界
	s := "a" + strings.Repeat("汉", operationLogFieldMax)
	got := capLogField(s)
	assert.True(t, utf8.ValidString(got))
}

// 敏感字段先打码再截断: 超长的改密码请求也不能把明文截进日志
func TestOperationLogMasksBeforeCapping(t *testing.T) {
	e := newMwEnv(t)
	e.handle(http.MethodPut, "/user/password", OperationLog())

	body := `{"new_password":"S3cret!pw","note":"` + strings.Repeat("x", 20000) + `"}`
	e.request(http.MethodPut, "/api/user/password", body, nil)

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.NotContains(t, log.RequestParam, "S3cret!pw")
}

// 导出接口把整个 zip 写回响应: 日志只该留开头一段, 不能把几十 MB 在内存里再存一份
func TestOperationLogCapsLargeResponse(t *testing.T) {
	e := newMwEnv(t)
	api := e.engine.Group("/api")
	api.Use(OperationLog())
	api.POST("/article/export", func(c *gin.Context) {
		c.String(http.StatusOK, strings.Repeat("x", 1<<20))
	})

	w := e.request(http.MethodPost, "/api/article/export", "{}", nil)
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, 1<<20, w.Body.Len(), "客户端仍然拿到完整响应")

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.LessOrEqual(t, len(log.ResponseData), operationLogFieldMax+100)
	assert.True(t, strings.HasPrefix(log.ResponseData, "xxxx"), "留下的是响应开头")
	assert.Contains(t, log.ResponseData, "响应已截断")
	assert.Contains(t, log.ResponseData, fmt.Sprintf("共 %d 字节", 1<<20))
}

// 截断点不能切在汉字中间, 否则落库的是一段非法 UTF-8
func TestOperationLogCapsLargeResponseOnRuneBoundary(t *testing.T) {
	e := newMwEnv(t)
	api := e.engine.Group("/api")
	api.Use(OperationLog())
	api.POST("/article/export", func(c *gin.Context) {
		c.String(http.StatusOK, strings.Repeat("中文", 20000))
	})

	e.request(http.MethodPost, "/api/article/export", "{}", nil)

	var log model.OperationLog
	assert.Nil(t, e.db.First(&log).Error)
	assert.True(t, utf8.ValidString(log.ResponseData))
	assert.LessOrEqual(t, len(log.ResponseData), operationLogFieldMax+100)
}

// multipart 的请求体不读进内存, 也就不能把流消费掉: handler 要能完整读完
func TestOperationLogLeavesMultipartBodyForHandler(t *testing.T) {
	e := newMwEnv(t)
	var gotLen int
	api := e.engine.Group("/api")
	api.Use(OperationLog())
	api.POST("/article/import", func(c *gin.Context) {
		b, _ := io.ReadAll(c.Request.Body)
		gotLen = len(b)
		c.JSON(http.StatusOK, gin.H{"code": 0})
	})

	body := "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.md\"\r\n\r\n" +
		strings.Repeat("正文", 50000) + "\r\n--x--\r\n"
	e.request(http.MethodPost, "/api/article/import", body,
		map[string]string{"Content-Type": "multipart/form-data; boundary=x"})

	assert.Equal(t, len(body), gotLen, "handler 读到的请求体是完整的")
}
