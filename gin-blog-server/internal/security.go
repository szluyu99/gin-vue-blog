package ginblog

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"log/slog"
	"os"

	"gorm.io/gorm"
)

/*
release 模式下的默认账号处理

仓库里带着几份示例数据, 其中的账号密码是写死的:
  - cmd/generate-data 以前总是建 admin / guest, 密码 123456
  - deploy/build/mysql/gvb.sql 里有 admin(123456)、superadmin(superadmin)、test、user
  - 一键部署的 README 也是这么教的

debug 模式保留(本地开发要登录), 但线上带着这些密码上线, 等于把后台直接公开。
这里在服务启动时兜底:
  - 管理员还在用默认密码 → 换成随机密码并打印一次, 不阻塞启动
  - 其他演示账号(guest / superadmin / test / user) → 直接禁用, 并清掉超级管理员标记

为什么是启动时改而不是拒绝启动: 一键部署的 MySQL 镜像里已经导入了 gvb.sql,
用户表非空时 generate-data 不会改密码, 拒绝启动会让开箱即用的部署直接起不来。
*/

// 仓库示例数据和文档里出现过的默认密码
var knownDefaultPasswords = []string{"123456", "11111", "admin", "superadmin", "password"}

// 示例数据里的演示账号: 保留它们的内容归属, 但不该保留登录能力
var demoAccounts = map[string]bool{
	"guest":       true,
	"superadmin":  true,
	"test@qq.com": true,
	"user":        true,
}

// HardenDefaultAccounts 处理仍然使用默认密码的账号, 只在 release 模式生效
func HardenDefaultAccounts(db *gorm.DB, conf *g.Config) {
	if conf.Server.Mode != "release" {
		return
	}

	var users []model.UserAuth
	// 带上角色: 只有能进后台的账号才需要按管理员处理
	if err := db.Preload("Roles").Find(&users).Error; err != nil {
		slog.Error("检查默认账号失败", "err", err)
		return
	}

	for i := range users {
		user := &users[i]
		// 已经禁用过的不再重复处理, 否则每次启动都会刷一遍日志
		if user.IsDisable {
			continue
		}
		// 先按角色过滤, 再做 bcrypt: 只有演示账号 / 超管 / 能进后台的账号才需要
		// 检查默认密码。hasDefaultPassword 对每个账号要跑 5 次 bcrypt(每次几十
		// 毫秒), 注册读者上千时启动会多等几分钟, 这期间服务还没开始监听
		if !demoAccounts[user.Username] && !user.IsSuper && !canAccessAdmin(user) {
			continue
		}
		if !hasDefaultPassword(user.Password) {
			continue
		}

		// 演示账号和超级管理员: 直接禁用
		// superadmin 还带 is_super, 不禁用等于绕过所有权限校验
		if demoAccounts[user.Username] || user.IsSuper {
			if err := db.Model(user).Updates(map[string]any{"is_disable": true, "is_super": false}).Error; err != nil {
				slog.Error("禁用默认账号失败", "username", user.Username, "err", err)
				continue
			}
			// 不用 slog: 部署配置的日志级别是 error, 这几条必须让人看到
			fmt.Printf("[安全] 演示账号 %q 仍在使用默认密码, 已在 release 模式禁用\n", user.Username)
			continue
		}

		// 前台读者/游客注册后都会带一个 user 角色, 他们进不了后台。
		// 密码是弱口令不是部署风险, 重置只会把人锁在外面 —— 新密码还只
		// 打印在部署日志里, 用户自己看不到
		if !canAccessAdmin(user) {
			continue
		}

		// 管理员: 重置成一个随机密码, 打印一次
		// deploy/bootstrap.sh 会生成 INITIAL_ADMIN_PASSWORD 并注入, 让部署的人能拿到
		password := os.Getenv("INITIAL_ADMIN_PASSWORD")
		if password == "" {
			password = randomHex(12)
		}
		hash, err := utils.BcryptHash(password)
		if err != nil {
			slog.Error("重置默认密码失败", "username", user.Username, "err", err)
			continue
		}
		// token_version + 1: 已经泄露的旧会话不能靠改密码「续命」,
		// 否则重置密码对已被盗用的账号没有任何作用
		if err := db.Model(user).Updates(map[string]any{
			"password":      hash,
			"token_version": gorm.Expr("token_version + 1"),
		}).Error; err != nil {
			slog.Error("保存新密码失败", "username", user.Username, "err", err)
			continue
		}
		fmt.Printf("\n[安全] 账号 %q 仍在使用默认密码, 已重置为: %s\n"+
			"      请登录后立即修改, 这条密码不会再次出现。\n\n", user.Username, password)
	}
}

// canAccessAdmin: 超管, 或带有前台用户角色以外的角色
func canAccessAdmin(user *model.UserAuth) bool {
	if user.IsSuper {
		return true
	}
	for _, role := range user.Roles {
		if role != nil && role.Name != model.FrontUserRoleName {
			return true
		}
	}
	return false
}

func hasDefaultPassword(hash string) bool {
	for _, password := range knownDefaultPasswords {
		if utils.BcryptCheck(password, hash) {
			return true
		}
	}
	return false
}

func randomHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		panic("生成随机密码失败: " + err.Error())
	}
	return hex.EncodeToString(buf)
}
