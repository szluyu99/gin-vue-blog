package ginblog

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 启动日志里不能出现数据库密码
func TestRedactDSN(t *testing.T) {
	cases := map[string]string{
		"root:secret@tcp(mysql:3306)/gvb?charset=utf8mb4": "root:***@tcp(mysql:3306)/gvb?charset=utf8mb4",
		"root:p@ss:w0rd@tcp(127.0.0.1:3306)/gvb":          "root:***@tcp(127.0.0.1:3306)/gvb",
		"root:@tcp(127.0.0.1:3306)/gvb":                   "root:***@tcp(127.0.0.1:3306)/gvb",
		"u:pw@unix(/var/run/mysqld/mysqld.sock)/gvb":      "u:***@unix(/var/run/mysqld/mysqld.sock)/gvb",
		"file:gvb.db?_pragma=busy_timeout(5000)":          "file:gvb.db?_pragma=busy_timeout(5000)",
		"file::memory:":                                   "file::memory:",
	}
	for in, want := range cases {
		got := redactDSN(in)
		assert.Equal(t, want, got, in)
		assert.NotContains(t, got, "secret")
	}
}

// SQLite 连接串补 pragma 时, 已有 query 必须用 & 续接。以前相对路径 +
// 已有 query 会被拼成 "?...?...", busy_timeout 被吞掉, 并发写又回到
// database is locked。
func TestSQLiteDSNKeepsExistingQuery(t *testing.T) {
	pragmas := "_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)"
	cases := map[string]string{
		"gvb.db":                                 "file:gvb.db?" + pragmas,
		"gvb.db?cache=shared":                    "file:gvb.db?cache=shared&" + pragmas,
		"/data/gvb.db?mode=rwc":                  "file:/data/gvb.db?mode=rwc&" + pragmas,
		"file:gvb.db?cache=shared":               "file:gvb.db?cache=shared&" + pragmas,
		"file:gvb.db?_pragma=busy_timeout(1000)": "file:gvb.db?_pragma=busy_timeout(1000)",
		"file::memory:":                          "file::memory:",
		":memory:":                               ":memory:",
	}
	for in, want := range cases {
		assert.Equal(t, want, sqliteDSN(in), in)
	}
}
