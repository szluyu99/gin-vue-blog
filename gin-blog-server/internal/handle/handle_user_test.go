package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 创建一个带 UserInfo 的用户, 返回 UserAuth
func createUser(t *testing.T, env *testEnv, username, nickname, password string) *model.UserAuth {
	t.Helper()

	info := model.UserInfo{Nickname: nickname, Email: username + "@qq.com"}
	assert.Nil(t, env.db.Create(&info).Error)

	hash, err := utils.BcryptHash(password)
	assert.Nil(t, err)

	auth := model.UserAuth{Username: username, Password: hash, UserInfoId: info.ID}
	assert.Nil(t, env.db.Create(&auth).Error)

	auth.UserInfo = &info
	return &auth
}

// 用户列表: 分页与按用户名/昵称过滤
func TestUserGetList(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/user/list", (&User{}).GetList)

	admin := createUser(t, env, "admin", "管理员", "123456")
	guest := createUser(t, env, "guest", "访客", "123456")
	assert.Nil(t, env.db.Model(admin.UserInfo).UpdateColumn("email", "admin@example.com").Error)
	assert.Nil(t, env.db.Model(guest.UserInfo).UpdateColumn("email", "guest@example.org").Error)

	resp := env.do(t, http.MethodGet, "/user/list?page_num=1&page_size=10", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var page PageResult[model.UserAuth]
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(2), page.Total)

	// 按用户名过滤
	resp = env.do(t, http.MethodGet, "/user/list?username=guest", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "guest", page.List[0].Username)

	// 按邮箱过滤
	resp = env.do(t, http.MethodGet, "/user/list?email=guest@example", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "guest", page.List[0].Username)

	resp = env.do(t, http.MethodGet, "/user/list?email=example.com", nil)
	decodeData(t, resp.Data, &page)
	assert.Equal(t, int64(1), page.Total)

	// 密码不应出现在响应中
	assert.Empty(t, page.List[0].Password)
}

// 修改当前用户密码: 需要旧密码验证
func TestUserUpdateCurrentPassword(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/current/password", (&User{}).UpdateCurrentPassword)

	user := createUser(t, env, "admin", "管理员", "123456")
	env.user = user // 模拟该用户已登录

	// 旧密码不正确
	resp := env.do(t, http.MethodPut, "/user/current/password", map[string]any{
		"old_password": "wrong0", "new_password": "654321",
	})
	assert.Equal(t, g.ErrOldPassword.Code(), resp.Code)

	// 新密码太短(min=4)
	resp = env.do(t, http.MethodPut, "/user/current/password", map[string]any{
		"old_password": "123456", "new_password": "1",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 正常修改, 数据库中存的是新密码的 hash
	resp = env.do(t, http.MethodPut, "/user/current/password", map[string]any{
		"old_password": "123456", "new_password": "654321",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, user.ID).Error)
	assert.True(t, utils.BcryptCheck("654321", got.Password))
	assert.False(t, utils.BcryptCheck("123456", got.Password))
}

// 管理员重置用户密码: 新密码生效, 旧 token 失效, 非超管碰不了超管
func TestUserUpdatePassword(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/password", (&User{}).UpdatePassword)

	admin := createUser(t, env, "admin", "管理员", "123456")
	super := createUser(t, env, "root", "超管", "123456")
	super.IsSuper = true
	assert.Nil(t, env.db.Model(&model.UserAuth{}).Where("id = ?", super.ID).Update("is_super", true).Error)
	guest := createUser(t, env, "guest", "访客", "123456")
	env.user = admin

	// 新密码太短
	resp := env.do(t, http.MethodPut, "/user/password", map[string]any{
		"id": guest.ID, "password": "1",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 用户不存在
	resp = env.do(t, http.MethodPut, "/user/password", map[string]any{
		"id": 9999, "password": "654321",
	})
	assert.Equal(t, g.ErrUserNotExist.Code(), resp.Code)

	// 普通管理员不能重置超管的密码
	resp = env.do(t, http.MethodPut, "/user/password", map[string]any{
		"id": super.ID, "password": "654321",
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)

	// 超管可以重置普通用户
	env.user = super
	resp = env.do(t, http.MethodPut, "/user/password", map[string]any{
		"id": guest.ID, "password": "654321",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, guest.ID).Error)
	assert.True(t, utils.BcryptCheck("654321", got.Password))
	assert.False(t, utils.BcryptCheck("123456", got.Password))
	// token_version 自增, 旧密码签发的 token 立即失效
	assert.Equal(t, guest.TokenVersion+1, got.TokenVersion)
}

// 修改用户禁用状态
func TestUserUpdateDisable(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/disable", (&User{}).UpdateDisable)

	// 生产路由挂在 JWTAuth(true) 后面, 这里补一个当前操作人
	env.user = createUser(t, env, "admin", "管理员", "123456")
	user := createUser(t, env, "guest", "访客", "123456")

	resp := env.do(t, http.MethodPut, "/user/disable", map[string]any{
		"id": user.ID, "is_disable": true,
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, user.ID).Error)
	assert.True(t, got.IsDisable)
}

// 不能停用自己: 禁用后自己的 token 立刻失效, 站点只有一个超管时后台再也进不去
func TestUserUpdateDisableSelf(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/disable", (&User{}).UpdateDisable)

	admin := createUser(t, env, "admin", "管理员", "123456")
	env.user = admin

	resp := env.do(t, http.MethodPut, "/user/disable", map[string]any{
		"id": admin.ID, "is_disable": true,
	})
	assert.Equal(t, g.ErrDisableSelf.Code(), resp.Code)

	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, admin.ID).Error)
	assert.False(t, got.IsDisable)

	// 超管也不例外
	super := createUser(t, env, "super", "超管", "123456")
	super.IsSuper = true
	assert.Nil(t, env.db.Model(super).Update("is_super", true).Error)
	env.user = super

	resp = env.do(t, http.MethodPut, "/user/disable", map[string]any{
		"id": super.ID, "is_disable": true,
	})
	assert.Equal(t, g.ErrDisableSelf.Code(), resp.Code)
	var gotSuper model.UserAuth
	assert.Nil(t, env.db.First(&gotSuper, super.ID).Error)
	assert.False(t, gotSuper.IsDisable)
}

// 获取当前用户信息: 点赞集合来自 Redis
func TestUserGetInfo(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/user/info", (&User{}).GetInfo)

	user := createUser(t, env, "admin", "管理员", "123456")
	env.user = user

	env.rdb.SAdd(rctx, g.ARTICLE_USER_LIKE_SET+itoa(user.ID), 3)
	env.rdb.SAdd(rctx, g.COMMENT_USER_LIKE_SET+itoa(user.ID), 5)

	resp := env.do(t, http.MethodGet, "/user/info", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	var info model.UserInfoVO
	decodeData(t, resp.Data, &info)
	assert.Equal(t, "管理员", info.Nickname)
	assert.Equal(t, []string{"3"}, info.ArticleLikeSet)
	assert.Equal(t, []string{"5"}, info.CommentLikeSet)
}

// 在线用户与强制下线
func TestUserOnlineAndForceOffline(t *testing.T) {
	env := newTestEnv(t)
	api := User{}
	env.engine.GET("/user/online", api.GetOnlineList)
	env.engine.POST("/user/offline/:id", api.ForceOffline)

	admin := createUser(t, env, "admin", "管理员", "123456")
	guest := createUser(t, env, "guest", "访客", "123456")
	env.user = admin

	// 在线列表来自 Redis 中的 online_user:* key
	env.rdb.Set(rctx, g.ONLINE_USER+itoa(guest.ID), guest, 0)
	resp := env.do(t, http.MethodGet, "/user/online", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 不能强制下线自己
	resp = env.do(t, http.MethodPost, "/user/offline/"+itoa(admin.ID), nil)
	assert.Equal(t, g.ErrForceOfflineSelf.Code(), resp.Code)

	// 下线其他用户: 移除在线标记, 写入下线标记
	resp = env.do(t, http.MethodPost, "/user/offline/"+itoa(guest.ID), nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	assert.False(t, env.mr.Exists(g.ONLINE_USER+itoa(guest.ID)))
	assert.True(t, env.mr.Exists(g.OFFLINE_USER+itoa(guest.ID)))

	// id 不是数字
	resp = env.do(t, http.MethodPost, "/user/offline/abc", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
}

// 修改当前用户信息: 用户 ID 取自登录态, 不信前端
func TestUserUpdateCurrent(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/current", (&User{}).UpdateCurrent)

	info := model.UserInfo{Nickname: "老昵称"}
	assert.Nil(t, env.db.Create(&info).Error)
	user := model.UserAuth{Username: "tester", Password: "x", UserInfoId: info.ID}
	assert.Nil(t, env.db.Create(&user).Error)
	env.user = &model.UserAuth{Model: model.Model{ID: user.ID}, Username: "tester", UserInfoId: info.ID}

	resp := env.do(t, http.MethodPut, "/user/current", map[string]any{
		"nickname": "新昵称",
		"avatar":   "avatar.png",
		"intro":    "简介",
		"website":  "https://test.com",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	got, err := model.GetUserInfoById(env.db, info.ID)
	assert.Nil(t, err)
	assert.Equal(t, "新昵称", got.Nickname)
	assert.Equal(t, "https://test.com", got.Website)

	// 昵称必填
	resp = env.do(t, http.MethodPut, "/user/current", map[string]any{"intro": "只改简介"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 个人网站只允许 http(s): 否则会被渲染成可点击的 javascript: 链接
	resp = env.do(t, http.MethodPut, "/user/current", map[string]any{
		"nickname": "新昵称",
		"website":  "javascript:alert(1)",
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	got, _ = model.GetUserInfoById(env.db, info.ID)
	assert.Equal(t, "https://test.com", got.Website)

	// 显式传空串表示主动清空简介 / 个人网站
	resp = env.do(t, http.MethodPut, "/user/current", map[string]any{
		"nickname": "新昵称",
		"avatar":   "avatar.png",
		"intro":    "",
		"website":  "",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	got, _ = model.GetUserInfoById(env.db, info.ID)
	assert.Empty(t, got.Intro)
	assert.Empty(t, got.Website)

	// 没传的可选字段保持原值
	resp = env.do(t, http.MethodPut, "/user/current", map[string]any{"nickname": "再改一次"})
	assert.Equal(t, g.SUCCESS, resp.Code)
	got, _ = model.GetUserInfoById(env.db, info.ID)
	assert.Equal(t, "avatar.png", got.Avatar)

	// 未登录
	env.user = nil
	resp = env.do(t, http.MethodPut, "/user/current", map[string]any{"nickname": "匿名"})
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)
}

// 后台修改用户昵称与角色: 角色是整体替换
func TestUserUpdate(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)
	env.user = createUser(t, env, "operator", "操作人", "123456")

	role1 := model.Role{Name: "role1", Label: "角色1"}
	role2 := model.Role{Name: "role2", Label: "角色2"}
	assert.Nil(t, env.db.Create(&role1).Error)
	assert.Nil(t, env.db.Create(&role2).Error)
	// 操作人拥有这两个角色: 只能授予 / 撤销自己拥有的角色, 见 TestUserCannotGrantUnownedRole
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: env.user.ID, RoleId: role1.ID}).Error)
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: env.user.ID, RoleId: role2.ID}).Error)

	user := model.UserAuth{Username: "tester", Password: "x", UserInfo: &model.UserInfo{Nickname: "老昵称"}}
	assert.Nil(t, env.db.Create(&user).Error)
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: user.ID, RoleId: role1.ID}).Error)

	resp := env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       user.ID,
		"nickname": "新昵称",
		"role_ids": []int{role2.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	info, err := model.GetUserInfoById(env.db, user.UserInfoId)
	assert.Nil(t, err)
	assert.Equal(t, "新昵称", info.Nickname)

	roleIds, err := model.GetRoleIdsByUserId(env.db, user.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{role2.ID}, roleIds)

	// 昵称必填
	resp = env.do(t, http.MethodPut, "/user", map[string]any{"id": user.ID})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 用户不存在: 和其它编辑接口一致, 说「用户不存在」而不是「数据库操作异常」
	resp = env.do(t, http.MethodPut, "/user", map[string]any{"id": 999, "nickname": "x"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "用户不存在")
}

// 非超管不能修改超管: 和禁用 / 重置密码 / 强制下线同一条原则,
// 否则拿到「用户管理」权限的管理员可以给超管换角色、改昵称
func TestUserCannotUpdateSuper(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)

	super := createUser(t, env, "super", "超管", "123456")
	assert.Nil(t, env.db.Model(super).Update("is_super", true).Error)
	admin := createUser(t, env, "admin", "管理员", "123456")
	env.user = admin

	role := model.Role{Name: "role1", Label: "角色1"}
	assert.Nil(t, env.db.Create(&role).Error)

	resp := env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       super.ID,
		"nickname": "被改名",
		"role_ids": []int{role.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)

	var got model.UserAuth
	assert.Nil(t, env.db.Preload("UserInfo").First(&got, super.ID).Error)
	assert.Equal(t, "超管", got.UserInfo.Nickname)
	roleIds, err := model.GetRoleIdsByUserId(env.db, super.ID)
	assert.Nil(t, err)
	assert.NotContains(t, roleIds, role.ID)

	// 超管自己改自己不受限制
	env.user = super
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       super.ID,
		"nickname": "超管新名",
		"role_ids": []int{role.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 改昵称: 撞了别人的昵称要给出明确提示, 改回自己原来的不算; 全空格、超长都拒绝; 前后空格去掉
func TestUserUpdateCurrentNicknameRules(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/current", (&User{}).UpdateCurrent)

	other := model.UserInfo{Nickname: "已被占用"}
	assert.Nil(t, env.db.Create(&other).Error)
	info := model.UserInfo{Nickname: "我的昵称"}
	assert.Nil(t, env.db.Create(&info).Error)
	user := model.UserAuth{Username: "tester", Password: "x", UserInfoId: info.ID}
	assert.Nil(t, env.db.Create(&user).Error)
	env.user = &model.UserAuth{Model: model.Model{ID: user.ID}, Username: "tester", UserInfoId: info.ID}

	put := func(body map[string]any) Response[any] {
		return env.do(t, http.MethodPut, "/user/current", body)
	}

	resp := put(map[string]any{"nickname": "已被占用"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "已经被别人用了")

	assert.Equal(t, g.SUCCESS, put(map[string]any{"nickname": "我的昵称", "intro": "只改简介"}).Code, "保留自己的昵称")

	assert.Equal(t, g.ErrRequest.Code(), put(map[string]any{"nickname": "   "}).Code)
	assert.Equal(t, g.ErrRequest.Code(), put(map[string]any{"nickname": strings.Repeat("长", nicknameMax+1)}).Code)
	assert.Equal(t, g.ErrRequest.Code(), put(map[string]any{"nickname": "我的昵称", "intro": strings.Repeat("字", userIntroMax+1)}).Code)
	assert.Equal(t, g.ErrRequest.Code(), put(map[string]any{"nickname": "我的昵称", "avatar": "/" + strings.Repeat("a", userAvatarMax)}).Code)

	assert.Equal(t, g.SUCCESS, put(map[string]any{"nickname": "  新名字  "}).Code)
	got, _ := model.GetUserInfoById(env.db, info.ID)
	assert.Equal(t, "新名字", got.Nickname)
}

// 后台改昵称同样不能撞别人的
func TestUserUpdateRejectsTakenNickname(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)
	env.user = createUser(t, env, "operator", "操作人", "123456")

	role := model.Role{Name: "editor", Label: "编辑"}
	assert.Nil(t, env.db.Create(&role).Error)

	a := model.UserAuth{Username: "a", Password: "x", UserInfo: &model.UserInfo{Nickname: "甲"}}
	b := model.UserAuth{Username: "b", Password: "x", UserInfo: &model.UserInfo{Nickname: "乙"}}
	assert.Nil(t, env.db.Create(&a).Error)
	assert.Nil(t, env.db.Create(&b).Error)
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: b.ID, RoleId: role.ID}).Error)

	resp := env.do(t, http.MethodPut, "/user", map[string]any{"id": b.ID, "nickname": "甲", "role_ids": []int{role.ID}})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "已经被别人用了")

	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodPut, "/user", map[string]any{"id": b.ID, "nickname": "乙", "role_ids": []int{role.ID}}).Code)
}

// 「游客 + 数字」留给注册时自动分配; 自己本来就叫这个可以原样保存
func TestUserNicknameReservedGuestPattern(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/current", (&User{}).UpdateCurrent)

	info := model.UserInfo{Nickname: "游客7"}
	assert.Nil(t, env.db.Create(&info).Error)
	user := model.UserAuth{Username: "tester", Password: "x", UserInfoId: info.ID}
	assert.Nil(t, env.db.Create(&user).Error)
	env.user = &model.UserAuth{Model: model.Model{ID: user.ID}, Username: "tester", UserInfoId: info.ID}

	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodPut, "/user/current", map[string]any{"nickname": "游客7", "intro": "改简介"}).Code)
	resp := env.do(t, http.MethodPut, "/user/current", map[string]any{"nickname": "游客123"})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "系统默认昵称")
	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodPut, "/user/current", map[string]any{"nickname": "游客小明"}).Code, "只保留纯数字后缀")
}

// 在线列表: 过期 / 损坏的 key 不能变成空行, 没有登录时间的不能让排序 panic, 超过一批也要读全
func TestUserOnlineListSkipsBrokenEntries(t *testing.T) {
	env := newTestEnv(t)
	api := User{}
	env.engine.GET("/user/online", api.GetOnlineList)

	admin := createUser(t, env, "admin", "管理员", "123456")
	env.user = admin

	older := time.Now().Add(-time.Hour)
	newer := time.Now()
	a := createUser(t, env, "alice", "爱丽丝", "123456")
	a.LastLoginTime = &older
	b := createUser(t, env, "bob", "鲍勃", "123456")
	b.LastLoginTime = &newer
	c := createUser(t, env, "carol", "卡罗尔", "123456") // 没有登录时间

	env.rdb.Set(rctx, g.ONLINE_USER+itoa(a.ID), a, 0)
	env.rdb.Set(rctx, g.ONLINE_USER+itoa(b.ID), b, 0)
	env.rdb.Set(rctx, g.ONLINE_USER+itoa(c.ID), c, 0)
	// 读的那一刻刚好过期 / 内容损坏
	env.rdb.Set(rctx, g.ONLINE_USER+"998", "", 0)
	env.rdb.Set(rctx, g.ONLINE_USER+"999", "not-json", 0)

	resp := env.do(t, http.MethodGet, "/user/online", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	var list []model.UserAuth
	decodeData(t, resp.Data, &list)
	names := make([]string, 0, len(list))
	for _, u := range list {
		names = append(names, u.Username)
	}
	assert.Equal(t, []string{"bob", "alice", "carol"}, names)

	// 关键字按昵称过滤
	resp = env.do(t, http.MethodGet, "/user/online?keyword=鲍", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &list)
	assert.Len(t, list, 1)
	assert.Equal(t, "bob", list[0].Username)

	// 超过一批 SCAN 的数量也要全部读出来
	for i := 0; i < onlineScanBatch*2; i++ {
		u := model.UserAuth{Model: model.Model{ID: 10000 + i}, Username: "bulk" + itoa(i), LastLoginTime: &older}
		env.rdb.Set(rctx, g.ONLINE_USER+itoa(u.ID), &u, 0)
	}
	resp = env.do(t, http.MethodGet, "/user/online", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &list)
	assert.Len(t, list, onlineScanBatch*2+3)
}

// 非超管不能禁用 / 强制下线超管: 和重置密码同一条原则, 否则拿到「用户管理」
// 权限的管理员可以把超管锁在门外
func TestUserCannotDisableOrOfflineSuper(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user/disable", (&User{}).UpdateDisable)
	env.engine.POST("/user/offline/:id", (&User{}).ForceOffline)

	super := createUser(t, env, "super", "超管", "123456")
	super.IsSuper = true
	assert.Nil(t, env.db.Model(super).Update("is_super", true).Error)

	admin := createUser(t, env, "admin", "管理员", "123456") // 普通管理员
	env.user = admin

	resp := env.do(t, http.MethodPut, "/user/disable", map[string]any{"id": super.ID, "is_disable": true})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/user/offline/"+itoa(super.ID), nil)
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	// 超管的状态没变
	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, super.ID).Error)
	assert.False(t, got.IsDisable)

	// 普通用户照常可以禁用
	guest := createUser(t, env, "guest2", "访客", "123456")
	resp = env.do(t, http.MethodPut, "/user/disable", map[string]any{"id": guest.ID, "is_disable": true})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超管自己不受限制
	env.user = super
	resp = env.do(t, http.MethodPut, "/user/disable", map[string]any{"id": guest.ID, "is_disable": false})
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 不能修改自己的角色: 去掉最后一个管理角色和禁用自己一样, 会把自己锁在后台外面
func TestUserCannotUpdateSelfRoles(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)

	role1 := model.Role{Name: "admin-role", Label: "管理员角色"}
	role2 := model.Role{Name: "guest-role", Label: "访客角色"}
	assert.Nil(t, env.db.Create(&role1).Error)
	assert.Nil(t, env.db.Create(&role2).Error)
	user := createUser(t, env, "admin", "管理员", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: user.ID, RoleId: role1.ID}).Error)
	env.user = user

	resp := env.do(t, http.MethodPut, "/user", map[string]any{"id": user.ID, "nickname": "管理员", "role_ids": []int{}})
	assert.Equal(t, g.ErrUpdateSelfRoles.Code(), resp.Code)
	resp = env.do(t, http.MethodPut, "/user", map[string]any{"id": user.ID, "nickname": "管理员", "role_ids": []int{role2.ID}})
	assert.Equal(t, g.ErrUpdateSelfRoles.Code(), resp.Code)

	// 角色不变、只改昵称可以照常保存
	resp = env.do(t, http.MethodPut, "/user", map[string]any{"id": user.ID, "nickname": "新管理员", "role_ids": []int{role1.ID}})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 超管不受限
	user.IsSuper = true
	env.user = user
	resp = env.do(t, http.MethodPut, "/user", map[string]any{"id": user.ID, "nickname": "超管", "role_ids": []int{role2.ID}})
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 重复的 role id 不能绕过「不能改自己角色」: 去重后 {role1} 与 {role1, role2}
// 是两个集合, 以前按长度比较会判成「没变」
func TestUserCannotDropOwnRoleWithDuplicateIds(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)

	role1 := model.Role{Name: "admin-role", Label: "管理员角色"}
	role2 := model.Role{Name: "guest-role", Label: "访客角色"}
	assert.Nil(t, env.db.Create(&role1).Error)
	assert.Nil(t, env.db.Create(&role2).Error)
	user := createUser(t, env, "admin", "管理员", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: user.ID, RoleId: role1.ID}).Error)
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: user.ID, RoleId: role2.ID}).Error)
	env.user = user

	resp := env.do(t, http.MethodPut, "/user", map[string]any{
		"id": user.ID, "nickname": "管理员", "role_ids": []int{role1.ID, role1.ID},
	})
	assert.Equal(t, g.ErrUpdateSelfRoles.Code(), resp.Code)
	roleIds, err := model.GetRoleIdsByUserId(env.db, user.ID)
	assert.Nil(t, err)
	assert.ElementsMatch(t, []int{role1.ID, role2.ID}, roleIds)
}

// 给用户取消全部角色原来被静默忽略: 接口返回成功但角色没变
func TestUserUpdateRejectsEmptyOrMissingRoles(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)
	// 这里只验证参数校验, 角色边界另有用例, 用超管隔离
	env.user = createUser(t, env, "operator", "操作人", "123456")
	env.user.IsSuper = true

	role := model.Role{Name: "editor", Label: "编辑"}
	assert.Nil(t, env.db.Create(&role).Error)
	user := model.UserAuth{Username: "target", Password: "x", UserInfo: &model.UserInfo{Nickname: "原昵称"}}
	assert.Nil(t, env.db.Create(&user).Error)
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: user.ID, RoleId: role.ID}).Error)

	resp := env.do(t, http.MethodPut, "/user", map[string]any{
		"id": user.ID, "nickname": "改名", "role_ids": []int{},
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id": user.ID, "nickname": "改名", "role_ids": []int{999999},
	})
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	got, err := model.GetUserAuthInfoById(env.db, user.ID)
	assert.Nil(t, err)
	assert.Equal(t, "原昵称", got.UserInfo.Nickname, "失败的更新不能已经改了昵称")
	roleIds, err := model.GetRoleIdsByUserId(env.db, user.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{role.ID}, roleIds, "失败的更新不能丢掉原角色")
}

// 只能授予 / 撤销自己拥有的角色: 否则拿到「用户管理」一项权限,
// 就能给自己控制的账号挂上 admin 角色, 绕过整套资源鉴权
func TestUserCannotGrantUnownedRole(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)

	own := model.Role{Name: "operator-role", Label: "操作人角色"}
	adminRole := model.Role{Name: model.AdminRoleName, Label: "管理员"}
	userRole := model.Role{Name: model.FrontUserRoleName, Label: "普通用户"}
	assert.Nil(t, env.db.Create(&own).Error)
	assert.Nil(t, env.db.Create(&adminRole).Error)
	assert.Nil(t, env.db.Create(&userRole).Error)

	// 操作人拥有文章列表; admin 角色额外拥有评论审核, 是操作人没有的权限
	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论审核", "/comment/review", "PUT", false)
	assert.Nil(t, err)
	assert.Nil(t, env.db.Create(&model.RoleResource{RoleId: own.ID, ResourceId: r1.ID}).Error)
	assert.Nil(t, env.db.Create(&model.RoleResource{RoleId: adminRole.ID, ResourceId: r2.ID}).Error)

	operator := createUser(t, env, "operator", "操作人", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: own.ID}).Error)
	env.user = operator

	target := createUser(t, env, "target", "目标用户", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: target.ID, RoleId: userRole.ID}).Error)

	// 授予权限比自己大的 admin 角色: 拒绝, 角色保持不变
	resp := env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       target.ID,
		"nickname": "目标用户",
		"role_ids": []int{adminRole.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	roleIds, err := model.GetRoleIdsByUserId(env.db, target.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{userRole.ID}, roleIds)

	// 也不能从别人身上撤销权限比自己大的 admin 角色 (否则可以把管理员降权)
	adminUser := createUser(t, env, "admin-user", "管理员甲", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: adminUser.ID, RoleId: adminRole.ID}).Error)
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       adminUser.ID,
		"nickname": "管理员甲",
		"role_ids": []int{userRole.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)

	// 把自己权限范围内的角色加进目标 (保留它原有的 user 角色): 可以
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       target.ID,
		"nickname": "目标用户",
		"role_ids": []int{own.ID, userRole.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	roleIds, err = model.GetRoleIdsByUserId(env.db, target.ID)
	assert.Nil(t, err)
	assert.ElementsMatch(t, []int{own.ID, userRole.ID}, roleIds)

	// user 角色本身没有后台资源, 撤销它不算越权
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       target.ID,
		"nickname": "目标用户",
		"role_ids": []int{own.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)

	// 目标挂着权限比自己大的角色时, 连改昵称也不允许: 否则普通管理员能把
	// 高权限账号改成任意名字用于冒充 / 钓鱼。角色本身保持不变
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: target.ID, RoleId: adminRole.ID}).Error)
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id":       target.ID,
		"nickname": "冒充管理员",
		"role_ids": []int{own.ID, adminRole.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	roleIds, err = model.GetRoleIdsByUserId(env.db, target.ID)
	assert.Nil(t, err)
	assert.ElementsMatch(t, []int{own.ID, adminRole.ID}, roleIds)
}

// 非超管不能重置 / 禁用 / 强制下线角色范围比自己大的账号。
// admin 角色持有全部后台资源, 但它不是 is_super, 只拦超管会留下接管入口
func TestUserCannotManageHigherRoleAccount(t *testing.T) {
	env := newTestEnv(t)
	env.engine.PUT("/user", (&User{}).Update)
	env.engine.PUT("/user/password", (&User{}).UpdatePassword)
	env.engine.PUT("/user/disable", (&User{}).UpdateDisable)
	env.engine.POST("/user/offline/:id", (&User{}).ForceOffline)

	own := model.Role{Name: "operator-role", Label: "操作人角色"}
	adminRole := model.Role{Name: model.AdminRoleName, Label: "管理员"}
	assert.Nil(t, env.db.Create(&own).Error)
	assert.Nil(t, env.db.Create(&adminRole).Error)

	// admin 角色比操作人多一项评论审核权限
	r1, err := model.AddResource(env.db, "文章列表", "/article/list", "GET", false)
	assert.Nil(t, err)
	r2, err := model.AddResource(env.db, "评论审核", "/comment/review", "PUT", false)
	assert.Nil(t, err)
	assert.Nil(t, env.db.Create(&model.RoleResource{RoleId: own.ID, ResourceId: r1.ID}).Error)
	assert.Nil(t, env.db.Create(&model.RoleResource{RoleId: adminRole.ID, ResourceId: r2.ID}).Error)

	operator := createUser(t, env, "operator", "操作人", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: operator.ID, RoleId: own.ID}).Error)
	env.user = operator

	adminUser := createUser(t, env, "admin-user", "管理员甲", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: adminUser.ID, RoleId: adminRole.ID}).Error)

	resp := env.do(t, http.MethodPut, "/user/password", map[string]any{
		"id": adminUser.ID, "password": "654321",
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	resp = env.do(t, http.MethodPut, "/user/disable", map[string]any{
		"id": adminUser.ID, "is_disable": true,
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	resp = env.do(t, http.MethodPost, "/user/offline/"+itoa(adminUser.ID), nil)
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)

	// 改资料同样要守边界: 只拦超管会允许普通管理员改高权限非超管账号的昵称
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id": adminUser.ID, "nickname": "被改名", "role_ids": []int{adminRole.ID},
	})
	assert.Equal(t, g.ErrPermission.Code(), resp.Code)
	var adminInfo model.UserInfo
	assert.Nil(t, env.db.First(&adminInfo, adminUser.UserInfoId).Error)
	assert.Equal(t, "管理员甲", adminInfo.Nickname)

	var got model.UserAuth
	assert.Nil(t, env.db.First(&got, adminUser.ID).Error)
	assert.False(t, got.IsDisable)
	assert.True(t, utils.BcryptCheck("123456", got.Password), "密码不能被改掉")
	assert.Equal(t, adminUser.TokenVersion, got.TokenVersion, "token 不能被撤销")

	// 角色范围内的账号照常可以操作
	userRole := model.Role{Name: model.FrontUserRoleName, Label: "普通用户"}
	assert.Nil(t, env.db.Create(&userRole).Error)
	guest := createUser(t, env, "guest", "访客", "123456")
	assert.Nil(t, env.db.Create(&model.UserAuthRole{UserAuthId: guest.ID, RoleId: userRole.ID}).Error)
	resp = env.do(t, http.MethodPut, "/user", map[string]any{
		"id": guest.ID, "nickname": "访客甲", "role_ids": []int{userRole.ID},
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
	resp = env.do(t, http.MethodPut, "/user/password", map[string]any{
		"id": guest.ID, "password": "654321",
	})
	assert.Equal(t, g.SUCCESS, resp.Code)
}
