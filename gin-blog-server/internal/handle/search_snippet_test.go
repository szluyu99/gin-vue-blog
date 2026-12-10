package handle

import (
	"gin-blog/internal/model"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
)

// 摘要: 关键字前后按字截取, 中文不截出乱码
func TestSearchSnippetAroundKeyword(t *testing.T) {
	content := strings.Repeat("前", 100) + "关键字" + strings.Repeat("后", 300)
	got := searchSnippet(content, "关键字")
	assert.True(t, utf8.ValidString(got))
	assert.Equal(t, strings.Repeat("前", snippetBefore)+"关键字"+strings.Repeat("后", snippetAfter), got)
}

// 关键字大小写和正文不同 (数据库 LIKE 不区分大小写) 也要截在关键字附近, 而不是返回全文
func TestSearchSnippetCaseInsensitive(t *testing.T) {
	content := strings.Repeat("x", 500) + "Golang" + strings.Repeat("y", 500)
	got := searchSnippet(content, "golang")
	assert.Contains(t, got, "Golang")
	assert.LessOrEqual(t, utf8.RuneCountInString(got), snippetBefore+6+snippetAfter)
}

// 正文里没有关键字 (只命中标题) 时只取开头, 不把整篇文章塞进响应
func TestSearchSnippetFallbackToHead(t *testing.T) {
	content := strings.Repeat("正文", 1000)
	got := searchSnippet(content, "标题词")
	assert.Equal(t, snippetFallback, utf8.RuneCountInString(got))
	assert.Equal(t, "短正文", searchSnippet("短正文", "标题词"))
}

// 高亮不区分大小写, 保留原文大小写, 依旧先转义
func TestHighlightKeywordCaseInsensitive(t *testing.T) {
	assert.Equal(t, "<mark>Go</mark> 与 <mark>go</mark> 与 <mark>GO</mark>", highlightKeyword("Go 与 go 与 GO", "go"))
	assert.Equal(t, "&lt;b&gt; <mark>Vue</mark>", highlightKeyword("<b> Vue", "vue"))
	assert.Equal(t, "无匹配", highlightKeyword("无匹配", "go"))
	assert.Equal(t, "原文", highlightKeyword("原文", ""))
}

// 关键字命中转义实体名 ("amp" / "lt") 时不能把 &amp; / &lt; 实体拆开,
// 否则渲染出来是 "&amp;" 原文而不是 "&"
func TestHighlightKeywordDoesNotSplitEntities(t *testing.T) {
	assert.Equal(t, "a &amp; b", highlightKeyword("a & b", "amp"))
	assert.Equal(t, "&lt;b&gt;", highlightKeyword("<b>", "lt"))
	// 真正包含关键字的文本仍要高亮
	assert.Equal(t, "a <mark>&amp;</mark> b", highlightKeyword("a & b", "&"))
}

// 多词搜索: 摘要取正文里最早出现的那个词附近
func TestSearchSnippetMultipleTerms(t *testing.T) {
	content := strings.Repeat("前", 100) + "第二个词" + strings.Repeat("中", 100) + "第一个词" + strings.Repeat("后", 300)
	got := searchSnippet(content, "第一个词 第二个词")
	assert.True(t, utf8.ValidString(got))
	assert.Contains(t, got, "第二个词")
	assert.Less(t, utf8.RuneCountInString(got), utf8.RuneCountInString(content))
}

// 多词高亮: 每个词都标出来, 长词优先, 依旧先转义
func TestHighlightKeywordMultipleTerms(t *testing.T) {
	assert.Equal(t, "<mark>Gin</mark> 的 <mark>路由</mark>", highlightKeyword("Gin 的 路由", "路由 Gin"))
	assert.Equal(t, "<mark>Golang</mark>", highlightKeyword("Golang", "go golang"))
	assert.Equal(t, "a &amp; b <mark>Gin</mark>", highlightKeyword("a & b Gin", "amp Gin"))
}

// 接口层: 只命中标题的长文章, 返回的正文是截断后的摘要
func TestFrontSearchArticleTitleOnlyMatchIsTruncated(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "Golang 入门", Content: strings.Repeat("长正文", 2000), Status: model.STATUS_PUBLIC,
	}).Error)

	var result []ArticleSearchVO
	decodeData(t, env.do(t, http.MethodGet, "/front/article/search?keyword=golang", nil).Data, &result)
	assert.Len(t, result, 1)
	assert.Equal(t, "<mark>Golang</mark> 入门", result[0].Title)
	assert.Equal(t, snippetFallback, utf8.RuneCountInString(result[0].Content))
}

// 全角关键字折成半角: 中文输入法下打的 "ｇｉｎ" 也能搜到 "Gin"
func TestNormalizeSearchKeywordFullWidth(t *testing.T) {
	got, err := normalizeSearchKeyword("　ｇｉｎ　路由　")
	assert.Nil(t, err)
	assert.Equal(t, "gin 路由", got)

	// 折完再算长度
	_, err = normalizeSearchKeyword(strings.Repeat("字", searchKeywordMaxRunes+1))
	assert.NotNil(t, err)
}

// 接口层: 全角关键字也能搜到半角标题, 高亮保留原文大小写
func TestFrontSearchArticleFullWidthKeyword(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)
	assert.Nil(t, env.db.Create(&model.Article{
		Title: "Gin 入门", Content: "路由", Status: model.STATUS_PUBLIC,
	}).Error)

	var result []ArticleSearchVO
	path := "/front/article/search?keyword=" + url.QueryEscape("ｇｉｎ")
	decodeData(t, env.do(t, http.MethodGet, path, nil).Data, &result)
	assert.Len(t, result, 1)
	assert.Equal(t, "<mark>Gin</mark> 入门", result[0].Title)
}

// 接口层: 多个关键字用空格分开, 每个词都要命中; 标题和正文分别命中也能搜到
func TestFrontSearchArticleMultipleKeywords(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/article/search", (&Front{}).SearchArticle)
	for _, a := range []model.Article{
		{Title: "Gin 路由详解", Content: "中间件", Status: model.STATUS_PUBLIC},
		{Title: "随笔", Content: "gin 和 路由 都提到", Status: model.STATUS_PUBLIC},
		{Title: "Gin 笔记", Content: "无关内容", Status: model.STATUS_PUBLIC},
	} {
		assert.Nil(t, env.db.Create(&a).Error)
	}

	var result []ArticleSearchVO
	path := "/front/article/search?keyword=" + url.QueryEscape("gin 路由")
	decodeData(t, env.do(t, http.MethodGet, path, nil).Data, &result)
	assert.Len(t, result, 2)
	assert.Equal(t, "<mark>Gin</mark> <mark>路由</mark>详解", result[0].Title)
	assert.Contains(t, result[1].Content, "<mark>gin</mark>")
	assert.Contains(t, result[1].Content, "<mark>路由</mark>")
}
