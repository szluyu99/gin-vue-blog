package handle

import (
	"encoding/json"
	"errors"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"log/slog"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type User struct{}

type UpdateCurrentUserReq struct {
	Nickname string  `json:"nickname" binding:"required"`
	Avatar   *string `json:"avatar"`
	Intro    *string `json:"intro"`
	Website  *string `json:"website"`
	Email    string  `json:"email"`
}

func derefString(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}

// 与 user_info 的列宽一致: 超长时 MySQL 报「数据库错误」, SQLite 则不设上限
const (
	nicknameMax    = 30
	userIntroMax   = 255
	userWebsiteMax = 255
	userAvatarMax  = 1024
)

/*
校验并清理昵称, 不合法时直接写回错误并返回 false

昵称有唯一索引, 撞了以前只能看到「数据库错误」; 全是空格的昵称也能存进去,
评论区就会出现没有名字的人。
*/
func checkNickname(c *gin.Context, db *gorm.DB, nickname string, exceptInfoId int) (string, bool) {
	nickname = strings.TrimSpace(nickname)
	if nickname == "" {
		ReturnError(c, g.ErrRequest, userErr("昵称不能为空"))
		return "", false
	}
	if utf8.RuneCountInString(nickname) > nicknameMax {
		ReturnError(c, g.ErrRequest, userErr(fmt.Sprintf("昵称不能超过 %d 个字", nicknameMax)))
		return "", false
	}
	if model.IsReservedNickname(nickname) {
		// 保留自己注册时分配的默认昵称不受影响
		current, err := model.GetUserInfoById(db, exceptInfoId)
		if err != nil || current.Nickname != nickname {
			ReturnError(c, g.ErrRequest, userErr("「游客 + 数字」是系统默认昵称的格式，换一个吧"))
			return "", false
		}
	}
	taken, err := model.IsNicknameTaken(db, nickname, exceptInfoId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return "", false
	}
	if taken {
		ReturnError(c, g.ErrRequest, userErr("这个昵称已经被别人用了，换一个吧"))
		return "", false
	}
	return nickname, true
}

type UpdateCurrentPasswordReq struct {
	NewPassword string `json:"new_password" binding:"required,min=4,max=20"`
	OldPassword string `json:"old_password" binding:"required,min=4,max=20"`
}

type UpdateUserReq struct {
	UserAuthId int    `json:"id"`
	Nickname   string `json:"nickname" binding:"required"`
	RoleIds    []int  `json:"role_ids"`
}

type UpdateUserDisableReq struct {
	UserAuthId int  `json:"id"`
	IsDisable  bool `json:"is_disable"`
}

type UserQuery struct {
	PageQuery
	LoginType int8   `form:"login_type"`
	Username  string `form:"username"`
	Nickname  string `form:"nickname"`
	Email     string `form:"email"`
}

type ForceOfflineReq struct {
	UserInfoId int `json:"user_info_id"`
}

// @Summary 获取当前用户信息
// @Description 根据 Token 获取用户信息与点赞记录
// @Tags User
// @Produce json
// @Success 0 {object} Response[model.UserInfoVO]
// @Security ApiKeyAuth
// @Router /user/info [get]
// @Router /front/user/info [get]
func (*User) GetInfo(c *gin.Context) {
	rdb := GetRDB(c)

	user, err := CurrentUserAuth(c)
	if err != nil {
		ReturnError(c, g.ErrTokenRuntime, err)
		return
	}

	userInfoVO := model.UserInfoVO{UserInfo: *user.UserInfo}
	userInfoVO.ArticleLikeSet, err = rdb.SMembers(rctx, g.ARTICLE_USER_LIKE_SET+strconv.Itoa(user.ID)).Result()
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	userInfoVO.CommentLikeSet, err = rdb.SMembers(rctx, g.COMMENT_USER_LIKE_SET+strconv.Itoa(user.ID)).Result()
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, userInfoVO)
}

// TODO: 用户区域分布 GetUserAreas, StatisticUserAreas
// @Summary 修改当前用户信息
// @Description 修改昵称/头像/简介/网站, 用户 ID 从 Token 中解析
// @Tags User
// @Accept json
// @Produce json
// @Param form body UpdateCurrentUserReq true "修改当前用户信息"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /user/current [put]
// @Router /front/user/info [put]
func (*User) UpdateCurrent(c *gin.Context) {
	var req UpdateCurrentUserReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	db := GetDB(c)
	nickname, ok := checkNickname(c, db, req.Nickname, auth.UserInfoId)
	if !ok {
		return
	}
	intro, website, avatar := derefString(req.Intro), derefString(req.Website), derefString(req.Avatar)
	if msg := tooLong(map[string]fieldLimit{
		"简介":   {intro, userIntroMax},
		"个人网站": {website, userWebsiteMax},
		"头像地址": {avatar, userAvatarMax},
	}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}
	// 个人网站会被拼成 <a href>, 只允许 http(s), 挡住 javascript: / data: 这类地址
	if website != "" && !utils.IsHTTPURL(website) {
		ReturnError(c, g.ErrRequest, userErr("个人网站只支持 http:// 或 https:// 开头的地址"))
		return
	}
	// 可选字段用指针区分「没传」和「传了空串」: 后者是用户主动清空
	err := model.UpdateUserInfo(db, auth.UserInfoId, model.UserInfoUpdate{
		Nickname: nickname,
		Avatar:   req.Avatar,
		Intro:    req.Intro,
		Website:  req.Website,
	})
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, nil)
}

// @Summary 修改用户信息
// @Description 修改指定用户的昵称与角色
// @Tags User
// @Accept json
// @Produce json
// @Param form body UpdateUserReq true "修改用户信息"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /user [put]
func (*User) Update(c *gin.Context) {
	var req UpdateUserReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	db := GetDB(c)
	target, err := model.GetUserAuthInfoById(db, req.UserAuthId)
	if err != nil {
		// id 为 0 / 用户已删: 统一说「用户不存在」, 不能落到「数据库操作异常」
		returnSaveError(c, err, "用户")
		return
	}

	// 不能改自己的角色: 去掉最后一个管理角色同样会把自己锁在后台外面。
	// 只改昵称时前端也会原样带上角色, 所以只在角色集合真的变了才拦
	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	// 和禁用 / 重置密码 / 强制下线同一条原则: 非超管不能改超管账号。
	// 否则拿到「用户管理」权限的管理员可以给超管换角色 / 改昵称, 进而接管超管
	if target.IsSuper && !current.IsSuper {
		ReturnError(c, g.ErrPermission, nil)
		return
	}
	// 改资料也要守住角色边界: 只拦截超管不够, 普通管理员还能改「权限比自己大
	// 但不是超管」的账号昵称 (用于冒充/钓鱼)。禁用 / 重置密码 / 强制下线都已校验
	operable, err := canOperateUser(db, current, target)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if !operable {
		ReturnError(c, g.ErrPermission, nil)
		return
	}
	if req.UserAuthId == current.ID && !current.IsSuper && !sameIdSet(roleIdsOf(target.Roles), req.RoleIds) {
		ReturnError(c, g.ErrUpdateSelfRoles, nil)
		return
	}

	if tooManyBatchIds(c, len(req.RoleIds)) {
		return
	}

	// 只能授予 / 撤销自己拥有的角色: 否则拿到「用户管理」一项权限, 就能给
	// 自己控制的账号挂上 admin 角色, 绕过整套资源鉴权
	allowed, err := canChangeUserRoles(db, current, roleIdsOf(target.Roles), req.RoleIds)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if !allowed {
		ReturnError(c, g.ErrPermission, nil)
		return
	}

	// 空角色原来被模型层静默忽略: 提示保存成功, 角色却没变
	if len(req.RoleIds) == 0 {
		ReturnError(c, g.ErrRequest, userErr("请至少为用户选择一个角色"))
		return
	}

	nickname, ok := checkNickname(c, db, req.Nickname, target.UserInfoId)
	if !ok {
		return
	}

	if err := model.UpdateUserNicknameAndRole(db, req.UserAuthId, nickname, req.RoleIds); err != nil {
		if errors.Is(err, model.ErrRoleNotFound) {
			ReturnError(c, g.ErrRequest, userErr("角色不存在，请刷新后重试"))
			return
		}
		if errors.Is(err, model.ErrUserRoleRequired) {
			ReturnError(c, g.ErrRequest, userErr("请至少为用户选择一个角色"))
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, nil)
}

// @Summary 条件查询用户列表
// @Description 支持按登录类型/用户名/昵称/邮箱过滤
// @Tags User
// @Produce json
// @Param login_type query int false "登录类型"
// @Param username query string false "用户名"
// @Param nickname query string false "昵称"
// @Param email query string false "邮箱"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.UserAuth]]
// @Security ApiKeyAuth
// @Router /user/list [get]
func (*User) GetList(c *gin.Context) {
	var query UserQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Username, query.Nickname, query.Email) {
		return
	}

	list, count, err := model.GetUserList(GetDB(c), query.Page, query.Size, query.LoginType, query.Nickname, query.Username, query.Email)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PageResult[model.UserAuth]{
		Size:  query.Size,
		Page:  query.Page,
		Total: count,
		List:  list,
	})
}

// @Summary 修改用户禁用状态
// @Description 禁用或启用用户
// @Tags User
// @Accept json
// @Produce json
// @Param form body UpdateUserDisableReq true "修改禁用状态"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /user/disable [put]
func (*User) UpdateDisable(c *gin.Context) {
	var req UpdateUserDisableReq

	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	// 和强制下线同一条原则: 不能停用自己。禁用后 token 立即失效,
	// 自己再也进不了后台; 站点只有一个超管时等于把后台彻底锁死
	if req.IsDisable && req.UserAuthId == current.ID {
		ReturnError(c, g.ErrDisableSelf, nil)
		return
	}

	// 和重置密码同一条原则: 非超管不能动超管账号。
	// 否则拿到「用户管理」权限的管理员可以把超管禁用, 站点再也进不去后台
	target, err := model.GetUserAuthInfoById(GetDB(c), req.UserAuthId)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if target != nil && target.IsSuper && !current.IsSuper {
		ReturnError(c, g.ErrPermission, nil)
		return
	}
	// 也不能动角色范围比自己大的账号: admin 角色持有全部资源, 但不是超管,
	// 只拦 is_super 的话拿到「用户管理」权限就能把它禁用掉
	if target != nil {
		allowed, err := canOperateUser(GetDB(c), current, target)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if !allowed {
			ReturnError(c, g.ErrPermission, nil)
			return
		}
	}

	err = model.UpdateUserDisable(GetDB(c), req.UserAuthId, req.IsDisable)
	if err != nil {
		returnSaveError(c, err, "用户")
		return
	}

	ReturnSuccess(c, nil)
}

// @Summary 修改当前用户密码
// @Description 需要提供旧密码进行验证
// @Tags User
// @Accept json
// @Produce json
// @Param form body UpdateCurrentPasswordReq true "修改密码"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /user/current/password [put]
// @Router /front/user/password [put]
func (*User) UpdateCurrentPassword(c *gin.Context) {
	var req UpdateCurrentPasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	if !utils.BcryptCheck(req.OldPassword, auth.Password) {
		ReturnError(c, g.ErrOldPassword, nil)
		return
	}

	// 不能忽略这里的 error: 写入空 hash 会让 BcryptCheck 永远不匹配, 账号被锁死
	hashPassword, err := utils.BcryptHash(req.NewPassword)
	if err != nil {
		ReturnError(c, g.FailResult, err)
		return
	}

	if err := model.UpdateUserPassword(GetDB(c), auth.ID, hashPassword); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 改完密码把已签发的 token 全部作废: 旧密码泄露时对方不能再继续用
	if err := model.RevokeTokens(GetDB(c), auth.ID); err != nil {
		slog.Error("改密码后撤销 token 失败", "username", auth.Username, "err", err)
	}

	ReturnSuccess(c, nil)
}

type ResetUserPasswordReq struct {
	UserAuthId  int    `json:"id" binding:"required"`
	NewPassword string `json:"password" binding:"required,min=4,max=20"`
}

// @Summary 管理员重置用户密码
// @Description 把指定用户的密码重置为新密码, 并让该用户已签发的 token 失效; 非超管不能重置超管
// @Tags User
// @Accept json
// @Produce json
// @Param form body ResetUserPasswordReq true "用户 ID 与新密码"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /user/password [put]
func (*User) UpdatePassword(c *gin.Context) {
	var req ResetUserPasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	target, err := model.GetUserAuthInfoById(GetDB(c), req.UserAuthId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrUserNotExist, err)
		} else {
			ReturnError(c, g.ErrDbOp, err)
		}
		return
	}

	// 超管密码只能由超管重置, 否则拿到这个权限的管理员可以接管超管账号
	if target.IsSuper && !current.IsSuper {
		ReturnError(c, g.ErrPermission, nil)
		return
	}
	// admin 角色持有全部资源但不是超管: 非超管同样不能重置它的密码,
	// 否则拿到「重置用户密码」就能接管最有权限的账号
	allowed, err := canOperateUser(GetDB(c), current, target)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if !allowed {
		ReturnError(c, g.ErrPermission, nil)
		return
	}

	hashPassword, err := utils.BcryptHash(req.NewPassword)
	if err != nil {
		ReturnError(c, g.FailResult, err)
		return
	}

	if err := model.UpdateUserPassword(GetDB(c), target.ID, hashPassword); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 重置密码后旧密码签发的 token 必须失效, 不然被改密码的人还能继续用
	if err := model.RevokeTokens(GetDB(c), target.ID); err != nil {
		slog.Error("重置密码后撤销 token 失败", "user_id", target.ID, "err", err)
	}

	ReturnSuccess(c, nil)
}

// 每批 SCAN / MGET 的数量
const onlineScanBatch = 200

/*
从 Redis 读出所有在线用户。

原来用 KEYS 扫整个库 (Redis 单线程, key 多了会卡住所有请求), 再逐个 GET。
在线标记 10 分钟过期, KEYS 和 GET 之间过期的 key 会读到空串,
Unmarshal 失败被忽略, 列表里多出一行空用户, 而且它的 LastLoginTime 是 nil,
排序时直接 panic。这里改成 SCAN + MGET, 读不到或解析失败的跳过。
*/
func scanOnlineUsers(rdb *redis.Client) ([]model.UserAuth, error) {
	list := make([]model.UserAuth, 0)
	var cursor uint64
	for {
		keys, next, err := rdb.Scan(rctx, cursor, g.ONLINE_USER+"*", onlineScanBatch).Result()
		if err != nil {
			return nil, err
		}
		if len(keys) > 0 {
			vals, err := rdb.MGet(rctx, keys...).Result()
			if err != nil {
				return nil, err
			}
			for _, v := range vals {
				str, ok := v.(string)
				if !ok || str == "" {
					continue // 刚好过期
				}
				var auth model.UserAuth
				if err := json.Unmarshal([]byte(str), &auth); err != nil || auth.ID == 0 {
					continue
				}
				list = append(list, auth)
			}
		}
		cursor = next
		if cursor == 0 {
			return list, nil
		}
	}
}

// @Summary 获取在线用户列表
// @Description 从 Redis 中读取在线用户, 按上次登录时间倒序
// @Tags User
// @Produce json
// @Param keyword query string false "用户名或昵称关键字"
// @Success 0 {object} Response[[]model.UserAuth]
// @Security ApiKeyAuth
// @Router /user/online [get]
func (*User) GetOnlineList(c *gin.Context) {
	keyword := c.Query("keyword")

	rdb := GetRDB(c)

	onlineList, err := scanOnlineUsers(rdb)
	if err != nil {
		ReturnError(c, g.ErrRedisOp, err)
		return
	}

	if keyword != "" {
		filtered := onlineList[:0]
		for _, auth := range onlineList {
			nickname := ""
			if auth.UserInfo != nil {
				nickname = auth.UserInfo.Nickname
			}
			if strings.Contains(auth.Username, keyword) || strings.Contains(nickname, keyword) {
				filtered = append(filtered, auth)
			}
		}
		onlineList = filtered
	}

	// 根据上次登录时间倒序, 没有登录时间的排最后
	sort.SliceStable(onlineList, func(i, j int) bool {
		a, b := onlineList[i].LastLoginTime, onlineList[j].LastLoginTime
		if a == nil || b == nil {
			return a != nil && b == nil
		}
		return a.After(*b)
	})

	ReturnSuccess(c, onlineList)
}

// @Summary 强制用户下线
// @Description 强制指定用户下线, 不能强制自己下线
// @Tags User
// @Produce json
// @Param id path int true "用户 ID"
// @Success 0 {object} Response[string]
// @Security ApiKeyAuth
// @Router /user/offline/{id} [post]
func (*User) ForceOffline(c *gin.Context) {
	id := c.Param("id")
	uid, err := strconv.Atoi(id)
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	auth, err := CurrentUserAuth(c)
	if err != nil {
		ReturnError(c, g.ErrUserAuth, err)
		return
	}

	// 不能离线自己
	if auth.ID == uid {
		ReturnError(c, g.ErrForceOfflineSelf, nil)
		return
	}

	// 用户必须存在: id=0 / 已删除的用户原来也会返回「强制离线成功」,
	// 实际一行 token 都没撤销
	target, err := model.GetUserAuthInfoById(GetDB(c), uid)
	if err != nil {
		returnSaveError(c, err, "用户")
		return
	}

	// 非超管不能把超管踢下线 (和禁用、重置密码同一条原则)
	if target.IsSuper && !auth.IsSuper {
		ReturnError(c, g.ErrPermission, nil)
		return
	}
	// 角色范围超过自己的账号也不能踢
	allowed, err := canOperateUser(GetDB(c), auth, target)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if !allowed {
		ReturnError(c, g.ErrPermission, nil)
		return
	}

	rdb := GetRDB(c)
	onlineKey := g.ONLINE_USER + strconv.Itoa(uid)
	offlineKey := g.OFFLINE_USER + strconv.Itoa(uid)

	// 强制下线要真的生效: 只写一个 1 小时的标记挡不住已经签发的 JWT,
	// 直接把 token 版本 +1, 下一个请求就会因为版本不一致被拒
	if err := model.RevokeTokens(GetDB(c), uid); err != nil {
		slog.Error("强制下线时撤销 token 失败", "user_id", uid, "err", err)
	}

	rdb.Del(rctx, onlineKey)
	rdb.Set(rctx, offlineKey, auth, time.Hour)

	ReturnSuccess(c, "强制离线成功")
}

// 用户挂着的角色 id; target 由 GetUserAuthInfoById 预加载, 这里只做提取
func roleIdsOf(roles []*model.Role) []int {
	ids := make([]int, 0, len(roles))
	for _, role := range roles {
		ids = append(ids, role.ID)
	}
	return ids
}

// 只比较集合, 不比较顺序 (前端树形选择的顺序不固定)。
// 两端都先去重: 否则 [1,2] 与 [1,1] 长度相同、每个元素又都在对方的集合里,
// 会被当成没变, 绕过「不能改自己角色」的保护把自己锁在后台外面
func sameIdSet(a, b []int) bool {
	setA := make(map[int]struct{}, len(a))
	for _, id := range a {
		setA[id] = struct{}{}
	}
	setB := make(map[int]struct{}, len(b))
	for _, id := range b {
		setB[id] = struct{}{}
	}
	if len(setA) != len(setB) {
		return false
	}
	for id := range setB {
		if _, ok := setA[id]; !ok {
			return false
		}
	}
	return true
}
