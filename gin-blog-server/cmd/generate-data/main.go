package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	ginblog "gin-blog/internal"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"log/slog"
	"os"
	"strings"
	"time"

	"gorm.io/gorm"
)

// 种子数据里的图片: 原来指向 cdn.hahacode.cn, 该图床已经失效(连接超时),
// 换成本仓库 images/ 目录下的图片, 由 GitHub 直接提供
const imgBase = "https://raw.githubusercontent.com/szluyu99/gin-vue-blog/main/images"

func main() {
	configPath := flag.String("c", "../../config.yml", "配置文件路径")
	typeName := flag.String("t", "all", "要初始化的数据类型: config | auth | page | demo | all")
	// 从 cmd/generate-data 目录运行时, sqlite 文件在上一级(与 server 的工作目录 cmd/ 一致);
	// 容器里二进制和配置文件同级, 需要显式关掉
	sqliteParent := flag.Bool("sqlite-parent", true, "sqlite 数据库文件是否在上级目录")
	flag.Parse()

	// 根据命令行参数读取配置文件, 其他变量的初始化依赖于配置文件对象
	conf := g.ReadConfig(*configPath)

	if *sqliteParent {
		conf.SQLite.Dsn = "../" + conf.SQLite.Dsn
	}
	conf.Server.DbLogMode = "silent"

	db := ginblog.InitDatabase(conf)
	release := conf.Server.Mode == "release"

	switch *typeName {
	case "config":
		generateDefaultConfigs(db)
	case "auth":
		generateDefaultAuths(db, release)
	case "page":
		generateDefaultPages(db)
	case "demo":
		generateDemoContent(db)
	case "all":
		fallthrough
	default:
		generateDefaultConfigs(db)
		generateDefaultPages(db)
		generateDefaultAuths(db, release)
	}
}

// 生成样例内容: 分类, 标签, 文章, 评论, 留言, 友链, 说说
//
// 只在库里一篇文章都没有时才灌, 所以可以重复执行。
// 内容数据只是本地测试用, 不放进 all 里, 需要时显式 -t demo。
func generateDemoContent(db *gorm.DB) {
	slog.Info("-----初始化样例内容 start-----")
	if err := model.SeedDemoContent(db); err != nil {
		slog.Error("样例内容初始化失败: " + err.Error())
	}
	slog.Info("-----初始化样例内容 end-----")
}

// 生成验证相关信息: 角色, 用户, 资源, 菜单
//
// 每次启动都对账资源/菜单/角色关联(代码改了要同步到库里),
// 但默认用户只在空库时创建一次 —— 以前每次启动都重建, 管理员删掉的账号会自己回来。
func generateDefaultAuths(db *gorm.DB, release bool) {
	firstInit := isFirstInit(db)
	generateDefaultRolesAndUsers(db, release, firstInit)
	generateDefaultResources(db, firstInit)
	generateDefaultMenus(db, firstInit)

	// 老库里 article.user_id 可能存的是 user_info.id, 顺手修一下
	if n, err := model.ReconcileArticleAuthorIds(db); err != nil {
		slog.Error("修复文章作者 ID 失败" + err.Error())
	} else if n > 0 {
		slog.Info(fmt.Sprintf("修复了 %d 篇文章的作者 ID (user_info.id -> user_auth.id)", n))
	}
}

// 用户表为空才算第一次初始化。不能用角色表判断: 角色在每次启动时都会对账。
func isFirstInit(db *gorm.DB) bool {
	var count int64
	if err := db.Model(&model.UserAuth{}).Count(&count).Error; err != nil {
		slog.Error("查询用户数量失败", "err", err)
		// 查不出来时按"不是第一次"处理: 宁可少建几个演示账号, 也不要覆盖现网数据
		return false
	}
	return count == 0
}

// 生成默认的页面
//
// 只在页面表为空时灌一次: docker-entrypoint.sh 每次启动都会执行, 以前逐条
// Create 会把管理员删掉的页面重建回来、改名后再插回一条旧的。页面是内容数据,
// 和资源/菜单这些「以代码为准」的配置不同, 不应该被启动流程覆盖。
func generateDefaultPages(db *gorm.DB) {
	slog.Info("-----初始化博客页面 start-----")

	var count int64
	if err := db.Model(&model.Page{}).Count(&count).Error; err != nil {
		slog.Error("查询页面数量失败: " + err.Error())
		return
	}
	if count > 0 {
		slog.Debug("页面数据已经存在, 跳过默认页面初始化")
		return
	}

	pages := []model.Page{
		{Name: "首页", Label: "home", Cover: imgBase + "/page/home.webp"},
		{Name: "归档", Label: "archive", Cover: imgBase + "/page/archive.png"},
		{Name: "分类", Label: "category", Cover: imgBase + "/page/category.webp"},
		{Name: "标签", Label: "tag", Cover: imgBase + "/page/tag.webp"},
		{Name: "专栏", Label: "series", Cover: imgBase + "/page/category.webp"},
		{Name: "友链", Label: "link", Cover: imgBase + "/page/link.webp"},
		{Name: "关于", Label: "about", Cover: imgBase + "/page/about.webp"},
		{Name: "留言", Label: "message", Cover: imgBase + "/page/message.webp"},
		{Name: "个人中心", Label: "user", Cover: imgBase + "/page/user.webp"},
		{Name: "相册", Label: "album", Cover: imgBase + "/page/album.png"},
		{Name: "说说", Label: "talk", Cover: imgBase + "/page/talking.webp"},
		{Name: "错误页面", Label: "404", Cover: imgBase + "/page/404.webp"},
		{Name: "文章列表", Label: "article_list", Cover: imgBase + "/page/article_list.webp"},
	}

	for _, page := range pages {
		if err := db.Create(&page).Error; err != nil {
			if isDuplicate(err) {
				slog.Debug(page.Name + " 页面数据已经存在")
			} else {
				slog.Error(page.Name + " 页面初始化失败" + err.Error())
			}
		}
	}

	slog.Info("-----初始化博客页面 end-----")
}

// 生成默认配置信息
func generateDefaultConfigs(db *gorm.DB) {
	slog.Info("-----初始化博客配置 start-----")

	configs := []model.Config{
		{Key: "website_avatar", Value: imgBase + "/common/header.webp", Desc: "网站头像"},
		{Key: "website_name", Value: "阵雨的个人博客", Desc: "网站名称"},
		{Key: "website_author", Value: "阵雨", Desc: "网站作者"},
		{Key: "website_intro", Value: "往事随风而去", Desc: "网站介绍"},
		{Key: "website_notice", Value: "欢迎来到阵雨的个人博客，项目还在开发中...", Desc: "网站公告"},
		{Key: "website_createtime", Value: time.Now().Format(time.DateTime), Desc: "网站创建日期"},
		{Key: "website_record", Value: "粤ICP备2021032312号", Desc: "网站备案号"},
		{Key: "qq", Value: "123456789", Desc: "QQ"},
		{Key: "github", Value: "https://github.com/szluyu99", Desc: "github"},
		{Key: "gitee", Value: "https://gitee.com/szluyu99", Desc: "gitee"},
		{Key: "tourist_avatar", Value: imgBase + "/config/tourist_avatar.webp", Desc: "默认游客头像"},
		{Key: "user_avatar", Value: imgBase + "/config/user_avatar.webp", Desc: "默认用户头像"},
		{Key: "article_cover", Value: imgBase + "/config/default_article_cover.webp", Desc: "默认文章封面"},
		// 名字读起来像「需要审核」, 实际语义是「免审核」: true = 新内容直接展示,
		// false = 要在后台点「通过」。Desc 写清楚, 免得照名字理解反了
		{Key: "is_comment_review", Value: "true", Desc: "评论免审核(true 新评论直接展示, false 需后台通过)"},
		{Key: "is_message_review", Value: "true", Desc: "留言免审核(true 新留言直接展示, false 需后台通过)"},
		// 邮件提醒是站内通知的补充: 默认关闭, 需要先在 config.yml 里配好 SMTP
		{Key: "is_email_notify", Value: "false", Desc: "评论/回复邮件提醒(需配置 SMTP, 只发给有邮箱的接收者)"},
	}

	for _, config := range configs {
		if err := db.Create(&config).Error; err != nil {
			if isDuplicate(err) {
				slog.Debug(config.Key + " 配置已经存在")
			} else {
				slog.Error(config.Key + " 配置初始化失败" + err.Error())
			}
		}
	}

	slog.Info("-----初始化博客配置 end-----")
}

// 生成默认角色和默认用户: admin(管理员), guest(只读演示), user(前台注册用户)
//
// 角色每次启动都确保存在(资源和菜单要挂到角色上);
// 用户只在第一次初始化(用户表为空)时创建 —— 以前每次启动都补建,
// 管理员删掉的演示账号会自己回来, 还带着默认密码。
func generateDefaultRolesAndUsers(db *gorm.DB, release, firstInit bool) {
	slog.Info("-----初始化默认角色用户 start-----")

	roles := []model.Role{
		{Name: "admin", Label: "管理员"},
		{Name: "guest", Label: "游客"},
		{Name: model.FrontUserRoleName, Label: "普通用户"},
	}

	for i := range roles {
		if err := db.Create(&roles[i]).Error; err != nil {
			if !isDuplicate(err) {
				slog.Error(roles[i].Name + " 角色初始化失败" + err.Error())
				continue
			}
			slog.Debug(roles[i].Name + " 角色已经存在")
			// 取回已有 ID, 否则后面的关联关系会写成 0
			if err := db.Where("name", roles[i].Name).First(&roles[i]).Error; err != nil {
				slog.Error(roles[i].Name + " 角色已存在但查询失败" + err.Error())
			}
		}
	}

	// 旧版本注册用户直接挂在 guest 角色上(那个角色有后台所有 GET 权限),
	// 迁到 user 角色。每次启动都对账, 不能只在「刚创建 user 角色」那一次跑:
	// 上次迁移中途失败的话, 角色已经存在, 旧账号会永远留在 guest 上。
	// 迁移本身按当前数据筛选, 没有需要迁移的账号时只多一次查询
	migrateRegistrantsToFrontRole(db, roles)

	if !firstInit {
		// 用户已存在(比如 MySQL 镜像里已经导入过 gvb.sql):
		// 只补角色关联, 不新建账号、不改密码
		ensureDefaultUserRoles(db, roles)
		slog.Info("用户表非空, 跳过默认用户创建")
		slog.Info("-----初始化默认角色用户 end-----")
		return
	}

	adminPassword := "123456"
	if release {
		// 线上部署不能带着仓库里写死的密码上线:
		// 优先用部署脚本注入的初始密码, 没有就随机生成, 只打印在初始化日志里
		adminPassword = os.Getenv("INITIAL_ADMIN_PASSWORD")
		if adminPassword == "" {
			adminPassword = randomPassword()
		}
	}
	pwd, err := utils.BcryptHash(adminPassword)
	if err != nil {
		slog.Error("默认用户密码加密失败" + err.Error())
		return
	}

	auths := []model.UserAuth{{
		Username: "admin",
		Password: pwd,
		UserInfo: &model.UserInfo{
			Nickname: "admin",
			Avatar:   imgBase + "/config/user_avatar.webp",
		},
	}}
	roleIDs := []int{roles[0].ID}

	// guest 是只读演示账号, 线上不创建: 默认密码 + 后台只读权限没有存在价值
	if !release {
		auths = append(auths, model.UserAuth{
			Username: "guest",
			Password: pwd,
			UserInfo: &model.UserInfo{
				Nickname: "guest",
				Avatar:   imgBase + "/config/user_avatar.webp",
			},
		})
		roleIDs = append(roleIDs, roles[1].ID)
	}

	for i := range auths {
		if err := db.Create(&auths[i]).Error; err != nil {
			if isDuplicate(err) {
				slog.Debug(auths[i].Username + " 用户已经存在")
				// 取回已有 ID, 否则下面会插入 user_auth_id = 0 的脏数据
				db.Where("username", auths[i].Username).First(&auths[i])
			} else {
				slog.Error(auths[i].Username + " 用户初始化失败" + err.Error())
				continue
			}
		}
		// 创建用户角色关联关系
		if auths[i].ID != 0 && roleIDs[i] != 0 {
			if err := db.Create(&model.UserAuthRole{UserAuthId: auths[i].ID, RoleId: roleIDs[i]}).Error; err != nil && !isDuplicate(err) {
				slog.Error(auths[i].Username + " 用户角色关联失败" + err.Error())
			}
		}
	}

	if release {
		// 不走 slog: 部署配置里日志级别是 error, 这条必须让人看见
		fmt.Printf("\n[安全] 已创建管理员账号 admin, 初始密码: %s\n"+
			"      请登录后台后立即修改, 这条密码不会再次出现。\n\n", adminPassword)
	}

	slog.Info("-----初始化默认角色用户 end-----")
}

// 给已存在的 admin / guest 账号补上角色关联(MySQL 镜像预置了用户, 角色由这里创建)。
// 只补关联, 不新建账号: 管理员删掉的账号不应该被重新创建。
func ensureDefaultUserRoles(db *gorm.DB, roles []model.Role) {
	for i, name := range []string{"admin", "guest"} {
		if i >= len(roles) || roles[i].ID == 0 {
			continue
		}
		var auth model.UserAuth
		if err := db.Where("username = ?", name).First(&auth).Error; err != nil {
			continue // 账号不存在(被删掉了)就跳过
		}
		err := db.Create(&model.UserAuthRole{UserAuthId: auth.ID, RoleId: roles[i].ID}).Error
		if err != nil && !isDuplicate(err) {
			slog.Error(name + " 用户角色关联修复失败" + err.Error())
		}
	}
}

// 把旧版本里挂在 guest 角色下的注册用户迁到 user 角色。
//
// 判断条件是"有 guest 角色、没有 admin 角色、用户名不是 guest 种子账号"。
// guest 种子账号本身不动; 管理员手动配过 admin 角色的也不动。
func migrateRegistrantsToFrontRole(db *gorm.DB, roles []model.Role) {
	var guestRoleID, adminRoleID, userRoleID int
	for _, role := range roles {
		switch role.Name {
		case "guest":
			guestRoleID = role.ID
		case "admin":
			adminRoleID = role.ID
		case model.FrontUserRoleName:
			userRoleID = role.ID
		}
	}
	if guestRoleID == 0 || userRoleID == 0 {
		return
	}

	var authIDs []int
	err := db.Model(&model.UserAuth{}).
		Where("username <> ?", "guest").
		Where("id IN (?)", db.Model(&model.UserAuthRole{}).Select("user_auth_id").Where("role_id = ?", guestRoleID)).
		Where("id NOT IN (?)", db.Model(&model.UserAuthRole{}).Select("user_auth_id").Where("role_id = ?", adminRoleID)).
		Pluck("id", &authIDs).Error
	if err != nil {
		slog.Error("查询旧版本注册用户失败" + err.Error())
		return
	}
	if len(authIDs) == 0 {
		return
	}

	// 删旧关联 + 建新关联必须在一个事务里: 删完 guest 关联后中途失败,
	// 这些账号会连一个角色都没有, 前后台都进不去
	err = db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Delete(&model.UserAuthRole{}, "role_id = ? AND user_auth_id IN ?", guestRoleID, authIDs).Error; err != nil {
			return err
		}
		for _, id := range authIDs {
			if err := tx.Create(&model.UserAuthRole{UserAuthId: id, RoleId: userRoleID}).Error; err != nil && !isDuplicate(err) {
				return fmt.Errorf("用户 %d 迁移到前台角色失败: %w", id, err)
			}
		}
		return nil
	})
	if err != nil {
		slog.Error("迁移旧注册用户失败" + err.Error())
		return
	}
	slog.Info(fmt.Sprintf("已把 %d 个旧注册用户从 guest 角色迁移到 %s 角色", len(authIDs), model.FrontUserRoleName))
}

// 生成随机初始密码: release 模式首次建库时用, 避免线上带着 123456 上线
func randomPassword() string {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		// 取不到随机数时不要退回固定密码
		panic("生成随机密码失败: " + err.Error())
	}
	return hex.EncodeToString(buf)
}

// 生成默认的接口资源
//
// 资源定义见 internal/model/seed_resource.go, 与后台路由一一对应。
// 这里是对账而不是只增不删: 接口下线或改名后, 旧资源如果留在表里会继续
// 挂在角色上, 之后路由被复用时权限就凭空对上了。
func generateDefaultResources(db *gorm.DB, firstInit bool) {
	slog.Info("-----初始化接口资源 start-----")

	// 期望存在的接口资源, key 为 "METHOD URL"
	wanted := make(map[string]model.Resource)
	// 期望存在的模块(父资源)名称
	moduleNames := make(map[string]bool)

	for _, module := range model.AdminResources {
		moduleNames[module.Name] = true

		parent := model.Resource{Name: module.Name}
		err := db.Where("name", module.Name).First(&parent).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if err := db.Create(&parent).Error; err != nil {
				slog.Error(module.Name + " 资源初始化失败" + err.Error())
				continue
			}
		} else if err != nil {
			slog.Error(module.Name + " 资源查询失败" + err.Error())
			continue
		}

		for _, item := range module.Items {
			wanted[item.Method+" "+item.Url] = model.Resource{
				Name:     item.Name,
				ParentId: parent.ID,
				Url:      item.Url,
				Method:   item.Method,
			}
		}
	}

	// 新增或更新: 以 url + method 定位, 名称和所属模块允许变更
	for _, want := range wanted {
		var exist model.Resource
		err := db.Where(&model.Resource{Url: want.Url, Method: want.Method}).First(&exist).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if err := db.Create(&want).Error; err != nil {
				slog.Error(want.Name + " 资源初始化失败" + err.Error())
			}
			continue
		}
		if err != nil {
			slog.Error(want.Name + " 资源查询失败" + err.Error())
			continue
		}
		if exist.Name != want.Name || exist.ParentId != want.ParentId {
			if err := db.Model(&exist).
				Updates(map[string]any{"name": want.Name, "parent_id": want.ParentId}).Error; err != nil {
				slog.Error(want.Name + " 资源更新失败" + err.Error())
			}
		}
	}

	// 清理代码中已经不存在的资源, 连同它的角色关联
	// 注意只删资源本身, 不动管理员在后台手动给角色配的其他权限
	var all []model.Resource
	if err := db.Find(&all).Error; err != nil {
		slog.Error("资源列表查询失败" + err.Error())
		return
	}

	var stale []int
	for _, r := range all {
		if r.Url == "" && r.Method == "" { // 模块(父资源)
			if !moduleNames[r.Name] {
				stale = append(stale, r.ID)
			}
			continue
		}
		if _, ok := wanted[r.Method+" "+r.Url]; !ok {
			stale = append(stale, r.ID)
		}
	}

	if len(stale) > 0 {
		// 只清理没有自定义角色引用的过期资源。降级到旧版本时, 新版本加的接口
		// 会被判成「代码里不存在」, 连同自定义角色的授权一起删掉; 再升级回来
		// 只重建资源、不恢复授权, 权限就永久丢了。admin 每次都会重新对账成
		// 全部资源, 它的关联不算「自定义», 照常清理
		adminRoleID := 0
		var adminRole model.Role
		if err := db.Where("name", model.AdminRoleName).First(&adminRole).Error; err == nil {
			adminRoleID = adminRole.ID
		}
		var kept []int
		if err := db.Model(&model.RoleResource{}).
			Where("resource_id in ? AND role_id <> ?", stale, adminRoleID).
			Distinct().Pluck("resource_id", &kept).Error; err != nil {
			slog.Error("查询过期资源的角色关联失败" + err.Error())
		}
		if len(kept) > 0 {
			keptSet := make(map[int]bool, len(kept))
			for _, id := range kept {
				keptSet[id] = true
			}
			filtered := stale[:0]
			for _, id := range stale {
				if !keptSet[id] {
					filtered = append(filtered, id)
				}
			}
			slog.Info(fmt.Sprintf("保留了 %d 条仍被自定义角色引用的过期资源", len(stale)-len(filtered)))
			stale = filtered
		}
	}

	if len(stale) > 0 {
		if err := db.Delete(&model.RoleResource{}, "resource_id in ?", stale).Error; err != nil {
			slog.Error("清理过期资源的角色关联失败" + err.Error())
		}
		if err := db.Delete(&model.Resource{}, "id in ?", stale).Error; err != nil {
			slog.Error("清理过期资源失败" + err.Error())
		}
		slog.Info(fmt.Sprintf("清理了 %d 条代码中已不存在的资源", len(stale)))
	}

	// 重新加载, 下面按最新的资源表建立角色关联
	if err := db.Find(&all).Error; err != nil {
		slog.Error("资源列表查询失败" + err.Error())
		return
	}

	// admin 角色每次都对账成"全部资源": 新增的接口要立刻能用, 否则升级后管理员会被挡
	var adminRole model.Role
	if err := db.Where("name", "admin").First(&adminRole).Error; err == nil {
		bindRoleResources(db, adminRole, all, func(model.Resource) bool { return true })
	}

	// guest 只读演示角色的权限只在空库初始化时挂一次。
	// 每次启动都补回来等于管理员在后台撤销的权限重启就复原, 新接口也会自动给到它。
	// 已有库里要补, 用空库重跑或直接在后台给角色授权。
	var guestRole model.Role
	if err := db.Where("name", "guest").First(&guestRole).Error; err == nil {
		var count int64
		db.Model(&model.RoleResource{}).Where("role_id = ?", guestRole.ID).Count(&count)
		if firstInit || count == 0 {
			bindRoleResources(db, guestRole, all, func(r model.Resource) bool { return r.Method == "GET" })
		}
	}

	slog.Info("-----初始化接口资源 end-----")
}

// 把满足 match 的资源挂到角色下, 已经存在的关联跳过
func bindRoleResources(db *gorm.DB, role model.Role, resources []model.Resource, match func(model.Resource) bool) {
	for _, resource := range resources {
		if resource.ID == 0 || !match(resource) {
			continue
		}
		err := db.Create(&model.RoleResource{RoleId: role.ID, ResourceId: resource.ID}).Error
		if err != nil && !isDuplicate(err) {
			slog.Error(role.Name + " 角色资源关联关系初始化失败" + err.Error())
		}
	}
}

// 生成默认的菜单
func generateDefaultMenus(db *gorm.DB, firstInit bool) {
	slog.Info("-----初始化菜单 start-----")

	parents := []model.Menu{
		{Name: "首页", Path: "/home", Icon: "ic:sharp-home", OrderNum: 0, Component: "/home", Redirect: "/home", Catalogue: true}, // catalogue
		{Name: "文章管理", Path: "/article", Icon: "ic:twotone-article", OrderNum: 1, Component: "Layout", Redirect: "/article/list"},
		{Name: "权限管理", Path: "/auth", Icon: "cib:adguard", OrderNum: 3, Component: "Layout", Redirect: "/auth/menu"},
		{Name: "消息管理", Path: "/message", Icon: "ic:twotone-email", OrderNum: 2, Component: "Layout", Redirect: "/message/comment"},
		{Name: "用户管理", Path: "/user", Icon: "ph:user-list-bold", OrderNum: 4, Component: "Layout", Redirect: "/user/list"},
		{Name: "日志管理", Path: "/log", Icon: "material-symbols:receipt-long-outline-rounded", OrderNum: 6, Component: "Layout", Redirect: "/log/operation"},
		{Name: "系统管理", Path: "/setting", Icon: "ion:md-settings", OrderNum: 5, Component: "Layout", Redirect: "/setting/website"},
		{Name: "个人中心", Path: "/profile", Icon: "mdi:account", OrderNum: 7, Component: "/profile", Redirect: "/profile", Catalogue: true}, // catalogue
	}

	for i := range parents {
		if err := db.Create(&parents[i]).Error; err != nil {
			if isDuplicate(err) {
				slog.Debug(parents[i].Name + " 菜单已经存在")
				/*
					把已存在的父菜单查回来, 拿到真实 ID

					Create 撞唯一索引时 parents[i].ID 会留在 0, 下面的子菜单
					ParentId 就成了 0 —— 菜单变成孤儿, 前端菜单树不渲染它,
					对应路由直接 404。首次灌库时父子一起建所以看不出问题,
					往已有库里加新子菜单才会暴露(「前端错误」就是这么踩到的)。
				*/
				if err := db.Where("name = ?", parents[i].Name).First(&parents[i]).Error; err != nil {
					slog.Error(parents[i].Name + " 菜单已存在但查询失败" + err.Error())
				}
			} else {
				slog.Error(parents[i].Name + " 菜单初始化失败" + err.Error())
			}
		}
	}

	menus := []model.Menu{
		// 文章管理
		{Name: "发布文章", Path: "write", Component: "/article/write", Icon: "icon-park-outline:write", OrderNum: 1, ParentId: parents[1].ID},
		{Name: "文章列表", Path: "list", Component: "/article/list", Icon: "material-symbols:format-list-bulleted", OrderNum: 2, ParentId: parents[1].ID},
		{Name: "分类管理", Path: "category", Component: "/article/category", Icon: "tabler:category", OrderNum: 3, ParentId: parents[1].ID},
		{Name: "标签管理", Path: "tag", Component: "/article/tag", Icon: "tabler:tag", OrderNum: 4, ParentId: parents[1].ID},
		{Name: "说说管理", Path: "talk", Component: "/article/talk", Icon: "mdi:message-text-outline", OrderNum: 5, ParentId: parents[1].ID},
		{Name: "修改文章", Path: "write/:id", Component: "/article/write", Icon: "icon-park-outline:write", OrderNum: 1, ParentId: parents[1].ID, Hidden: true},
		// 权限管理
		{Name: "菜单管理", Path: "menu", Component: "/auth/menu", Icon: "ic:twotone-menu-book", OrderNum: 1, ParentId: parents[2].ID},
		{Name: "接口管理", Path: "resource", Component: "/auth/resource", Icon: "mdi:api", OrderNum: 2, ParentId: parents[2].ID},
		{Name: "角色管理", Path: "role", Component: "/auth/role", Icon: "carbon:user-role", OrderNum: 3, ParentId: parents[2].ID},
		// 消息管理
		{Name: "评论管理", Path: "comment", Component: "/message/comment", Icon: "ic:twotone-comment", OrderNum: 1, ParentId: parents[3].ID},
		{Name: "留言管理", Path: "leave-msg", Component: "/message/leave-msg", Icon: "ic:twotone-message", OrderNum: 2, ParentId: parents[3].ID},
		// 用户管理
		{Name: "用户列表", Path: "list", Component: "/user/list", Icon: "mdi:account", OrderNum: 1, ParentId: parents[4].ID},
		{Name: "在线用户", Path: "online", Component: "/user/online", Icon: "ic:outline-online-prediction", OrderNum: 2, ParentId: parents[4].ID},
		// 日志管理
		{Name: "操作日志", Path: "operation", Component: "/log/operation", Icon: "mdi:book-open-page-variant-outline", OrderNum: 1, ParentId: parents[5].ID},
		{Name: "登录日志", Path: "login", Component: "/log/login", Icon: "material-symbols:login", OrderNum: 2, ParentId: parents[5].ID},
		{Name: "前端错误", Path: "error", Component: "/log/error", Icon: "mdi:bug-outline", OrderNum: 3, ParentId: parents[5].ID},
		// 系统管理
		{Name: "网站管理", Path: "website", Component: "/setting/website", Icon: "el:website", OrderNum: 1, ParentId: parents[6].ID},
		{Name: "页面管理", Path: "page", Component: "/setting/page", Icon: "iconoir:journal-page", OrderNum: 2, ParentId: parents[6].ID},
		{Name: "友链管理", Path: "link", Component: "/setting/link", Icon: "mdi:telegram", OrderNum: 3, ParentId: parents[6].ID},
		{Name: "关于我", Path: "about", Component: "/setting/about", Icon: "cib:about-me", OrderNum: 4, ParentId: parents[6].ID},
		{Name: "媒体库", Path: "media", Component: "/setting/media", Icon: "mdi:image-multiple-outline", OrderNum: 5, ParentId: parents[6].ID},
		{Name: "相册管理", Path: "album", Component: "/setting/album", Icon: "mdi:image-album", OrderNum: 6, ParentId: parents[6].ID},
	}

	for i := range menus {
		if err := db.Create(&menus[i]).Error; err != nil {
			if isDuplicate(err) {
				slog.Debug(menus[i].Name + " 菜单已经存在")
			} else {
				slog.Error(menus[i].Name + " 菜单初始化失败" + err.Error())
			}
		}
	}

	// 加载所有菜单
	db.Find(&menus)

	// admin 角色每次对账: 新增页面重启即可见
	var adminRole model.Role
	if err := db.Where("name", "admin").First(&adminRole).Error; err == nil {
		bindRoleMenus(db, adminRole, menus)
	}

	// guest 的菜单只在空库初始化时给一次, 之后不再补(理由同 guest 的接口权限)
	var guestRole model.Role
	if err := db.Where("name", "guest").First(&guestRole).Error; err == nil {
		var count int64
		db.Model(&model.RoleMenu{}).Where("role_id = ?", guestRole.ID).Count(&count)
		if firstInit || count == 0 {
			bindRoleMenus(db, guestRole, menus)
		}
	}

	slog.Info("-----初始化菜单 end-----")
}

// 把菜单挂到角色下, 已经存在的关联跳过
// 重复执行是正常的(每次容器启动都会跑一遍), 不要为此刷一堆日志
func bindRoleMenus(db *gorm.DB, role model.Role, menus []model.Menu) {
	for _, menu := range menus {
		if menu.ID == 0 {
			continue
		}
		err := db.Create(&model.RoleMenu{RoleId: role.ID, MenuId: menu.ID}).Error
		if err != nil && !isDuplicate(err) {
			slog.Error(role.Name + " 角色菜单关联关系初始化失败" + err.Error())
		}
	}
}

// sqlite 和 MySQL 的唯一约束冲突错误文案不同, 统一判断
// 种子数据允许重复执行, 冲突说明已经初始化过, 不算失败
func isDuplicate(err error) bool {
	msg := err.Error()
	return strings.Contains(msg, "UNIQUE constraint failed") ||
		strings.Contains(msg, "Duplicate entry")
}
