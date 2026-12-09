package handle

import (
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

/*
响应设计方案：不使用 HTTP 码来表示业务状态, 采用业务状态码的方式
- 只要能到达后端的请求, HTTP 状态码都为 200
- 业务状态码为 0 表示成功, 其他都表示失败
- 当后端发生 panic 并且被 gin 中间件捕获时, 才会返回 HTTP 500 状态码
*/

// 响应结构体
type Response[T any] struct {
	Code    int    `json:"code"`    // 业务状态码
	Message string `json:"message"` // 响应消息
	Data    T      `json:"data"`    // 响应数据
}

// HTTP 码 + 业务码 + 消息 + 数据
func ReturnHttpResponse(c *gin.Context, httpCode, code int, msg string, data any) {
	c.JSON(httpCode, Response[any]{
		Code:    code,
		Message: msg,
		Data:    data,
	})
}

// 业务码 + 数据
func ReturnResponse(c *gin.Context, r g.Result, data any) {
	ReturnHttpResponse(c, http.StatusOK, r.Code(), r.Msg(), data)
}

// 成功业务码 + 数据
func ReturnSuccess(c *gin.Context, data any) {
	ReturnResponse(c, g.OkResult, data)
}

// 这些错误码带的 error 是写给用户看的 (文件类型、导入文件解析), 可以原样返回。
// ErrRequest 不在此列: 里面大多是 binding / strconv 的原始报错
// (Key: 'X.Content' Error:Field validation...、strconv.Atoi: parsing "abc"),
// 用户看不懂；需要给用户看的参数提示都用 userErr 包过, 走上面的 message。
var exposeErrDetail = map[int]bool{
	g.ErrFileType.Code(): true,
	g.ErrWXRParse.Code(): true,
}

// 所有可预料的错误 = 业务错误 + 系统错误, 在业务层面处理, 返回 HTTP 200 状态码
// 对于不可预料的错误, 会触发 panic, 由 gin 中间件捕获, 并返回 HTTP 500 状态码
// err 是业务错误, data 是错误数据 (可以是 error 或 string)
func ReturnError(c *gin.Context, r g.Result, data any) {
	slog.Info("[Func-ReturnError] " + r.Msg())

	var val string = r.Msg()
	msg := r.Msg()

	// 写给用户看的提示放进 message: 前后台的请求拦截器只弹 message,
	// 以前「链接太多」「刚刚发过相同内容」这类提示都在 data 里, 用户只看到「请求参数格式错误」
	var ue *userError
	if err, ok := data.(error); ok && errors.As(err, &ue) {
		msg = ue.msg
	}

	if data != nil {
		switch v := data.(type) {
		case error:
			slog.Error(v.Error()) // 日志记全量, 排障要用
			// 请求体超过 MaxBodySize 时, 绑定的错误是 "http: request body too large":
			// 这句话写给用户看不懂, 换成和中间件提前拒绝时一样的文案
			var maxBytesErr *http.MaxBytesError
			if errors.As(v, &maxBytesErr) {
				msg, val = "请求内容过大", "请求内容过大"
			} else if ue != nil || exposeErrDetail[r.Code()] {
				// 只有写给用户看的错误才把原文返回给客户端, 其余一律只给错误码自带的文案。
				// 以前是黑名单, 只拦了 ErrDbOp: Redis / SMTP 的原文里有内网地址
				// (dial tcp 10.x.x.x:465), ErrUserNotExist / ErrUserExist 带的其实是数据库错误,
				// 都原样返回了。
				val = v.Error()
			}
		case string:
			val = v
			slog.Error(val) // 错误日志
		}
	}

	c.AbortWithStatusJSON(
		http.StatusOK,
		Response[any]{
			Code:    r.Code(),
			Message: msg,
			Data:    val,
		},
	)
}

// 分页获取数据
type PageQuery struct {
	Page int `form:"page_num"` // 当前页数（从1开始）
	// 每页条数; 限制成正数, 避免请求参数传进 model.PageSizeAll 变成全表查询
	// 上限与 model.Paginate 的 100 保持一致: 超过时直接报参数错误,
	// 不能静默截断却把请求值回显给客户端, 否则客户端按 200/页 翻页会重复/漏数据
	Size    int    `form:"page_size" binding:"omitempty,min=1,max=100"`
	Keyword string `form:"keyword"` // 搜索关键字
}

// Normalize 把缺省 / 越界的分页参数收成实际使用的值。
// 分页查询和响应回显都用归一化后的数字: 请求 page_size=0 时后端实际按 10 条
// 查询, 若回显 0, 客户端按响应里的 page_size 算页数就会错位
func (p *PageQuery) Normalize() {
	p.Page = model.NormalizePage(p.Page)
	p.Size = model.NormalizeSize(p.Size)
}

// 分页响应数据
type PageResult[T any] struct {
	Page  int   `json:"page_num"`  // 每页条数
	Size  int   `json:"page_size"` // 上次页数
	Total int64 `json:"total"`     // 总条数
	List  []T   `json:"page_data"` // 分页数据
}

// 获取 *gorm.DB
func GetDB(c *gin.Context) *gorm.DB {
	return c.MustGet(g.CTX_DB).(*gorm.DB)
}

// 获取 *redis.Client
func GetRDB(c *gin.Context) *redis.Client {
	return c.MustGet(g.CTX_RDB).(*redis.Client)
}

/*
获取当前登录用户, 未登录时直接响应错误并返回 false

调用方必须在返回 false 时立即 return。
JWTAuth 中间件对资源表中不存在的接口会跳过鉴权, 因此 handler 里
不能假设一定拿得到用户, 否则会 nil 解引用导致 panic。
*/
func MustCurrentUserAuth(c *gin.Context) (*model.UserAuth, bool) {
	auth, err := CurrentUserAuth(c)
	if err != nil || auth == nil {
		ReturnError(c, g.ErrTokenNotExist, err)
		return nil, false
	}
	return auth, true
}

/*
获取当前登录用户: 只认 JWTAuth 验过 token 后放进 gin.Context 的用户。

以前取不到时会退回 session 里的 user id。session 是签名的客户端 cookie,
服务端撤销不了: 改密码 / 退出登录 / 强制下线只会把 token_version +1,
拿着旧 session cookie、不带 token 的请求照样被当成这个用户 (最长 10 分钟),
token 撤销对前台接口就不是即时的。所有调用方前面都有 JWTAuth,
token 有效时用户已经在 Context 里, 没有 token 就该是匿名。
*/
func CurrentUserAuth(c *gin.Context) (*model.UserAuth, error) {
	if cache, exist := c.Get(g.CTX_USER_AUTH); exist && cache != nil {
		if user, ok := cache.(*model.UserAuth); ok && user != nil {
			return user, nil
		}
	}
	return nil, errors.New("未登录")
}

/*
访客指纹: IP + 浏览器 + 操作系统 的哈希, 用于同一访客的去重统计
*/
func visitorFingerprint(c *gin.Context) string {
	// 非浏览器(如 curl)或没有 User-Agent 时, 解析结果为 nil, 不能直接取字段
	var browser, os string
	if ua := utils.IP.GetUserAgent(c); ua != nil {
		browser = ua.Name + " " + ua.Version.String()
		os = ua.OS + " " + ua.OSVersion.String()
	}

	return utils.MD5(clientIP(c) + browser + os)
}

/*
客户端 IP, 已剥掉端口

RemoteAddr 形如 "1.2.3.4:54321", 端口每次请求都变, 不剥掉的话按 IP 做的
去重和限流都会失效(同一个来源被当成无数个新来源)。
*/
func clientIP(c *gin.Context) string {
	ipAddress := utils.IP.GetIpAddress(c)
	if host, _, err := net.SplitHostPort(ipAddress); err == nil {
		return host
	}
	return ipAddress
}

// userError 是可以直接展示给用户的错误提示, ReturnError 会把它放进 message
type userError struct{ msg string }

func (e *userError) Error() string { return e.msg }

// userErr 构造一条给用户看的提示
func userErr(msg string) error { return &userError{msg: msg} }

// 批量操作的 id 上限。GORM 会把切片展开成同样多的 SQL 占位符, 不会自动分块,
// 超过 SQLite (32766) / MySQL (65535) 的参数上限时整条语句直接报错,
// 请求整体失败。500 也够后台一页全选 (每页最多 20 条)。
const maxBatchIds = 500

// 管理端列表筛选的字数上限, 和前台搜索一致。
// SQLite 的 LIKE 模式有 50000 字符上限, 超长关键字直接报
// 「LIKE or GLOB pattern too complex」, 用户看到的是数据库异常;
// 后台也不再让脚本把超长字符串塞进 LIKE
const filterKeywordMaxRunes = 100

// checkFilterKeyword 筛选内容超长时写回参数错误并返回 false
func checkFilterKeyword(c *gin.Context, values ...string) bool {
	for _, value := range values {
		if utf8.RuneCountInString(value) > filterKeywordMaxRunes {
			ReturnError(c, g.ErrRequest, userErr(fmt.Sprintf("搜索内容不能超过 %d 个字", filterKeywordMaxRunes)))
			return false
		}
	}
	return true
}

// tooManyBatchIds 批量 id 超过上限时写回参数错误并返回 true
func tooManyBatchIds(c *gin.Context, counts ...int) bool {
	for _, n := range counts {
		if n > maxBatchIds {
			ReturnError(c, g.ErrRequest, userErr(fmt.Sprintf("一次最多操作 %d 条", maxBatchIds)))
			return true
		}
	}
	return false
}

// returnNotFound 记录已经不在了时返回参数错误, 提示「xxx不存在或已被删除」;
// 以前 ErrRecordNotFound 一路落到 ErrDbOp, 用户只看到「数据库操作异常」
func returnNotFound(c *gin.Context, err error, subject string) bool {
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return false
	}
	ReturnError(c, g.ErrRequest, userErr(subject+"不存在或已被删除"))
	return true
}

// returnSaveError 保存 / 编辑接口的统一错误出口
func returnSaveError(c *gin.Context, err error, subject string) {
	if !returnNotFound(c, err, subject) {
		ReturnError(c, g.ErrDbOp, err)
	}
}

// returnDetailError 详情接口的统一错误出口: 记录不在了按「资源不存在」返回
func returnDetailError(c *gin.Context, err error) {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		ReturnError(c, g.ErrResourceNotExist, nil)
		return
	}
	ReturnError(c, g.ErrDbOp, err)
}

/*
名称 / 标题类字段的空白校验

Gin 的 binding:"required" 只拦空字符串, "   " 能顺利通过; 而带首尾空白的名字
在列表里和正常条目看起来一模一样, 还能和正常条目一起通过唯一索引。
这里统一去掉首尾空白再判空, 并把去空白后的值写回请求, 存进库的就是看到的。
*/
func requireTrimmed(label string, value *string) error {
	*value = strings.TrimSpace(*value)
	if *value == "" {
		return userErr(label + "不能为空")
	}
	return nil
}

// requireNotBlank 正文类字段只校验非空白, 不改写内容: 首尾的换行可能是正文的一部分
func requireNotBlank(label, value string) error {
	if strings.TrimSpace(value) == "" {
		return userErr(label + "不能为空")
	}
	return nil
}
