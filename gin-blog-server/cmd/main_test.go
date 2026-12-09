package main

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNormalizeListenAddr(t *testing.T) {
	valid := map[string]string{
		":8765":        ":8765",
		"0.0.0.0:8765": "0.0.0.0:8765",
		"127.0.0.1:80": "127.0.0.1:80",
		" [::1]:8080 ": "[::1]:8080",
	}
	for in, want := range valid {
		got, err := normalizeListenAddr(in)
		assert.Nil(t, err, in)
		assert.Equal(t, want, got, in)
	}

	invalid := []string{
		"",        // 空值以前会 index out of range panic
		"   ",     // 只有空白
		":",       // 没有端口
		"8765",    // 漏了冒号, ListenAndServe 会报错
		"abc:def", // 端口不是数字
		":0",      // 端口越界
		":70000",  // 端口越界
		":8765x",  // 端口带杂字符
	}
	for _, in := range invalid {
		_, err := normalizeListenAddr(in)
		assert.Error(t, err, in)
	}
}
