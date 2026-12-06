package model

import "strings"

// LIKE 里的 % 和 _ 是通配符: 不转义的话搜「100%」会命中几乎所有文章, 搜「a_b」会命中 axb。
// 转义符用 '!' 而不是反斜杠: MySQL 字符串里的 '\' 本身要转义, SQLite 又没有默认转义符,
// 用 '!' 两边写法一致。所有 containsLike 的结果都要配 `LIKE ? ESCAPE '!'` 使用。
var likeEscaper = strings.NewReplacer("!", "!!", "%", "!%", "_", "!_")

// containsLike 生成「包含 s」的 LIKE 模式
func containsLike(s string) string {
	return "%" + likeEscaper.Replace(s) + "%"
}
