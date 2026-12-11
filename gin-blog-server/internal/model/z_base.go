package model

import (
	"math"
	"time"

	"gorm.io/gorm"
)

// 迁移数据表，在没有数据表结构变更时候，建议注释不执行
// 只支持创建表、增加表中没有的字段和索引
// 为了保护数据，并不支持改变已有的字段类型或删除未被使用的字段
func MakeMigrate(db *gorm.DB) error {
	// 设置表关联
	db.SetupJoinTable(&Role{}, "Menus", &RoleMenu{})
	db.SetupJoinTable(&Role{}, "Resources", &RoleResource{})
	db.SetupJoinTable(&Role{}, "Users", &UserAuthRole{})
	db.SetupJoinTable(&UserAuth{}, "Roles", &UserAuthRole{})

	if err := db.AutoMigrate(
		&Article{},         // 文章
		&ArticleRevision{}, // 文章修订历史
		&Category{},        // 分类
		&Tag{},             // 标签
		&ArticleTag{},      // 文章-标签 关联 (表由 many2many 建好, 这里补 article_id 索引)
		&ArticleFavorite{}, // 文章收藏 (用户 × 文章)
		&Comment{},         // 评论
		&Talk{},            // 说说
		&Message{},         // 消息
		&FriendLink{},      // 友链
		&Page{},            // 页面
		&Config{},          // 网站设置
		&OperationLog{},    // 操作日志
		&LoginLog{},        // 登录日志
		&ErrorLog{},        // 前端错误日志
		&Notification{},    // 站内通知
		&Upload{},          // 上传记录(后台媒体库)
		&AlbumPhoto{},      // 相册(从媒体库挑出的照片)
		&AlbumCollection{}, // 相册合集
		&UserInfo{},        // 用户信息

		&CounterSnapshot{}, // Redis 计数的落库备份

		&UserAuth{},     // 用户验证
		&Role{},         // 角色
		&Menu{},         // 菜单
		&Resource{},     // 资源（接口）
		&RoleMenu{},     // 角色-菜单 关联
		&RoleResource{}, // 角色-资源 关联
		&UserAuthRole{}, // 用户-角色 关联
	); err != nil {
		return err
	}

	// 旧版 WordPress 导入用 UTC 写 created_at, 和本地创建的带偏移时间混在
	// 同一个文本列里; SQLite 的排序 / 日期筛选都是按字符串比较, 会错序。
	// 迁移时统一转成本地偏移, 只影响 SQLite, MySQL 不动
	if err := normalizeSQLiteArticleTimes(db); err != nil {
		return err
	}

	return backfillLoginType(db)
}

/*
回填登录方式

早期版本从来没写过 user_auth.login_type, 存量账号全是 0, 后台用户列表的
「登录方式」列只能显示未知, 按邮箱筛选也查不到任何人。

注册只支持邮箱, 所以用户名里带 @ 的就是邮箱账号; 管理员 / 演示账号是
手写的用户名, 保持 0 不动。每轮启动都跑一次, 幂等。
*/
func backfillLoginType(db *gorm.DB) error {
	return db.Model(&UserAuth{}).
		Where("username LIKE ? AND (login_type IS NULL OR login_type = 0)", "%@%").
		Update("login_type", LoginTypeEmail).Error
}

// 通用模型

type Model struct {
	ID        int       `gorm:"primary_key;auto_increment" json:"id"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type OptionVO struct {
	ID   int    `json:"value"`
	Name string `json:"label"`
}

// Gorm Scopes

// PageSizeAll 表示不分页, 一次取全部。
// 前台的标签/分类/友链/留言列表就是全量返回, 以前传 size=1000 会被下面的 100 上限截断,
// 超出的数据在前台直接消失。只允许服务端代码使用这个值, 不要让它从请求参数进来。
const PageSizeAll = -1

// NormalizePage 把非法页码收成第 1 页
func NormalizePage(page int) int {
	if page <= 0 {
		return 1
	}
	return page
}

// NormalizeSize 把缺省 / 越界的每页条数收成实际使用的值
func NormalizeSize(size int) int {
	switch {
	case size > 100:
		return 100
	case size <= 0:
		return 10
	}
	return size
}

// 分页
func Paginate(page, size int) func(db *gorm.DB) *gorm.DB {
	return func(db *gorm.DB) *gorm.DB {
		if size == PageSizeAll {
			return db
		}
		page = NormalizePage(page)
		size = NormalizeSize(size)

		return db.Offset(PageOffset(page, size)).Limit(size)
	}
}

// PageOffset 计算分页 offset。
// page 传得极大时 (page-1)*size 会溢出成负数, GORM 只在 offset > 0 时才输出
// OFFSET, 于是反而返回第 1 页。先比再乘, 并把 offset 收在 int32 上限内:
// 超出部分数据库本来也查不到数据, 返回空页, 而不是错误的第一页。
func PageOffset(page, size int) int {
	if page <= 1 || size <= 0 {
		return 0
	}
	if int64(page-1) > math.MaxInt32/int64(size) {
		return math.MaxInt32
	}
	return (page - 1) * size
}

// 通用 CRUD

// 创建数据(可以创建[单条]数据, 也可[批量]创建)
func Create[T any](db *gorm.DB, data *T) (*T, error) {
	result := db.Create(data)
	if result.Error != nil {
		return nil, result.Error
	}
	return data, nil
}

// [单条]数据查询
func Get[T any](db *gorm.DB, data *T, query string, args ...any) (*T, error) {
	result := db.Where(query, args...).First(data)
	if result.Error != nil {
		return nil, result.Error
	}
	return data, nil
}

// [单行]更新: 传入对应结构体[传递主键用] 和 带有对应更新字段值的[结构体]，结构体不更新零值
func Update[T any](db *gorm.DB, data T, slt ...string) error {
	db = db.Model(&data)
	if len(slt) > 0 {
		db = db.Select(slt)
	}
	result := db.Updates(&data)
	if result.Error != nil {
		return result.Error
	}
	return nil
}

// [批量]更新: map 的字段就是要更新的字段 (map 可以更新零值), 通过条件可以实现[单行]更新
func UpdatesMap[T any](db *gorm.DB, data *T, maps map[string]any, query string, args ...any) error {
	result := db.Model(data).Where(query, args...).Updates(maps)
	if result.Error != nil {
		return result.Error
	}
	return nil
}

// [批量]更新: 结构体的属性就是要更新的字段 (结构体不更新零值), 通过条件可以实现[单行]更新
func Updates[T any](db *gorm.DB, data T, query string, args ...any) error {
	result := db.Model(&data).Where(query, args...).Updates(&data)
	if result.Error != nil {
		return result.Error
	}
	return nil
}

// 数据列表
func List[T any](db *gorm.DB, data T, slt, order, query string, args ...any) (T, error) {
	db = db.Model(data).Select(slt).Order(order)
	if query != "" {
		db = db.Where(query, args...)
	}
	result := db.Find(&data)
	if result.Error != nil {
		return data, result.Error
	}
	return data, nil
}

// [批量]删除数据, 通过条件控制可以删除单条数据
func Delete[T any](db *gorm.DB, data T, query string, args ...any) error {
	result := db.Where(query, args...).Delete(&data)
	if result.Error != nil {
		return result.Error
	}
	return nil
}

// 统计数量
func Count[T any](db *gorm.DB, data *T, where ...any) (int, error) {
	var total int64
	db = db.Model(data)
	if len(where) > 0 {
		db = db.Where(where[0], where[1:]...)
	}
	result := db.Count(&total)
	if result.Error != nil {
		return 0, result.Error
	}
	return int(total), nil
}

// EnsureExists 编辑前确认目标记录还在。
// Updates 影响 0 行时分不清「记录不存在」和「值没变化」, 不先查一次的话,
// 改一个已经删掉的 id 会返回成功和一份并不存在的数据 (以及挂在它下面的关联行)。
// 负数 id 同样返回 ErrRecordNotFound: 它没有对应的记录, 也不该被当成新建。
func EnsureExists(db *gorm.DB, dest any, id int) error {
	if id <= 0 {
		return gorm.ErrRecordNotFound
	}
	var count int64
	if err := db.Model(dest).Where("id = ?", id).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
