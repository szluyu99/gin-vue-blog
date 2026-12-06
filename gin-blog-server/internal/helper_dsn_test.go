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
