package g

import (
	"fmt"
)

const (
	SUCCESS = 0   // 成功业务码
	FAIL    = 500 // 失败业务码
)

// 自定义业务 error 类型
type Result struct {
	code int
	msg  string
}

func (e Result) Code() int {
	return e.code
}

func (e Result) Msg() string {
	return e.msg
}

var (
	_codes    = map[int]struct{}{}   // 注册过的错误码集合, 防止重复
	_messages = make(map[int]string) // 根据错误码获取错误信息
)

// 注册一个响应码, 不允许重复注册
func RegisterResult(code int, msg string) Result {
	if _, ok := _codes[code]; ok {
		panic(fmt.Sprintf("错误码 %d 已经存在，请更换一个", code))
	}
	if msg == "" {
		panic("错误码消息不能为空")
	}

	_codes[code] = struct{}{}
	_messages[code] = msg

	return Result{
		code: code,
		msg:  msg,
	}
}

// 根据响应码获取响应信息
func GetMsg(code int) string {
	return _messages[code]
}

var (
	OkResult   = RegisterResult(SUCCESS, "OK")
	FailResult = RegisterResult(FAIL, "FAIL")
)

var (
	ErrRequest  = RegisterResult(9001, "请求参数格式错误")
	ErrDbOp     = RegisterResult(9004, "数据库操作异常")
	ErrRedisOp  = RegisterResult(9005, "Redis 操作异常")
	ErrUserAuth = RegisterResult(9006, "用户认证异常")

	ErrPassword     = RegisterResult(1002, "密码错误")
	ErrUserNotExist = RegisterResult(1003, "该用户不存在")
	ErrOldPassword  = RegisterResult(1010, "旧密码不正确")
	// 登录失败统一返回这个, 不区分"用户不存在"和"密码错误", 否则靠错误码就能枚举用户名
	ErrLoginFail   = RegisterResult(1004, "用户名或密码错误")
	ErrLoginLocked = RegisterResult(1005, "登录失败次数过多, 请稍后再试")

	ErrTokenNotExist    = RegisterResult(1201, "TOKEN 不存在，请重新登陆")
	ErrTokenRuntime     = RegisterResult(1202, "TOKEN 已过期，请重新登陆")
	ErrTokenWrong       = RegisterResult(1203, "TOKEN 不正确，请重新登陆")
	ErrTokenType        = RegisterResult(1204, "TOKEN 格式错误，请重新登陆")
	ErrTokenCreate      = RegisterResult(1205, "TOKEN 生成失败")
	ErrPermission       = RegisterResult(1206, "权限不足")
	ErrForceOffline     = RegisterResult(1207, "您已被强制下线")
	ErrForceOfflineSelf = RegisterResult(1208, "不能强制下线自己")
	ErrUserDisabled     = RegisterResult(1209, "该账号已被禁用")
	// 改密码 / 退出登录 / 强制下线后旧 token 会被撤销, 前端应按未登录处理
	ErrTokenRevoked = RegisterResult(1210, "登录状态已失效，请重新登录")
	// 接口限流: 同一 IP 在时间窗口内请求过多
	ErrTooManyRequests = RegisterResult(1211, "操作太频繁，请稍后再试")
	ErrDisableSelf     = RegisterResult(1212, "不能禁用当前登录的账号")
	// 角色被当前登录账号使用: 禁用 / 删除会把自己的管理权限一起清掉
	ErrRoleSelfUse     = RegisterResult(1213, "不能禁用或删除当前登录账号正在使用的角色")
	ErrUpdateSelfRoles = RegisterResult(1214, "不能修改自己的角色，请让其他管理员操作")

	ErrFileUpload  = RegisterResult(9100, "文件上传失败")
	ErrFileReceive = RegisterResult(9101, "文件接收失败")
	ErrFileType    = RegisterResult(9102, "只支持上传图片")
	ErrFileSize    = RegisterResult(9103, "文件大小超出限制")
	ErrImportType  = RegisterResult(9104, "只支持导入 Markdown 或 WordPress 导出文件")
	ErrWXRParse    = RegisterResult(9105, "WordPress 导出文件解析失败")

	ErrTagHasArt  = RegisterResult(4003, "删除失败，标签下存在文章")
	ErrCateHasArt = RegisterResult(3003, "删除失败，分类下存在文章")

	ErrResourceNotExist    = RegisterResult(6002, "该资源不存在")
	ErrResourceUsedByRole  = RegisterResult(6003, "该资源正在被角色使用，无法删除")
	ErrResourceHasChildren = RegisterResult(6004, "该资源下存在子资源，无法删除")
	ErrMenuNotExist        = RegisterResult(6006, "该菜单不存在")
	ErrMenuUsedByRole      = RegisterResult(6007, "该菜单正在被角色使用，无法删除")
	ErrMenuHasChildren     = RegisterResult(6008, "该菜单下存在子菜单，无法删除")

	ErrSendEmail      = RegisterResult(6101, "发送邮件失败")
	ErrCodeNoexit     = RegisterResult(6102, "Code不存在 请重新注册")
	ErrParseEmailCode = RegisterResult(6103, "解析邮件Code失败 请重试")
	ErrUserExist      = RegisterResult(6104, "该邮箱已经注册 请重新注册")

	ErrEmailNotConfigured = RegisterResult(6105, "站点未配置邮件服务，暂时无法找回密码")
	ErrResetCodeInvalid   = RegisterResult(6106, "重置链接无效或已过期，请重新申请")
	// 邮件里的链接必须指向站点自己的可信地址, 不能用请求 Host (可被伪造)
	ErrSiteURLNotConfigured = RegisterResult(6107, "站点未配置访问地址（SITE_URL），暂时无法发送邮件链接，请联系站长")
)
