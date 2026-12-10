package utils

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestSplitSearchTerms(t *testing.T) {
	assert.Equal(t, []string{"gin", "路由"}, SplitSearchTerms("gin 路由"))
	// 全角空格、制表符都当分隔符
	assert.Equal(t, []string{"gin", "路由"}, SplitSearchTerms("  gin\t路由　"))
	// 不区分大小写去重, 保留第一次出现的写法
	assert.Equal(t, []string{"Gin", "路由"}, SplitSearchTerms("Gin gin GIN 路由"))
	// 空关键字拆不出词
	assert.Empty(t, SplitSearchTerms(""))
	assert.Empty(t, SplitSearchTerms(" \t "))
}

// 词太多时只取前 MaxSearchTerms 个, 避免 SQL 条件无限增长
func TestSplitSearchTermsCapsCount(t *testing.T) {
	terms := SplitSearchTerms("a b c d e f g")
	assert.Len(t, terms, MaxSearchTerms)
	assert.Equal(t, []string{"a", "b", "c", "d", "e"}, terms)
}
