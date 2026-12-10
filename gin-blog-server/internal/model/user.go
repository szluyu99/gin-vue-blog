package model

import (
	"errors"
	"regexp"
	"time"

	"gorm.io/gorm"
)

type UserInfo struct {
	Model
	Email    string `json:"email" gorm:"type:varchar(50)"`
	Nickname string `json:"nickname" gorm:"unique;type:varchar(30);not null"`
	Avatar   string `json:"avatar" gorm:"type:varchar(1024);not null"`
	Intro    string `json:"intro" gorm:"type:varchar(255)"`
	Website  string `json:"website" gorm:"type:varchar(255)"`
}

/*
前台公开展示的用户: 只有 id、昵称、头像、个人网站

评论、说说原来直接把预加载的 UserAuth 整个序列化给前台, 任何访客都能拿到
评论者的登录用户名、邮箱、最近登录 IP 和属地、最近登录时间, 说说则是博主本人的。
前台 VO 里用同名 json 字段 (外层优先于内嵌结构体) 盖掉它, 后台接口不受影响。
*/
type PublicUser struct {
	ID   int             `json:"id"`
	Info *PublicUserInfo `json:"info"`
}

type PublicUserInfo struct {
	Nickname string `json:"nickname"`
	Avatar   string `json:"avatar"`
	Website  string `json:"website"`
}

func NewPublicUser(u *UserAuth) *PublicUser {
	if u == nil {
		return nil
	}
	pu := &PublicUser{ID: u.ID}
	if u.UserInfo != nil {
		pu.Info = &PublicUserInfo{
			Nickname: u.UserInfo.Nickname,
			Avatar:   u.UserInfo.Avatar,
			Website:  u.UserInfo.Website,
		}
	}
	return pu
}

type UserInfoVO struct {
	UserInfo
	ArticleLikeSet []string `json:"article_like_set"`
	CommentLikeSet []string `json:"comment_like_set"`
}

func GetUserInfoById(db *gorm.DB, id int) (*UserInfo, error) {
	var userInfo UserInfo
	result := db.Model(&userInfo).Where("id", id).First(&userInfo)
	return &userInfo, result.Error
}

// 按用户名精确查询用户认证信息
//
// 这里必须是等值匹配: 原来写的 `username LIKE ?`, 虽然没拼 %,
// 但 MySQL 下 LIKE 的模式串里 `%` / `_` 仍然是通配符, 注册一个含 `_` 的
// 用户名(如 `admi_`)就能匹配到别人(`admin`), 登录时拿到的是别人的记录
func GetUserAuthInfoByName(db *gorm.DB, name string) (*UserAuth, error) {
	var userauth UserAuth

	result := db.Model(&userauth).Where("username = ?", name).First(&userauth)
	if result.Error != nil && errors.Is(result.Error, gorm.ErrRecordNotFound) {
		return nil, result.Error
	}

	return &userauth, result.Error
}

func GetUserList(db *gorm.DB, page, size int, loginType int8, nickname, username, email string) (list []UserAuth, total int64, err error) {
	if loginType != 0 {
		db = db.Where("login_type = ?", loginType)
	}

	if username != "" {
		db = db.Where("username LIKE ? ESCAPE '!'", containsLike(username))
	}
	// 邮箱是登录账号, 按邮箱找人和按用户名一样常用
	if email != "" {
		db = db.Where("user_info.email LIKE ? ESCAPE '!'", containsLike(email))
	}

	result := db.Model(&UserAuth{}).
		Joins("LEFT JOIN user_info ON user_info.id = user_auth.user_info_id").
		Where("user_info.nickname LIKE ? ESCAPE '!'", containsLike(nickname)).
		Preload("UserInfo").
		Preload("Roles").
		Count(&total).
		// join 之后 LIMIT/OFFSET 没有排序时, 行顺序由数据库决定:
		// 翻页会重复或漏掉用户。和其他分页列表一样按 id 倒序兜底
		Order("user_auth.id DESC").
		Scopes(Paginate(page, size)).
		Find(&list)

	return list, total, result.Error
}

var (
	ErrUserRoleRequired = errors.New("至少需要保留一个角色")
	ErrRoleNotFound     = errors.New("角色不存在")
)

// 更新用户昵称及角色信息。
// 昵称和角色在同一个事务里: 先删后插的中间状态不能让用户变成无角色,
// 角色 id 不合法时也不能先改了昵称再报错。
func UpdateUserNicknameAndRole(db *gorm.DB, authId int, nickname string, roleIds []int) error {
	// 空角色原来被静默忽略: 管理员在后台取消全部角色后保存, 提示成功但角色没变
	if len(roleIds) == 0 {
		return ErrUserRoleRequired
	}
	unique := dedupeIds(roleIds)

	return db.Transaction(func(tx *gorm.DB) error {
		userAuth, err := GetUserAuthInfoById(tx, authId)
		if err != nil {
			return err
		}

		// 先校验角色都存在, 否则删完旧关联插入失败, 用户会变成无角色
		var roleCount int64
		if err := tx.Model(&Role{}).Where("id IN ?", unique).Count(&roleCount).Error; err != nil {
			return err
		}
		if int(roleCount) != len(unique) {
			return ErrRoleNotFound
		}

		userInfo := UserInfo{
			Model:    Model{ID: userAuth.UserInfoId},
			Nickname: nickname,
		}
		if err := tx.Model(&userInfo).Updates(userInfo).Error; err != nil {
			return err
		}

		// 更新用户角色, 清空原本的 user_role 关系, 添加新的关系
		// 注意这里是 user_auth_id, 用 UserInfoId 会删掉别人的角色并留下自己的旧角色
		if err := tx.Where(UserAuthRole{UserAuthId: userAuth.ID}).Delete(UserAuthRole{}).Error; err != nil {
			return err
		}

		userRoles := make([]UserAuthRole, 0, len(unique))
		for _, id := range unique {
			userRoles = append(userRoles, UserAuthRole{
				RoleId:     id,
				UserAuthId: userAuth.ID,
			})
		}
		return tx.Create(&userRoles).Error
	})
}

func UpdateUserPassword(db *gorm.DB, id int, password string) error {
	userAuth := UserAuth{
		Model:    Model{ID: id},
		Password: password,
	}
	result := db.Model(&userAuth).Updates(userAuth)
	return result.Error
}

// RevokeTokens 让该用户已经签发的所有 JWT 失效。
//
// JWT 本身无状态, 改密码 / 退出登录 / 强制下线都没法直接作废已经发出去的 token。
// 这里把用户身上的 token_version +1, 中间件会拿 token 里的版本号和库里的比,
// 对不上就拒绝。改密码时尤其重要: 以前改了密码, 泄露出去的 token 还能用满 24 小时。
func RevokeTokens(db *gorm.DB, id int) error {
	return db.Model(&UserAuth{}).
		Where("id = ?", id).
		UpdateColumn("token_version", gorm.Expr("token_version + 1")).Error
}

// 更新用户资料
//
// 只更新传进来的非空字段: 原来是 Select("nickname","avatar","intro","website").Updates(...),
// 显式 Select 会把零值一起写库, 调用方漏传一个字段就等于把它清空
// (前台个人中心表单没同步时, 只改昵称提交会把头像/简介/网站全清掉)
// 注册时自动分配的昵称是「游客 + user_info.id」, 这种格式留给系统:
// 有人先把自己改成「游客123」, 第 123 个用户注册时就会撞唯一索引, 直接注册失败
var reservedNicknamePattern = regexp.MustCompile(`^游客\d+$`)

// 昵称是否是系统保留格式 (自己当前的昵称本来就是这个格式时, 调用方应放行)
func IsReservedNickname(nickname string) bool {
	return reservedNicknamePattern.MatchString(nickname)
}

// 昵称是否已被别的用户占用 (exceptInfoId 是自己的 user_info.id, 改回原昵称不算冲突)
func IsNicknameTaken(db *gorm.DB, nickname string, exceptInfoId int) (bool, error) {
	var count int64
	err := db.Model(&UserInfo{}).Where("nickname = ? AND id <> ?", nickname, exceptInfoId).Count(&count).Error
	return count > 0, err
}

type UserInfoUpdate struct {
	Nickname string
	Avatar   *string
	Intro    *string
	Website  *string
}

// 可选字段用指针区分「没传」和「传了空串」:
// nil 表示不修改, 指向 "" 表示用户主动清空。直接按空串跳过的话,
// 个人中心清空简介 / 个人网站会提示成功, 刷新后旧值又回来。
func UpdateUserInfo(db *gorm.DB, id int, upd UserInfoUpdate) error {
	updates := map[string]any{}
	if upd.Nickname != "" {
		updates["nickname"] = upd.Nickname
	}
	for column, value := range map[string]*string{
		"avatar":  upd.Avatar,
		"intro":   upd.Intro,
		"website": upd.Website,
	} {
		if value != nil {
			updates[column] = *value
		}
	}
	if len(updates) == 0 {
		return nil
	}

	result := db.Model(&UserInfo{Model: Model{ID: id}}).Updates(updates)
	return result.Error
}

func UpdateUserDisable(db *gorm.DB, id int, isDisable bool) error {
	// 用户可能已经被别的后台删了: 不先确认就会返回成功, 开关看着变了实际没改
	if err := EnsureExists(db, &UserAuth{}, id); err != nil {
		return err
	}
	userAuth := UserAuth{
		Model:     Model{ID: id},
		IsDisable: isDisable,
	}
	result := db.Model(&userAuth).Select("is_disable").Updates(&userAuth)
	return result.Error
}

// 更新用户登录信息
func UpdateUserLoginInfo(db *gorm.DB, id int, ipAddress, ipSource string) error {
	// 用 map 而不是结构体: 结构体 Updates 会跳过零值, IP 归属地解析不出来时
	// ip_source 保持上一次的旧值, 和刚更新的 ip_address 对不上
	result := db.Model(&UserAuth{}).Where("id = ?", id).Updates(map[string]any{
		"ip_address":      ipAddress,
		"ip_source":       ipSource,
		"last_login_time": time.Now(),
	})
	return result.Error
}
