package middleware

import (
	"bytes"
	"encoding/json"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/handle"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"io"
	"log/slog"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// TODO: 优化 API 路径格式
// key 必须是 handle 包里处理函数的接收者类型名 (getOptResource 取的就是它);
// 少一个的话那类操作落库时模块名是空字符串, 日志列表只剩「删除」「新增或修改」
var optMap = map[string]string{
	"Article":      "文章",
	"BlogInfo":     "博客信息",
	"Category":     "分类",
	"Comment":      "评论",
	"ErrorLog":     "前端错误",
	"Link":         "友链",
	"LoginLog":     "登录日志",
	"Menu":         "菜单",
	"Message":      "留言",
	"OperationLog": "操作日志",
	"Resource":     "资源权限",
	"Role":         "角色",
	"Tag":          "标签",
	"Talk":         "说说",
	"Upload":       "文件",
	"User":         "用户",
	"Page":         "页面",

	"POST":   "新增或修改",
	"PUT":    "修改",
	"DELETE": "删除",
}

func GetOptString(key string) string {
	return optMap[key]
}

// 在 gin 中获取 Response Body 内容: 对 gin 的 ResponseWriter 进行包装, 每次往请求方响应数据时, 将响应数据返回出去
type CustomResponseWriter struct {
	gin.ResponseWriter
	body *bytes.Buffer // 响应体缓存
}

func (w CustomResponseWriter) Write(b []byte) (int, error) {
	w.body.Write(b) // 将响应数据存到缓存中
	return w.ResponseWriter.Write(b)
}

func (w CustomResponseWriter) WriteString(s string) (int, error) {
	w.body.WriteString(s) // 将响应数据存到缓存中
	return w.ResponseWriter.WriteString(s)
}

// 记录操作日志中间件
func OperationLog() gin.HandlerFunc {
	return func(c *gin.Context) {
		// TODO: 记录文件上传
		// 不记录 GET 请求操作记录 (太多了)。
		// 文件上传以前也因为「请求体太长」被排除, 现在 multipart 请求体只记大小、
		// 不再读进内存, 上传可以正常记录了 —— 谁传了什么文件, 审计需要这一条。
		if c.Request.Method != "GET" {
			blw := &CustomResponseWriter{
				body:           bytes.NewBufferString(""),
				ResponseWriter: c.Writer,
			}
			c.Writer = blw

			// 未登录时(JWTAuth 对资源表中不存在的接口会跳过鉴权)拿不到用户,
			// 此处不能直接取字段, 否则会 nil 解引用
			auth, _ := handle.CurrentUserAuth(c)
			var userId int
			var nickname string
			if auth != nil {
				userId = auth.UserInfoId
				if auth.UserInfo != nil {
					nickname = auth.UserInfo.Nickname
				}
			}

			body, _ := io.ReadAll(c.Request.Body)
			c.Request.Body = io.NopCloser(bytes.NewBuffer(body))

			ipAddress := utils.IP.GetIpAddress(c)
			ipSource := utils.IP.GetIpSource(ipAddress)

			moduleName := getOptResource(c.HandlerName())
			operationLog := model.OperationLog{
				OptModule:     moduleName, // TODO: 优化
				OptType:       GetOptString(c.Request.Method),
				OptUrl:        c.Request.RequestURI,
				OptMethod:     c.HandlerName(),
				OptDesc:       GetOptString(c.Request.Method) + moduleName, // TODO: 优化
				RequestParam:  logRequestBody(c, body),
				RequestMethod: c.Request.Method,
				UserId:        userId,
				Nickname:      nickname,
				IpAddress:     ipAddress,
				IpSource:      ipSource,
			}
			c.Next()
			operationLog.ResponseData = capLogField(maskSensitive(blw.body.String())) // 从缓存中获取响应体内容

			db := c.MustGet(g.CTX_DB).(*gorm.DB)
			if err := db.Create(&operationLog).Error; err != nil {
				// 此时 handler 已经把响应写回去了, 再 ReturnError 会在 body 后面追加一段 JSON
				slog.Error("操作日志记录失败", "err", err)
			}
		} else {
			c.Next()
		}
	}
}

// 请求体 / 响应体落库的上限, 审计看个大概就够了
const operationLogFieldMax = 8 << 10

/*
请求体落库前的处理

  - multipart (导入 Markdown / WordPress 导出, 最大 20MB) 只记大小:
    原来整个文件原样写进 request_param, 后台日志列表一页就要查回几十 MB
  - 其余先抹敏感字段再截断: 顺序不能反, 截断后的 JSON 解析不了, 只能整段打码
*/
func logRequestBody(c *gin.Context, body []byte) string {
	if strings.HasPrefix(c.ContentType(), "multipart/") {
		return fmt.Sprintf("[multipart 请求体未记录, %d 字节]", len(body))
	}
	return capLogField(maskSensitive(string(body)))
}

// 超过上限的截断到合法的 UTF-8 边界, 并注明原长度
func capLogField(s string) string {
	if len(s) <= operationLogFieldMax {
		return s
	}
	cut := operationLogFieldMax
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + fmt.Sprintf("…[已截断, 共 %d 字节]", len(s))
}

// "gin-blog/api/v1.(*Resource).Delete-fm" => "Resource"
func getOptResource(handlerName string) string {
	s := strings.Split(handlerName, ".")[1]
	return s[2 : len(s)-1]
}

const sensitiveMask = "******"

// 不能原文落库的字段名, 按小写子串匹配:
// 改密码接口 (PUT /user/current/password) 就挂在这个中间件下面,
// 旧密码与新密码原来会明文写进 operation_log.request_param(longtext) 永久留存。
var sensitiveKeys = []string{"password", "token", "secret", "access_key", "accesskey", "captcha"}

func isSensitiveKey(key string) bool {
	k := strings.ToLower(key)
	for _, s := range sensitiveKeys {
		if strings.Contains(k, s) {
			return true
		}
	}
	return false
}

/*
按字段名给 JSON 文本脱敏。三种情况:
  - 没有敏感字段: 原样返回, 不重新序列化 —— 免得字段顺序变了, 日志详情看着和请求对不上
  - 合法 JSON 且命中敏感字段: 只把那几个值换成掩码, 其余保留
  - 不是合法 JSON 却带敏感字样(如表单编码的请求体): 整体丢弃。
    宁可少记一条日志, 也不能把明文密码留在库里
*/
func maskSensitive(raw string) string {
	if raw == "" || !hasSensitiveWord(raw) {
		return raw
	}

	var v any
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		return sensitiveMask
	}
	masked, changed := maskValue(v)
	if !changed {
		return raw
	}
	b, err := json.Marshal(masked)
	if err != nil {
		return sensitiveMask
	}
	return string(b)
}

// 先做一次廉价筛查, 绝大多数请求体不含敏感字样, 不必解析 JSON
func hasSensitiveWord(raw string) bool {
	lower := strings.ToLower(raw)
	for _, s := range sensitiveKeys {
		if strings.Contains(lower, s) {
			return true
		}
	}
	return false
}

func maskValue(v any) (any, bool) {
	switch t := v.(type) {
	case map[string]any:
		changed := false
		for k, val := range t {
			if isSensitiveKey(k) {
				t[k] = sensitiveMask
				changed = true
				continue
			}
			if nv, c := maskValue(val); c {
				t[k] = nv
				changed = true
			}
		}
		return t, changed
	case []any:
		changed := false
		for i, val := range t {
			if nv, c := maskValue(val); c {
				t[i] = nv
				changed = true
			}
		}
		return t, changed
	}
	return v, false
}
