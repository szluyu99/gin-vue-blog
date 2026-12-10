package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"gin-blog/internal/utils"
	"strconv"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// 注册时邮箱已存在, 由 handle 层翻译成对应的业务错误码
var ErrUsernameTaken = errors.New("该邮箱已经注册")

// 角色要授予的资源 / 菜单不存在: 关联表没有外键, 不校验就会写进查不到主人的关联行
var ErrGrantNotExist = errors.New("资源或菜单不存在")

// 登录方式: 目前只有邮箱账号 + 密码, 第三方登录还没接 (后台筛选按这个值查)
const LoginTypeEmail = 1

// 权限控制: 7 张表（4 模型 + 3 关联）

type UserAuth struct {
	Model
	Username      string     `gorm:"unique;type:varchar(50)" json:"username"`
	Password      string     `gorm:"type:varchar(100)" json:"-"`
	LoginType     int        `gorm:"type:tinyint(1);comment:登录类型" json:"login_type"`
	IpAddress     string     `gorm:"type:varchar(45);comment:登录IP地址" json:"ip_address"`
	IpSource      string     `gorm:"type:varchar(50);comment:IP来源" json:"ip_source"`
	LastLoginTime *time.Time `json:"last_login_time"`
	IsDisable     bool       `json:"is_disable"`
	IsSuper       bool       `json:"is_super"` // 超级管理员只能后台设置
	// 签发 token 时的版本号。改密码 / 退出登录 / 强制下线时 +1,
	// 旧的 token 版本对不上就失效 —— 以前 JWT 签发后无法撤销, 只能等它过期
	TokenVersion int `gorm:"not null;default:0" json:"-"`

	UserInfoId int       `json:"user_info_id"`
	UserInfo   *UserInfo `json:"info"`
	Roles      []*Role   `json:"roles" gorm:"many2many:user_auth_role"`
}

func (u *UserAuth) MarshalBinary() (data []byte, err error) {
	return json.Marshal(u)
}

type Role struct {
	Model
	Name      string `gorm:"unique" json:"name"`
	Label     string `gorm:"unique" json:"label"`
	IsDisable bool   `json:"is_disable"`

	Resources []Resource `json:"resources" gorm:"many2many:role_resource"`
	Menus     []Menu     `json:"menus" gorm:"many2many:role_menu"`
	Users     []UserAuth `json:"users" gorm:"many2many:user_auth_role"`
}

type Resource struct {
	Model
	Name      string `gorm:"unique;type:varchar(50)" json:"name"`
	ParentId  int    `json:"parent_id"`
	Url       string `gorm:"type:varchar(255);index:idx_resource_api,priority:1" json:"url"`
	Method    string `gorm:"type:varchar(10);index:idx_resource_api,priority:2" json:"request_method"`
	Anonymous bool   `json:"is_anonymous"`

	Roles []*Role `json:"roles" gorm:"many2many:role_resource"`
}

/*
菜单设计:

目录: catalogue === true
  - 如果是目录, 作为单独项, 不展开子菜单（例如 "首页", "个人中心"）
  - 如果不是目录, 且 parent_id 为 0, 则为一级菜单, 可展开子菜单（例如 "文章管理" 下有 "文章列表", "文章分类", "文章标签" 等子菜单）
  - 如果不是目录, 且 parent_id 不为 0, 则为二级菜单

隐藏: hidden
  - 隐藏则不显示在菜单栏中

外链: external, external_link
  - 如果是外链, 如果设置为外链, 则点击后会在新窗口打开
*/
type Menu struct {
	Model
	ParentId     int    `json:"parent_id"`
	Name         string `gorm:"uniqueIndex:idx_name_and_path;type:varchar(20)" json:"name"` // 菜单名称
	Path         string `gorm:"uniqueIndex:idx_name_and_path;type:varchar(50)" json:"path"` // 路由地址
	Component    string `gorm:"type:varchar(50)" json:"component"`                          // 组件路径
	Icon         string `gorm:"type:varchar(50)" json:"icon"`                               // 图标
	OrderNum     int8   `json:"order_num"`                                                  // 排序
	Redirect     string `gorm:"type:varchar(50)" json:"redirect"`                           // 重定向地址
	Catalogue    bool   `json:"is_catalogue"`                                               // 是否为目录
	Hidden       bool   `json:"is_hidden"`                                                  // 是否隐藏
	KeepAlive    bool   `json:"keep_alive"`                                                 // 是否缓存
	External     bool   `json:"is_external"`                                                // 是否外链
	ExternalLink string `gorm:"type:varchar(255)" json:"external_link"`                     // 外链地址

	Roles []*Role `json:"roles" gorm:"many2many:role_menu"`
}

type RoleResource struct {
	RoleId     int `json:"-" gorm:"primaryKey;uniqueIndex:idx_role_resource"`
	ResourceId int `json:"-" gorm:"primaryKey;uniqueIndex:idx_role_resource"`
}

type UserAuthRole struct {
	UserAuthId int `gorm:"primaryKey;uniqueIndex:idx_user_auth_role"`
	RoleId     int `gorm:"primaryKey;uniqueIndex:idx_user_auth_role"`
}

type RoleMenu struct {
	RoleId int `json:"-" gorm:"primaryKey;uniqueIndex:idx_role_menu"`
	MenuId int `json:"-" gorm:"primaryKey;uniqueIndex:idx_role_menu"`
}

type RoleVO struct {
	ID        int       `json:"id"`
	CreatedAt time.Time `json:"created_at"`
	Name      string    `json:"name"`
	Label     string    `json:"label"`
	IsDisable bool      `json:"is_disable"`
	// 当前登录账号是否在用这个角色 (超管不靠角色鉴权, 统一给 false)
	// 前端据此把自己的角色置灰, 避免误点后把自己锁在后台外面
	IsSelfRole  bool  `json:"is_self_role" gorm:"-"`
	ResourceIds []int `json:"resource_ids" gorm:"-"`
	MenuIds     []int `json:"menu_ids" gorm:"-"`
}

// Menu

func SaveOrUpdateMenu(db *gorm.DB, menu *Menu) error {
	var result *gorm.DB

	if menu.ID != 0 {
		// 菜单可能已经被别的后台删了: 不先确认就会返回成功, 改动却丢了
		if err := EnsureExists(db, &Menu{}, menu.ID); err != nil {
			return err
		}
		result = db.Model(menu).
			Select("name", "path", "component", "icon", "redirect", "parent_id", "order_num", "catalogue", "hidden", "keep_alive", "external", "external_link").
			Updates(menu)
	} else {
		// 请求体绑定的是完整的 model.Menu, 带 Roles 关联; GORM 的 Create 默认会
		// 连带保存关联, 等于允许「新增菜单」权限顺带创建角色 / 资源 / 用户绑定。
		// 菜单保存只写菜单自身, 关联一律走角色接口
		result = db.Omit(clause.Associations).Create(menu)
	}

	return result.Error
}

func GetMenuIdsByRoleId(db *gorm.DB, roleId int) (ids []int, err error) {
	result := db.Model(&RoleMenu{}).Where("role_id = ?", roleId).Pluck("menu_id", &ids)
	return ids, result.Error
}

func GetMenuById(db *gorm.DB, id int) (menu *Menu, err error) {
	result := db.First(&menu, id)
	return menu, result.Error
}

func CheckMenuInUse(db *gorm.DB, id int) (bool, error) {
	var count int64
	result := db.Model(&RoleMenu{}).Where("menu_id = ?", id).Count(&count)
	return count > 0, result.Error
}

func CheckMenuHasChild(db *gorm.DB, id int) (bool, error) {
	var count int64
	result := db.Model(&Menu{}).Where("parent_id = ?", id).Count(&count)
	return count > 0, result.Error
}

// 获取所有菜单列表（超级管理员用）
func GetAllMenuList(db *gorm.DB) (menu []Menu, err error) {
	result := db.Find(&menu)
	return menu, result.Error
}

// 根据 user_id 获取菜单列表
func GetMenuListByUserId(db *gorm.DB, id int) (menus []Menu, err error) {
	var userAuth UserAuth
	result := db.Where(&UserAuth{Model: Model{ID: id}}).
		Preload("Roles").Preload("Roles.Menus").
		First(&userAuth)

	if result.Error != nil {
		return nil, result.Error
	}

	set := make(map[int]Menu)
	for _, role := range userAuth.Roles {
		// 被禁用的角色不参与权限 (见 middleware.PermissionCheck), 菜单也不能再给:
		// 否则侧边栏有入口、点进去全部「权限不足」, 禁用角色只生效了一半
		if role.IsDisable {
			continue
		}
		for _, menu := range role.Menus {
			set[menu.ID] = menu
		}
	}

	// 历史数据里可能只存了子菜单: 侧边栏的树只从 parent_id = 0 开始渲染,
	// 缺父菜单时整条链都看不到, 这里把祖先补齐, 已有的角色不用重新保存
	if err := addMenuAncestors(db, set); err != nil {
		return nil, err
	}

	for _, menu := range set {
		menus = append(menus, menu)
	}

	return menus, nil
}

// 给角色已有的菜单补上所有祖先菜单, 原地修改 set
func addMenuAncestors(db *gorm.DB, set map[int]Menu) error {
	if len(set) == 0 {
		return nil
	}
	var all []Menu
	if err := db.Find(&all).Error; err != nil {
		return err
	}
	byID := make(map[int]Menu, len(all))
	for _, menu := range all {
		byID[menu.ID] = menu
	}
	for _, menu := range set {
		for pid := menu.ParentId; pid != 0; pid = byID[pid].ParentId {
			if _, ok := set[pid]; ok {
				break
			}
			parent, ok := byID[pid]
			if !ok {
				break
			}
			set[pid] = parent
		}
	}
	return nil
}

func GetMenuList(db *gorm.DB, keyword string) (list []Menu, total int64, err error) {
	db = db.Model(&Menu{})
	if keyword != "" {
		db = db.Where("name like ? ESCAPE '!'", containsLike(keyword))
	}
	result := db.Count(&total).Find(&list)
	if result.Error != nil {
		return list, total, result.Error
	}
	// 关键字命中子菜单时把父菜单一起返回: 后台按 parent_id == 0 建树,
	// 只给子菜单的话它挂不到任何父节点上, 搜「文章列表」会得到一张空表。
	// total 仍然是命中的行数, 不含补回来的祖先。
	if keyword != "" {
		list, err = withAncestors(db, &Menu{}, list, func(m Menu) (int, int) { return m.ID, m.ParentId })
	}
	return list, total, err
}

/*
给一批命中关键字的记录补上它们的祖先

树形列表(菜单 / 接口)返回的是树, 前端只从 parent_id == 0 的根开始往下挂。
关键字只过滤命中行时, 命中的子项因为父项不在结果里会被整棵丢掉。
这里按 parent_id 一路向上补齐; 只用于菜单 / 接口这种只有一两层的表,
循环次数就是层数。找不到的父 id(脏数据)直接停下, 不无限循环。
*/
func withAncestors[T any](db *gorm.DB, table *T, list []T, ids func(T) (int, int)) ([]T, error) {
	seen := make(map[int]bool, len(list))
	for _, item := range list {
		id, _ := ids(item)
		seen[id] = true
	}

	for {
		missing := make(map[int]bool)
		for _, item := range list {
			_, parentId := ids(item)
			if parentId != 0 && !seen[parentId] {
				missing[parentId] = true
			}
		}
		if len(missing) == 0 {
			return list, nil
		}

		parentIds := make([]int, 0, len(missing))
		for id := range missing {
			parentIds = append(parentIds, id)
		}

		var parents []T
		if err := db.Session(&gorm.Session{NewDB: true}).Model(table).
			Where("id in ?", parentIds).Find(&parents).Error; err != nil {
			return list, err
		}
		if len(parents) == 0 {
			return list, nil
		}
		for _, parent := range parents {
			id, _ := ids(parent)
			seen[id] = true
		}
		list = append(list, parents...)
	}
}

func DeleteMenu(db *gorm.DB, id int) error {
	result := db.Delete(&Menu{}, id)
	return result.Error
}

// Resource

func SaveOrUpdateResource(db *gorm.DB, id, pid int, name, url, method string) error {
	resource := Resource{
		Model:    Model{ID: id},
		Name:     name,
		Url:      url,
		Method:   method,
		ParentId: pid,
	}

	var result *gorm.DB
	if id != 0 {
		// 资源可能已经被别的后台删了: 不先确认就会返回成功, 改动却丢了
		if err := EnsureExists(db, &Resource{}, id); err != nil {
			return err
		}
		// parent_id=0 (挪到顶级) 和空的 url / method 都是合法值,
		// 不 Select 的话零值会被 Updates 跳过, 改不回去
		result = db.Model(&resource).Select("name", "url", "method", "parent_id").Updates(&resource)
	} else {
		result = db.Create(&resource)
		// TODO: ????
		// * 解决前端的 BUG: 级联选中某个父节点后, 新增的子节点默认会展示被选中, 实际上未被选中值
		// * 解决方案: 新增子节点后, 删除该节点对应的父节点与角色的关联关系
		// dao.Delete(model.RoleResource{}, "resource_id", data.ParentId)
	}
	return result.Error
}

func GetResourceIdsByRoleId(db *gorm.DB, roleId int) (ids []int, err error) {
	result := db.Model(&RoleResource{}).
		Where("role_id = ?", roleId).
		Pluck("resource_id", &ids)
	return ids, result.Error
}

func GetResourceList(db *gorm.DB, keyword string) (list []Resource, err error) {
	if keyword != "" {
		db = db.Where("name like ? ESCAPE '!'", containsLike(keyword))
	}

	result := db.Find(&list)
	if result.Error != nil || keyword == "" {
		return list, result.Error
	}
	// 和菜单一样: 只返回命中的子接口时, 建树的父模块不在结果里, 整棵会被丢掉
	return withAncestors(db, &Resource{}, list, func(r Resource) (int, int) { return r.ID, r.ParentId })
}

func GetResourceListByIds(db *gorm.DB, ids []int) (list []Resource, err error) {
	result := db.Where("id in ?", ids).Find(&list)
	return list, result.Error
}

// Role

func SaveOrUpdateRole(db *gorm.DB, id int, name, label string, isDisable bool) error {
	role := Role{
		Model:     Model{ID: id},
		Name:      name,
		Label:     label,
		IsDisable: isDisable,
	}

	var result *gorm.DB
	if id > 0 {
		result = db.Updates(&role)
	} else {
		result = db.Create(&role)
	}

	return result.Error
}

func GetRoleOption(db *gorm.DB) (list []OptionVO, err error) {
	result := db.Model(&Role{}).Select("id", "name").Find(&list)
	if result.Error != nil {
		return nil, result.Error
	}
	return list, nil
}

func GetRoleList(db *gorm.DB, num, size int, keyword string) (list []RoleVO, total int64, err error) {
	db = db.Model(&Role{})
	if keyword != "" {
		db = db.Where("name like ? ESCAPE '!'", containsLike(keyword))
	}
	db.Count(&total)
	result := db.Select("id", "name", "label", "created_at", "is_disable").
		Order("id").
		Scopes(Paginate(num, size)).
		Find(&list)
	if result.Error != nil {
		return nil, 0, result.Error
	}
	if err := fillRoleRelations(db.Session(&gorm.Session{NewDB: true}), list); err != nil {
		return nil, 0, err
	}
	return list, total, nil
}

/*
一次查出这一页角色关联的资源和菜单 id。

以前在 handler 里每个角色各查两次, 而且错误直接丢掉: 查失败时角色带着空权限返回,
后台编辑弹窗用它回填, 一保存 (UpdateRole 是整体替换) 就把权限清空了。
没有关联的返回 [] 而不是 null, 前端回填不用再兜底。
*/
func fillRoleRelations(db *gorm.DB, list []RoleVO) error {
	if len(list) == 0 {
		return nil
	}
	ids := make([]int, len(list))
	for i := range list {
		ids[i] = list[i].ID
	}

	var resources []RoleResource
	if err := db.Where("role_id IN ?", ids).Order("resource_id").Find(&resources).Error; err != nil {
		return err
	}
	var menus []RoleMenu
	if err := db.Where("role_id IN ?", ids).Order("menu_id").Find(&menus).Error; err != nil {
		return err
	}

	resMap := make(map[int][]int, len(list))
	for _, r := range resources {
		resMap[r.RoleId] = append(resMap[r.RoleId], r.ResourceId)
	}
	menuMap := make(map[int][]int, len(list))
	for _, m := range menus {
		menuMap[m.RoleId] = append(menuMap[m.RoleId], m.MenuId)
	}

	for i := range list {
		list[i].ResourceIds = resMap[list[i].ID]
		if list[i].ResourceIds == nil {
			list[i].ResourceIds = []int{}
		}
		list[i].MenuIds = menuMap[list[i].ID]
		if list[i].MenuIds == nil {
			list[i].MenuIds = []int{}
		}
	}
	return nil
}

func GetRoleIdsByUserId(db *gorm.DB, userAuthId int) (ids []int, err error) {
	// 查询里的 Model 只指定表, 结构体里的字段不会变成条件: 以前写成
	// Model(&UserAuthRole{UserAuthId: userAuthId}) 实际查出的是整张表,
	// 每个用户都拿到全部用户的角色 id (登录响应、角色「自己正在用」标记都会错)
	result := db.
		Model(&UserAuthRole{}).
		Where("user_auth_id = ?", userAuthId).
		Pluck("role_id", &ids)
	return ids, result.Error
}

// GetEnabledRoleIdsByUserId 只返回未禁用的角色
//
// 禁用的角色不参与鉴权, 它的资源与菜单也不应该算进「调用者能授出的权限」:
// 否则禁用只是把入口关掉, 管理员仍然能照着它的权限克隆出一个新角色。
func GetEnabledRoleIdsByUserId(db *gorm.DB, userAuthId int) (ids []int, err error) {
	result := db.
		Model(&UserAuthRole{}).
		Joins("JOIN role ON role.id = user_auth_role.role_id").
		Where("user_auth_role.user_auth_id = ? AND role.is_disable = ?", userAuthId, false).
		Pluck("user_auth_role.role_id", &ids)
	return ids, result.Error
}

func SaveRole(db *gorm.DB, name, label string, isDisable bool, resourceIds, menuIds []int) error {
	role := Role{
		Name:      name,
		Label:     label,
		IsDisable: isDisable,
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&role).Error; err != nil {
			return err
		}
		// 新建时以前会把 resourceIds / menuIds 丢掉, 新角色一个权限都没有
		return replaceRoleRelations(tx, role.ID, resourceIds, menuIds)
	})
}

func UpdateRole(db *gorm.DB, id int, name, label string, isDisable bool, resourceIds, menuIds []int) error {
	role := Role{
		Model:     Model{ID: id},
		Name:      name,
		Label:     label,
		IsDisable: isDisable,
	}

	return db.Transaction(func(tx *gorm.DB) error {
		// 角色可能已经被删了: 不先确认就只更新 0 行, 却照样给不存在的角色
		// 写 role_resource / role_menu 关联, 留下查不到主人的脏数据
		if err := EnsureExists(tx, &Role{}, role.ID); err != nil {
			return err
		}
		if err := tx.Model(&role).Select("name", "label", "is_disable").Updates(&role).Error; err != nil {
			return err
		}
		return replaceRoleRelations(tx, role.ID, resourceIds, menuIds)
	})
}

// 用给定的 id 列表整体替换角色的资源与菜单关联, 必须在事务里调用
func replaceRoleRelations(tx *gorm.DB, roleId int, resourceIds, menuIds []int) error {
	if err := tx.Delete(&RoleResource{}, "role_id = ?", roleId).Error; err != nil {
		return err
	}
	// 去重: 前端树形选择理论上不会重复, 但重复 id 会撞 role_resource 的联合主键
	resourceIds = dedupeIds(resourceIds)
	// 关联表没有外键: 不先确认存在性, 被删资源的 id 会被原样写进 role_resource,
	// 前端再把这条查不到主人的关联当成一项权限勾上
	if err := ensureIdsExist(tx, &Resource{}, resourceIds); err != nil {
		return err
	}
	if len(resourceIds) > 0 {
		rows := make([]RoleResource, 0, len(resourceIds))
		for _, rid := range resourceIds {
			rows = append(rows, RoleResource{RoleId: roleId, ResourceId: rid})
		}
		if err := tx.Create(&rows).Error; err != nil {
			return err
		}
	}

	if err := tx.Delete(&RoleMenu{}, "role_id = ?", roleId).Error; err != nil {
		return err
	}
	menuIds = dedupeIds(menuIds)
	if err := ensureIdsExist(tx, &Menu{}, menuIds); err != nil {
		return err
	}
	// 只勾选子菜单时补上祖先: 侧边栏的树只从 parent_id = 0 渲染, 缺父菜单时
	// 子菜单不会出现在导航里, 看起来像没授到权
	menuIds, err := expandMenuAncestorIds(tx, menuIds)
	if err != nil {
		return err
	}
	if len(menuIds) > 0 {
		rows := make([]RoleMenu, 0, len(menuIds))
		for _, mid := range menuIds {
			rows = append(rows, RoleMenu{RoleId: roleId, MenuId: mid})
		}
		if err := tx.Create(&rows).Error; err != nil {
			return err
		}
	}
	return nil
}

// 确认 ids 都能在表 model 里查到; 关联表没有外键, 这是插入前的最后一道检查
func ensureIdsExist(tx *gorm.DB, model any, ids []int) error {
	if len(ids) == 0 {
		return nil
	}
	var count int64
	if err := tx.Model(model).Where("id IN ?", ids).Count(&count).Error; err != nil {
		return err
	}
	if int(count) != len(ids) {
		return ErrGrantNotExist
	}
	return nil
}

// 去掉重复的 id, 保持原顺序
func dedupeIds(ids []int) []int {
	if len(ids) < 2 {
		return ids
	}
	seen := make(map[int]bool, len(ids))
	out := make([]int, 0, len(ids))
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

// 给菜单 id 列表补上所有祖先 id, 保持原顺序, 祖先追加在后面
func expandMenuAncestorIds(db *gorm.DB, ids []int) ([]int, error) {
	if len(ids) == 0 {
		return ids, nil
	}
	var menus []Menu
	if err := db.Select("id", "parent_id").Find(&menus).Error; err != nil {
		return nil, err
	}
	parents := make(map[int]int, len(menus))
	for _, menu := range menus {
		parents[menu.ID] = menu.ParentId
	}
	// seen 同时用来兜底异常数据: 父子关系若成环, 不会在这里无限循环
	seen := make(map[int]bool, len(ids))
	for _, id := range ids {
		seen[id] = true
	}
	out := append([]int(nil), ids...)
	for _, id := range ids {
		for pid := parents[id]; pid != 0 && !seen[pid]; pid = parents[pid] {
			seen[pid] = true
			out = append(out, pid)
		}
	}
	return out, nil
}

// 删除角色: 事务删除 role, role_resource, role_menu, user_auth_role
func DeleteRoles(db *gorm.DB, ids []int) error {
	return db.Transaction(func(tx *gorm.DB) error {

		result := tx.Delete(&Role{}, "id in ?", ids)
		if result.Error != nil {
			return result.Error
		}

		result = tx.Delete(&RoleResource{}, "role_id in ?", ids)
		if result.Error != nil {
			return result.Error
		}

		result = tx.Delete(&RoleMenu{}, "role_id in ?", ids)
		if result.Error != nil {
			return result.Error
		}

		// 用户-角色关联也要清: 留着孤儿行, 以后 id 被复用 (SQLite 会) 时
		// 新角色会凭空挂到老用户身上
		result = tx.Delete(&UserAuthRole{}, "role_id in ?", ids)
		if result.Error != nil {
			return result.Error
		}

		return nil
	})
}

// UserAuth

func GetUserAuthInfoById(db *gorm.DB, id int) (*UserAuth, error) {
	// 结构体主键为 0 时 GORM 会省略主键条件, First 拿回的是第一条记录:
	// 编辑 / 强制下线一个 id=0 的请求会落到第一个账号 (通常是超管) 身上
	if id <= 0 {
		return nil, gorm.ErrRecordNotFound
	}
	var userAuth = UserAuth{Model: Model{ID: id}}
	result := db.Model(&userAuth).
		Preload("Roles").Preload("UserInfo").
		First(&userAuth)
	if result.Error != nil {
		return nil, result.Error
	}
	return &userAuth, nil
}

// 新注册用户的默认头像: 原来是 bing 的一张外链图, 换成本仓库 images/ 下的图片
const DefaultAvatar = "https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images/config/user_avatar.webp"

// 新注册用户默认关联的角色。
//
// 这里以前写死 role_id = 2, 而 2 在种子数据里是 guest —— 一个拥有后台所有
// GET 权限的只读演示账号。等于任何人注册一下就能看后台的用户邮箱、登录日志、
// 草稿和私密文章。现在单独建一个没有任何后台资源的 user 角色, 按名字查。
const FrontUserRoleName = "user"

// 后台内置的全权角色: 种子数据里所有后台资源都授给它。
// 它和超管账号不是一回事, 但同样不该被普通管理员改权限 / 禁用 / 删除
const AdminRoleName = "admin"

// 注册新用户: 用户信息 + 账号 + 前台角色, 三步在一个事务里
//
// 三张表必须一起成功: 以前没有事务, 中途失败会留下孤儿 user_info,
// 或者一个没有任何角色的用户(能登录, 但 PermissionCheck 查不到角色)。
// 昵称也不再按 Count 生成, 并发注册会重名, 改用插入后拿到的自增 id。
func CreateNewUser(db *gorm.DB, username, password string) (*UserAuth, *UserInfo, *UserAuthRole, error) {
	pass, err := utils.BcryptHash(password)
	if err != nil {
		return nil, nil, nil, err
	}
	return CreateNewUserWithHash(db, username, pass)
}

// 用已经算好的 bcrypt 哈希建用户: 邮箱验证注册时 Redis 里只存哈希, 不存明文密码
func CreateNewUserWithHash(db *gorm.DB, username, pass string) (*UserAuth, *UserInfo, *UserAuthRole, error) {
	var err error

	userinfo := &UserInfo{
		Email:  username,
		Avatar: DefaultAvatar,
	}
	userauth := &UserAuth{}
	userRole := &UserAuthRole{}

	err = db.Transaction(func(tx *gorm.DB) error {
		// 邮箱验证链接是一次性的, 但同一个邮箱可能有多封未过期的邮件,
		// 这里再查一次, 避免两个链接都点导致建出两个账号
		var exist int64
		if err := tx.Model(&UserAuth{}).Where("username = ?", username).Count(&exist).Error; err != nil {
			return err
		}
		if exist > 0 {
			return ErrUsernameTaken
		}

		if err := tx.Create(userinfo).Error; err != nil {
			return err
		}
		// 拿到 id 之后再补昵称和简介, 保证唯一
		number := strconv.Itoa(userinfo.ID)
		userinfo.Nickname = "游客" + number
		userinfo.Intro = "我是这个程序的第" + number + "个用户"
		if err := tx.Model(userinfo).
			Select("nickname", "intro").Updates(userinfo).Error; err != nil {
			return err
		}

		userauth.Username = username
		userauth.Password = pass
		userauth.UserInfoId = userinfo.ID
		// 注册只支持邮箱, 登录方式落在库上, 后台用户列表的筛选才查得到
		userauth.LoginType = LoginTypeEmail
		if err := tx.Create(userauth).Error; err != nil {
			return err
		}

		// 前台用户角色: 不能按固定 id 查 —— id 取决于建库顺序, 而且以前那个 id 是 guest
		var role Role
		if err := tx.Where("name = ?", FrontUserRoleName).First(&role).Error; err != nil {
			return fmt.Errorf("前台用户角色 %q 不存在, 请先执行 generate-data: %w", FrontUserRoleName, err)
		}

		userRole.UserAuthId = userauth.ID
		userRole.RoleId = role.ID
		return tx.Create(userRole).Error
	})
	if err != nil {
		return nil, nil, nil, err
	}

	return userauth, userinfo, userRole, nil
}
