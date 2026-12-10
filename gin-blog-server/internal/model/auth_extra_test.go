package model

import (
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

func seedMenu(t *testing.T, db *gorm.DB, name, path string, parentId int) *Menu {
	t.Helper()
	menu := Menu{Name: name, Path: path, ParentId: parentId, Component: "Layout"}
	assert.Nil(t, SaveOrUpdateMenu(db, &menu))
	assert.NotZero(t, menu.ID)
	return &menu
}

func TestMenuCRUD(t *testing.T) {
	db := newModelDB(t)

	parent := seedMenu(t, db, "文章管理", "/article", 0)
	child := seedMenu(t, db, "文章列表", "/article/list", parent.ID)

	// id > 0 走更新
	parent.Name = "内容管理"
	assert.Nil(t, SaveOrUpdateMenu(db, parent))
	got, err := GetMenuById(db, parent.ID)
	assert.Nil(t, err)
	assert.Equal(t, "内容管理", got.Name)

	all, err := GetAllMenuList(db)
	assert.Nil(t, err)
	assert.Len(t, all, 2)

	list, total, err := GetMenuList(db, "文章")
	assert.Nil(t, err)
	// total 是命中关键字的行数; 返回列表补上了父菜单, 否则建树时子菜单会被丢掉
	assert.Equal(t, int64(1), total)
	assert.Len(t, list, 2)

	hasChild, err := CheckMenuHasChild(db, parent.ID)
	assert.Nil(t, err)
	assert.True(t, hasChild)

	inUse, err := CheckMenuInUse(db, child.ID)
	assert.Nil(t, err)
	assert.False(t, inUse)

	// 挂到角色下之后就算被使用
	role := Role{Name: "admin", Label: "管理员"}
	assert.Nil(t, db.Create(&role).Error)
	assert.Nil(t, db.Create(&RoleMenu{RoleId: role.ID, MenuId: child.ID}).Error)
	inUse, err = CheckMenuInUse(db, child.ID)
	assert.Nil(t, err)
	assert.True(t, inUse)

	ids, err := GetMenuIdsByRoleId(db, role.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{child.ID}, ids)

	assert.Nil(t, DeleteMenu(db, child.ID))
	_, total, _ = GetMenuList(db, "")
	assert.Equal(t, int64(1), total)
}

// 用户菜单来自其所有角色的并集, 多个角色共有的菜单只出现一次
func TestGetMenuListByUserIdDedup(t *testing.T) {
	db := newModelDB(t)
	home := seedMenu(t, db, "首页", "/home", 0)
	article := seedMenu(t, db, "文章", "/article", 0)

	role1 := Role{Name: "role1", Label: "角色1"}
	role2 := Role{Name: "role2", Label: "角色2"}
	assert.Nil(t, db.Create(&role1).Error)
	assert.Nil(t, db.Create(&role2).Error)
	// 两个角色都有首页, role2 额外有文章
	assert.Nil(t, db.Create(&RoleMenu{RoleId: role1.ID, MenuId: home.ID}).Error)
	assert.Nil(t, db.Create(&RoleMenu{RoleId: role2.ID, MenuId: home.ID}).Error)
	assert.Nil(t, db.Create(&RoleMenu{RoleId: role2.ID, MenuId: article.ID}).Error)

	user := UserAuth{Username: "test", Password: "x", UserInfo: &UserInfo{Nickname: "测试"}}
	assert.Nil(t, db.Create(&user).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: role1.ID}).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: role2.ID}).Error)

	menus, err := GetMenuListByUserId(db, user.ID)
	assert.Nil(t, err)
	assert.Len(t, menus, 2)
}

// 被禁用角色的菜单不再返回: 否则侧边栏有入口, 点进去全部「权限不足」
func TestGetMenuListByUserIdSkipsDisabledRoles(t *testing.T) {
	db := newModelDB(t)
	home := seedMenu(t, db, "首页", "/home", 0)
	article := seedMenu(t, db, "文章", "/article", 0)

	disabled := Role{Name: "disabled", Label: "禁用角色", IsDisable: true}
	enabled := Role{Name: "enabled", Label: "启用角色"}
	assert.Nil(t, db.Create(&disabled).Error)
	assert.Nil(t, db.Create(&enabled).Error)
	assert.Nil(t, db.Create(&RoleMenu{RoleId: disabled.ID, MenuId: home.ID}).Error)
	assert.Nil(t, db.Create(&RoleMenu{RoleId: enabled.ID, MenuId: article.ID}).Error)

	user := UserAuth{Username: "test", Password: "x", UserInfo: &UserInfo{Nickname: "测试"}}
	assert.Nil(t, db.Create(&user).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: disabled.ID}).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: enabled.ID}).Error)

	menus, err := GetMenuListByUserId(db, user.ID)
	assert.Nil(t, err)
	assert.Len(t, menus, 1)
	assert.Equal(t, "文章", menus[0].Name)
}

func TestResourceCRUD(t *testing.T) {
	db := newModelDB(t)

	assert.Nil(t, SaveOrUpdateResource(db, 0, 0, "文章模块", "", ""))
	list, err := GetResourceList(db, "")
	assert.Nil(t, err)
	assert.Len(t, list, 1)

	parent := list[0]
	assert.Nil(t, SaveOrUpdateResource(db, 0, parent.ID, "文章列表", "/article/list", "GET"))
	assert.Nil(t, SaveOrUpdateResource(db, 0, parent.ID, "文章保存", "/article", "POST"))

	list, err = GetResourceList(db, "文章列")
	assert.Nil(t, err)
	// 命中子接口时把父模块一起返回: 后台按 parent_id == 0 建树,
	// 只给子接口的话它挂不到任何父节点, 搜索结果是空表
	assert.Len(t, list, 2)
	var childId int
	for _, r := range list {
		if r.Url == "/article/list" {
			childId = r.ID
		}
	}
	assert.NotZero(t, childId)

	// id > 0 走更新
	assert.Nil(t, SaveOrUpdateResource(db, childId, parent.ID, "文章分页列表", "/article/list", "GET"))
	got, err := GetResourceById(db, childId)
	assert.Nil(t, err)
	assert.Equal(t, "文章分页列表", got.Name)

	hasChild, err := CheckResourceHasChild(db, parent.ID)
	assert.Nil(t, err)
	assert.True(t, hasChild)

	inUse, err := CheckResourceInUse(db, got.ID)
	assert.Nil(t, err)
	assert.False(t, inUse)
}

func TestRoleListAndOption(t *testing.T) {
	db := newModelDB(t)
	assert.Nil(t, SaveRole(db, "admin", "管理员", false, nil, nil))
	assert.Nil(t, SaveRole(db, "user", "普通用户", false, nil, nil))

	options, err := GetRoleOption(db)
	assert.Nil(t, err)
	assert.Len(t, options, 2)

	list, total, err := GetRoleList(db, 1, 10, "adm")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "admin", list[0].Name)

	// SaveOrUpdateRole: id > 0 时更新
	assert.Nil(t, SaveOrUpdateRole(db, list[0].ID, "admin", "超级管理员", true))
	list, _, _ = GetRoleList(db, 1, 10, "adm")
	assert.Equal(t, "超级管理员", list[0].Label)
	assert.True(t, list[0].IsDisable)
}

// 新建角色: 资源与菜单关联要一起写进去, 以前这两个参数被丢掉, 新角色一个权限都没有
func TestSaveRoleWithResourceAndMenu(t *testing.T) {
	db := newModelDB(t)
	res1, err := AddResource(db, "api_1", "/api_1", "GET", false)
	assert.Nil(t, err)
	res2, err := AddResource(db, "api_2", "/api_2", "POST", false)
	assert.Nil(t, err)
	menu := seedMenu(t, db, "首页", "/home", 0)

	assert.Nil(t, SaveRole(db, "admin", "管理员", false, []int{res1.ID, res2.ID}, []int{menu.ID}))

	list, _, err := GetRoleList(db, 1, 10, "admin")
	assert.Nil(t, err)
	assert.Len(t, list, 1)

	resourceIds, err := GetResourceIdsByRoleId(db, list[0].ID)
	assert.Nil(t, err)
	assert.ElementsMatch(t, []int{res1.ID, res2.ID}, resourceIds)

	menuIds, err := GetMenuIdsByRoleId(db, list[0].ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{menu.ID}, menuIds)
}

// 更新角色: 资源与菜单关联整体替换
func TestUpdateRoleWithResourceAndMenu(t *testing.T) {
	db := newModelDB(t)
	res1, err := AddResource(db, "api_1", "/api_1", "GET", false)
	assert.Nil(t, err)
	res2, err := AddResource(db, "api_2", "/api_2", "POST", false)
	assert.Nil(t, err)
	menu := seedMenu(t, db, "首页", "/home", 0)

	role, err := AddRoleWithResources(db, "admin", "管理员", []int{res1.ID})
	assert.Nil(t, err)

	assert.Nil(t, UpdateRole(db, role.ID, "admin", "超管", false, []int{res2.ID}, []int{menu.ID}))

	resourceIds, err := GetResourceIdsByRoleId(db, role.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{res2.ID}, resourceIds)

	menuIds, err := GetMenuIdsByRoleId(db, role.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{menu.ID}, menuIds)

	// 角色已经分配给用户, 删除后用户-角色关联不能留孤儿行
	user := UserAuth{Username: "role-user", Password: "x", UserInfo: &UserInfo{Nickname: "角色用户"}}
	assert.Nil(t, db.Create(&user).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: role.ID}).Error)

	// 删除角色会一并清掉关联
	assert.Nil(t, DeleteRoles(db, []int{role.ID}))
	resourceIds, _ = GetResourceIdsByRoleId(db, role.ID)
	assert.Empty(t, resourceIds)
	menuIds, _ = GetMenuIdsByRoleId(db, role.ID)
	assert.Empty(t, menuIds)
	var linkCount int64
	assert.Nil(t, db.Model(&UserAuthRole{}).Where("role_id = ?", role.ID).Count(&linkCount).Error)
	assert.Zero(t, linkCount, "用户-角色关联要一起删掉")
}

// 只勾选子菜单时要补上父菜单: 侧边栏只从 parent_id = 0 开始建树,
// 只存子菜单的角色登录后导航里一片空白
func TestSaveRoleExpandsMenuAncestors(t *testing.T) {
	db := newModelDB(t)
	parent := seedMenu(t, db, "文章管理", "/article", 0)
	child := seedMenu(t, db, "文章列表", "/article/list", parent.ID)

	assert.Nil(t, SaveRole(db, "editor", "编辑", false, nil, []int{child.ID}))

	var role Role
	assert.Nil(t, db.Where("name = ?", "editor").First(&role).Error)
	menuIds, err := GetMenuIdsByRoleId(db, role.ID)
	assert.Nil(t, err)
	assert.ElementsMatch(t, []int{child.ID, parent.ID}, menuIds)
}

// 修复前保存的关联里可能只有子菜单, 读取时也要补上祖先, 不用让管理员重新保存角色
func TestGetMenuListByUserIdAddsAncestors(t *testing.T) {
	db := newModelDB(t)
	parent := seedMenu(t, db, "文章管理", "/article", 0)
	child := seedMenu(t, db, "文章列表", "/article/list", parent.ID)

	role := Role{Name: "legacy", Label: "历史角色"}
	assert.Nil(t, db.Create(&role).Error)
	// 绕过 SaveRole 直接写关联, 模拟修复前保存的数据
	assert.Nil(t, db.Create(&RoleMenu{RoleId: role.ID, MenuId: child.ID}).Error)

	info := UserInfo{Nickname: "历史用户"}
	assert.Nil(t, db.Create(&info).Error)
	user := UserAuth{Username: "legacy-user", Password: "x", UserInfoId: info.ID}
	assert.Nil(t, db.Create(&user).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: role.ID}).Error)

	menus, err := GetMenuListByUserId(db, user.ID)
	assert.Nil(t, err)
	ids := make([]int, 0, len(menus))
	for _, menu := range menus {
		ids = append(ids, menu.ID)
	}
	assert.ElementsMatch(t, []int{child.ID, parent.ID}, ids)
}

// 父子关系异常成环时不能卡死: 补祖先时用 seen 兜底
func TestExpandMenuAncestorIdsHandlesCycle(t *testing.T) {
	db := newModelDB(t)
	a := seedMenu(t, db, "菜单A", "/a", 0)
	b := seedMenu(t, db, "菜单B", "/b", 0)
	assert.Nil(t, db.Model(a).Update("parent_id", b.ID).Error)
	assert.Nil(t, db.Model(b).Update("parent_id", a.ID).Error)

	ids, err := expandMenuAncestorIds(db, []int{a.ID})
	assert.Nil(t, err)
	assert.ElementsMatch(t, []int{a.ID, b.ID}, ids)
}

func TestCreateNewUser(t *testing.T) {
	db := newModelDB(t)
	// 注册的用户默认挂到 id 为 2 的角色上, 先把角色造出来
	assert.Nil(t, SaveRole(db, "admin", "管理员", false, nil, nil))
	assert.Nil(t, SaveRole(db, "user", "普通用户", false, nil, nil))

	auth, info, userRole, err := CreateNewUser(db, "newbie", "123456")
	assert.Nil(t, err)
	assert.NotZero(t, auth.ID)
	assert.NotZero(t, info.ID)
	assert.Equal(t, auth.ID, userRole.UserAuthId)

	got, err := GetUserAuthInfoByName(db, "newbie")
	assert.Nil(t, err)
	assert.Equal(t, auth.ID, got.ID)
	// 注册只支持邮箱, 登录方式要落库, 后台按邮箱筛选才查得到
	assert.Equal(t, LoginTypeEmail, got.LoginType)

	gotInfo, err := GetUserInfoById(db, info.ID)
	assert.Nil(t, err)
	assert.Equal(t, info.Nickname, gotInfo.Nickname)
	// 昵称按 user_info 的自增 id 生成, 不是按当前行数
	assert.Equal(t, "游客"+strconv.Itoa(info.ID), gotInfo.Nickname)
	assert.NotEmpty(t, gotInfo.Intro)
}

// 同一个邮箱不能注册两次: 同时存在多封未过期的验证邮件时, 两个链接都点也只能建一个账号
func TestCreateNewUserRejectsDuplicate(t *testing.T) {
	db := newModelDB(t)
	assert.Nil(t, SaveRole(db, "admin", "管理员", false, nil, nil))
	assert.Nil(t, SaveRole(db, "user", "普通用户", false, nil, nil))

	_, _, _, err := CreateNewUser(db, "dup@qq.com", "123456")
	assert.Nil(t, err)

	_, _, _, err = CreateNewUser(db, "dup@qq.com", "123456")
	assert.ErrorIs(t, err, ErrUsernameTaken)

	// 失败的那次不能留下任何残留
	var authCount, infoCount, roleCount int64
	assert.Nil(t, db.Model(&UserAuth{}).Count(&authCount).Error)
	assert.Nil(t, db.Model(&UserInfo{}).Count(&infoCount).Error)
	assert.Nil(t, db.Model(&UserAuthRole{}).Count(&roleCount).Error)
	assert.Equal(t, int64(1), authCount)
	assert.Equal(t, int64(1), infoCount, "不能留下孤儿 user_info")
	assert.Equal(t, int64(1), roleCount)
}

// 建用户中途失败要整体回滚, 不能留下没有角色的用户或孤儿 user_info
func TestCreateNewUserRollsBackOnFailure(t *testing.T) {
	db := newModelDB(t)
	// 故意不建角色表以外的东西: 把 user_auth_role 表删掉, 让第三步插入失败
	assert.Nil(t, db.Migrator().DropTable(&UserAuthRole{}))

	_, _, _, err := CreateNewUser(db, "rollback@qq.com", "123456")
	assert.NotNil(t, err)

	var authCount, infoCount int64
	assert.Nil(t, db.Model(&UserAuth{}).Count(&authCount).Error)
	assert.Nil(t, db.Model(&UserInfo{}).Count(&infoCount).Error)
	assert.Zero(t, authCount, "user_auth 要回滚")
	assert.Zero(t, infoCount, "user_info 要回滚")
}

func TestUserListAndUpdate(t *testing.T) {
	db := newModelDB(t)
	assert.Nil(t, SaveRole(db, "admin", "管理员", false, nil, nil))
	assert.Nil(t, SaveRole(db, "user", "普通用户", false, nil, nil))

	u1 := UserAuth{Username: "zhangsan", Password: "x", LoginType: 1, UserInfo: &UserInfo{Nickname: "张三", Email: "zhang@example.com"}}
	u2 := UserAuth{Username: "lisi", Password: "x", LoginType: 2, UserInfo: &UserInfo{Nickname: "李四", Email: "li@example.com"}}
	assert.Nil(t, db.Create(&u1).Error)
	assert.Nil(t, db.Create(&u2).Error)

	// 分页列表按 id 倒序: join 后没有 ORDER BY, LIMIT/OFFSET 的顺序不保证,
	// 翻页会重复或漏用户
	list, _, err := GetUserList(db, 1, 10, 0, "", "", "")
	assert.Nil(t, err)
	assert.Len(t, list, 2)
	assert.Greater(t, list[0].ID, list[1].ID, "应按 id 倒序")

	// 按用户名 / 昵称 / 登录方式过滤
	_, total, err := GetUserList(db, 1, 10, 0, "", "zhang", "")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)

	_, total, err = GetUserList(db, 1, 10, 0, "李", "", "")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)

	_, total, err = GetUserList(db, 1, 10, 2, "", "", "")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)

	// 按邮箱过滤: 前缀 / 域名都能命中
	_, total, err = GetUserList(db, 1, 10, 0, "", "", "zhang@")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	_, total, err = GetUserList(db, 1, 10, 0, "", "", "example.com")
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)

	avatar, intro, website := "avatar", "简介", "https://test.com"
	assert.Nil(t, UpdateUserInfo(db, u1.UserInfoId, UserInfoUpdate{
		Nickname: "张三丰", Avatar: &avatar, Intro: &intro, Website: &website,
	}))
	info, err := GetUserInfoById(db, u1.UserInfoId)
	assert.Nil(t, err)
	assert.Equal(t, "张三丰", info.Nickname)
	assert.Equal(t, "https://test.com", info.Website)

	assert.Nil(t, UpdateUserPassword(db, u1.ID, "new-password"))
	assert.Nil(t, UpdateUserDisable(db, u1.ID, true))
	assert.Nil(t, UpdateUserLoginInfo(db, u1.ID, "127.0.0.1", "内网IP"))

	got, err := GetUserAuthInfoById(db, u1.ID)
	assert.Nil(t, err)
	assert.Equal(t, "new-password", got.Password)
	assert.True(t, got.IsDisable)
	assert.Equal(t, "127.0.0.1", got.IpAddress)
	assert.NotNil(t, got.LastLoginTime)
}

// 更新昵称与角色: 角色关联要整体替换, 不能残留旧角色
func TestUpdateUserNicknameAndRole(t *testing.T) {
	db := newModelDB(t)
	role1 := Role{Name: "role1", Label: "角色1"}
	role2 := Role{Name: "role2", Label: "角色2"}
	assert.Nil(t, db.Create(&role1).Error)
	assert.Nil(t, db.Create(&role2).Error)

	// 先占掉一个 user_info id, 让 user_auth.id 和 user_auth.user_info_id 不相等,
	// 否则用错主键的 bug 会被巧合掩盖
	assert.Nil(t, db.Create(&UserInfo{Nickname: "占位"}).Error)

	user := UserAuth{Username: "test", Password: "x", UserInfo: &UserInfo{Nickname: "测试"}}
	assert.Nil(t, db.Create(&user).Error)
	assert.NotEqual(t, user.ID, user.UserInfoId)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: role1.ID}).Error)

	assert.Nil(t, UpdateUserNicknameAndRole(db, user.ID, "新昵称", []int{role2.ID}))

	info, err := GetUserInfoById(db, user.UserInfoId)
	assert.Nil(t, err)
	assert.Equal(t, "新昵称", info.Nickname)

	roleIds, err := GetRoleIdsByUserId(db, user.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{role2.ID}, roleIds, "旧角色应该被清掉")

	// 重复的角色 id 要先去掉, 否则撞 user_auth_role 的联合主键
	assert.Nil(t, UpdateUserNicknameAndRole(db, user.ID, "新昵称", []int{role1.ID, role1.ID}))
	roleIds, err = GetRoleIdsByUserId(db, user.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{role1.ID}, roleIds)
}

// 角色的资源 / 菜单关联里有重复 id 时不能撞联合主键
func TestRoleRelationsDedupeIds(t *testing.T) {
	db := newModelDB(t)
	res, err := AddResource(db, "api_dup", "/api_dup", "GET", false)
	assert.Nil(t, err)
	menu := seedMenu(t, db, "重复菜单", "/menu_dup", 0)

	role, err := AddRoleWithResources(db, "dup", "重复", []int{res.ID, res.ID})
	assert.Nil(t, err)

	var count int64
	assert.Nil(t, db.Model(&RoleResource{}).Where("role_id = ?", role.ID).Count(&count).Error)
	assert.Equal(t, int64(1), count)

	assert.Nil(t, UpdateRole(db, role.ID, "dup", "重复", false,
		[]int{res.ID, res.ID}, []int{menu.ID, menu.ID}))
	assert.Nil(t, db.Model(&RoleResource{}).Where("role_id = ?", role.ID).Count(&count).Error)
	assert.Equal(t, int64(1), count)
	assert.Nil(t, db.Model(&RoleMenu{}).Where("role_id = ?", role.ID).Count(&count).Error)
	assert.Equal(t, int64(1), count)
}

func TestUserAuthMarshalBinary(t *testing.T) {
	user := UserAuth{Username: "test", Password: "secret"}

	data, err := user.MarshalBinary()
	assert.Nil(t, err)
	assert.Contains(t, string(data), "test")
	// 密码是 json:"-", 不能被序列化进 Redis
	assert.NotContains(t, string(data), "secret")
}

// 角色更新要和昵称同一个事务: 空角色 / 不存在的角色不能让用户先被改名或变成无角色
func TestUpdateUserNicknameAndRoleRollsBack(t *testing.T) {
	db := newModelDB(t)
	role1 := Role{Name: "role1", Label: "角色1"}
	assert.Nil(t, db.Create(&role1).Error)

	assert.Nil(t, db.Create(&UserInfo{Nickname: "占位"}).Error)
	user := UserAuth{Username: "test", Password: "x", UserInfo: &UserInfo{Nickname: "测试"}}
	assert.Nil(t, db.Create(&user).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: user.ID, RoleId: role1.ID}).Error)

	err := UpdateUserNicknameAndRole(db, user.ID, "新昵称", nil)
	assert.ErrorIs(t, err, ErrUserRoleRequired)

	err = UpdateUserNicknameAndRole(db, user.ID, "新昵称", []int{role1.ID, 999999})
	assert.ErrorIs(t, err, ErrRoleNotFound)

	info, err := GetUserInfoById(db, user.UserInfoId)
	assert.Nil(t, err)
	assert.Equal(t, "测试", info.Nickname, "失败时昵称不能已经改掉")

	roleIds, err := GetRoleIdsByUserId(db, user.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{role1.ID}, roleIds, "失败时原角色不能丢")
}

// 存量账号回填登录方式: 早期版本从没写过 login_type, 邮箱账号全是 0,
// 后台「登录方式」筛选查不到他们; admin 这类手写用户名保持 0
func TestMakeMigrateBackfillsLoginType(t *testing.T) {
	db := newModelDB(t)

	email := UserAuth{Username: "old@example.com", Password: "x", UserInfo: &UserInfo{Nickname: "老用户"}}
	admin := UserAuth{Username: "admin", Password: "x", UserInfo: &UserInfo{Nickname: "管理员"}}
	assert.Nil(t, db.Create(&email).Error)
	assert.Nil(t, db.Create(&admin).Error)

	assert.Nil(t, MakeMigrate(db))

	var gotEmail, gotAdmin UserAuth
	assert.Nil(t, db.First(&gotEmail, email.ID).Error)
	assert.Nil(t, db.First(&gotAdmin, admin.ID).Error)
	assert.Equal(t, LoginTypeEmail, gotEmail.LoginType)
	assert.Zero(t, gotAdmin.LoginType)
}

// 只返回该用户自己的角色: 以前查询里写成 Model(&UserAuthRole{UserAuthId: id}),
// 结构体字段不会变成 WHERE, 实际把整张 user_auth_role 的 role_id 都返回了
func TestGetRoleIdsByUserIdOnlyOwn(t *testing.T) {
	db := newModelDB(t)

	r1 := Role{Name: "role-1", Label: "角色1"}
	r2 := Role{Name: "role-2", Label: "角色2"}
	assert.Nil(t, db.Create(&r1).Error)
	assert.Nil(t, db.Create(&r2).Error)

	u1 := UserAuth{Username: "u1", Password: "x"}
	u2 := UserAuth{Username: "u2", Password: "x"}
	assert.Nil(t, db.Create(&u1).Error)
	assert.Nil(t, db.Create(&u2).Error)

	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: u1.ID, RoleId: r1.ID}).Error)
	assert.Nil(t, db.Create(&UserAuthRole{UserAuthId: u2.ID, RoleId: r2.ID}).Error)

	ids, err := GetRoleIdsByUserId(db, u1.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{r1.ID}, ids)

	ids, err = GetRoleIdsByUserId(db, u2.ID)
	assert.Nil(t, err)
	assert.Equal(t, []int{r2.ID}, ids)

	ids, err = GetRoleIdsByUserId(db, 9999)
	assert.Nil(t, err)
	assert.Empty(t, ids)
}

// IP 归属地解析不出来时 (ip 库没加载 / 内网地址不在库里) ip_source 是空串:
// 结构体 Updates 会跳过零值, 保留上一次的旧归属地, 和刚更新的 ip_address 对不上
func TestUpdateUserLoginInfoClearsStaleIpSource(t *testing.T) {
	db := newModelDB(t)
	u := UserAuth{Username: "a@b.com", Password: "x"}
	assert.Nil(t, db.Create(&u).Error)

	assert.Nil(t, UpdateUserLoginInfo(db, u.ID, "1.2.3.4", "江苏省苏州市 电信"))
	assert.Nil(t, UpdateUserLoginInfo(db, u.ID, "5.6.7.8", ""))

	got, err := GetUserAuthInfoById(db, u.ID)
	assert.Nil(t, err)
	assert.Equal(t, "5.6.7.8", got.IpAddress)
	assert.Equal(t, "", got.IpSource)
}
