package handle

import (
	"fmt"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func seoRequest(t *testing.T, env *testEnv, path string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	env.engine.ServeHTTP(w, req)
	return w
}

func seedSEOArticles(t *testing.T, env *testEnv) (pub, draft *model.Article) {
	t.Helper()
	pub = &model.Article{
		Title:  `标题 <script>alert(1)</script>`,
		Desc:   `简介 & "引号"`,
		Status: model.STATUS_PUBLIC,
	}
	draft = &model.Article{Title: "草稿", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(pub).Error)
	assert.Nil(t, env.db.Create(draft).Error)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})
	env.db.Create(&model.Config{Key: "website_intro", Value: "记录 <思考>"})
	return pub, draft
}

// 站点地图只包含公开文章和公开说说, 标题里的 HTML 要被转义
func TestSEOSitemap(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com/")
	env := newTestEnv(t)
	env.engine.GET("/sitemap.xml", (&SEO{}).Sitemap)
	pub, draft := seedSEOArticles(t, env)
	// 说说也进站点地图, 但私密的不行
	talk := &model.Talk{Content: "公开说说", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(talk).Error)
	private := &model.Talk{Content: "私密说说", Status: 2}
	assert.Nil(t, env.db.Create(private).Error)
	// 分类 / 标签详情页: 有公开文章的才进, 空分类和只挂草稿的标签不进
	category := &model.Category{Name: "运维"}
	emptyCategory := &model.Category{Name: "空分类"}
	assert.Nil(t, env.db.Create(category).Error)
	assert.Nil(t, env.db.Create(emptyCategory).Error)
	assert.Nil(t, env.db.Model(pub).Update("category_id", category.ID).Error)
	tag := &model.Tag{Name: "Go"}
	draftTag := &model.Tag{Name: "草稿标签"}
	assert.Nil(t, env.db.Create(tag).Error)
	assert.Nil(t, env.db.Create(draftTag).Error)
	assert.Nil(t, env.db.Create(&model.ArticleTag{ArticleId: pub.ID, TagId: tag.ID}).Error)
	assert.Nil(t, env.db.Create(&model.ArticleTag{ArticleId: draft.ID, TagId: draftTag.ID}).Error)
	// 专栏: 只有公开文章的专栏进 sitemap, 草稿专栏不进
	assert.Nil(t, env.db.Model(pub).Update("series", "Go 进阶").Error)
	assert.Nil(t, env.db.Model(draft).Update("series", "草稿专栏").Error)

	w := seoRequest(t, env, "/sitemap.xml")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "xml")

	body := w.Body.String()
	assert.Contains(t, body, "<loc>https://blog.example.com/article/")
	assert.Contains(t, body, fmt.Sprintf("https://blog.example.com/talk/%d", talk.ID))
	assert.Contains(t, body, "https://blog.example.com/archives")
	assert.Contains(t, body, "<loc>https://blog.example.com/series</loc>")
	assert.Contains(t, body, "<loc>https://blog.example.com/series?name="+url.QueryEscape("Go 进阶")+"</loc>")
	assert.NotContains(t, body, url.QueryEscape("草稿专栏"))
	assert.Contains(t, body, fmt.Sprintf("<loc>https://blog.example.com/categories/%d</loc>", category.ID))
	assert.Contains(t, body, fmt.Sprintf("<loc>https://blog.example.com/tags/%d</loc>", tag.ID))
	assert.NotContains(t, body, fmt.Sprintf("<loc>https://blog.example.com/categories/%d</loc>", emptyCategory.ID))
	assert.NotContains(t, body, fmt.Sprintf("<loc>https://blog.example.com/tags/%d</loc>", draftTag.ID))
	assert.NotContains(t, body, "草稿")
	// 私密说说的 URL 不能出现在站点地图里(标题本来就不输出, 不能只查标题)
	assert.NotContains(t, body, fmt.Sprintf("/talk/%d", private.ID))
	// 站点地图只有 loc/lastmod, 不输出标题
	assert.NotContains(t, body, "<script>")
	assert.Contains(t, body, pub.UpdatedAt.Format("2006-01-02"))
}

// RSS: 公开文章进 item, 草稿不进; 配置里的站点名与简介要转义
func TestSEORSS(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/rss.xml", (&SEO{}).RSS)
	pub, _ := seedSEOArticles(t, env)
	// 文章分类要出现在 item 里, 阅读器可以按分类过滤
	category := &model.Category{Name: "运维"}
	assert.Nil(t, env.db.Create(category).Error)
	assert.Nil(t, env.db.Model(pub).Update("category_id", category.ID).Error)
	// 没填摘要时回退到标题, 避免阅读器里出现空白卡片
	assert.Nil(t, env.db.Create(&model.Article{Title: "没有摘要的文章", Status: model.STATUS_PUBLIC}).Error)

	w := seoRequest(t, env, "/rss.xml")
	assert.Equal(t, http.StatusOK, w.Code)
	body := w.Body.String()

	assert.Contains(t, body, "<rss version=\"2.0\" xmlns:content=\"http://purl.org/rss/1.0/modules/content/\" xmlns:atom=\"http://www.w3.org/2005/Atom\">")
	assert.Contains(t, body, "<atom:link href=\"https://blog.example.com/rss.xml\" rel=\"self\" type=\"application/rss+xml\" />")
	assert.Contains(t, body, "<title>我的博客</title>")
	assert.Contains(t, body, "记录 &lt;思考&gt;")
	assert.Contains(t, body, "<link>https://blog.example.com/article/")
	assert.Contains(t, body, "<description>没有摘要的文章</description>")
	assert.Contains(t, body, "<category>运维</category>")
	assert.NotContains(t, body, "草稿")
	assert.NotContains(t, body, "<script>")
}

// 单专栏 RSS: 只输出该专栏的公开文章, self 链接和 channel 链接都带专栏
func TestSEORSSBySeries(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/rss.xml", (&SEO{}).RSS)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	env.db.Create(&model.Article{Title: "系列文", Status: model.STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 1})
	env.db.Create(&model.Article{Title: "系列草稿", Status: model.STATUS_DRAFT, Series: "Go 进阶", SeriesOrder: 2})
	env.db.Create(&model.Article{Title: "别的文章", Status: model.STATUS_PUBLIC})

	path := "/rss.xml?series=" + url.QueryEscape("Go 进阶")
	w := seoRequest(t, env, path)
	assert.Equal(t, http.StatusOK, w.Code)
	body := w.Body.String()

	assert.Contains(t, body, "<title>Go 进阶 - 我的博客</title>")
	assert.Contains(t, body, "https://blog.example.com/rss.xml?series="+url.QueryEscape("Go 进阶"))
	assert.Contains(t, body, "<link>https://blog.example.com/series?name="+url.QueryEscape("Go 进阶")+"</link>")
	assert.Contains(t, body, "系列文")
	assert.NotContains(t, body, "系列草稿")
	assert.NotContains(t, body, "别的文章")

	// 不传 series 时仍是全站订阅, 不受影响
	all := seoRequest(t, env, "/rss.xml").Body.String()
	assert.Contains(t, all, "系列文")
	assert.Contains(t, all, "别的文章")
}

// 按标签 / 分类订阅: 只输出该范围内的公开文章, self 与 channel 链接都带上筛选
func TestSEORSSByTagAndCategory(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/rss.xml", (&SEO{}).RSS)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	tag := &model.Tag{Name: "Go"}
	category := &model.Category{Name: "后端"}
	assert.Nil(t, env.db.Create(tag).Error)
	assert.Nil(t, env.db.Create(category).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "标签文章", Status: model.STATUS_PUBLIC, Tags: []*model.Tag{tag}}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "分类文章", Status: model.STATUS_PUBLIC, CategoryId: category.ID}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "别的文章", Status: model.STATUS_PUBLIC}).Error)
	assert.Nil(t, env.db.Create(&model.Article{Title: "标签草稿", Status: model.STATUS_DRAFT, Tags: []*model.Tag{tag}}).Error)

	body := seoRequest(t, env, "/rss.xml?tag_id="+itoa(tag.ID)).Body.String()
	assert.Contains(t, body, "<title>Go - 我的博客</title>")
	assert.Contains(t, body, "https://blog.example.com/rss.xml?tag_id="+itoa(tag.ID))
	assert.Contains(t, body, "<link>https://blog.example.com/tags/"+itoa(tag.ID)+"</link>")
	assert.Contains(t, body, "标签文章")
	assert.NotContains(t, body, "分类文章")
	assert.NotContains(t, body, "别的文章")
	assert.NotContains(t, body, "标签草稿")

	body = seoRequest(t, env, "/rss.xml?category_id="+itoa(category.ID)+"").Body.String()
	assert.Contains(t, body, "<title>后端 - 我的博客</title>")
	assert.Contains(t, body, "https://blog.example.com/rss.xml?category_id="+itoa(category.ID))
	assert.Contains(t, body, "<link>https://blog.example.com/categories/"+itoa(category.ID)+"</link>")
	assert.Contains(t, body, "分类文章")
	assert.NotContains(t, body, "标签文章")

	// 不存在的标签 / 分类直接报参数错误, 而不是返回一份空订阅
	resp := env.do(t, http.MethodGet, "/rss.xml?tag_id=9999", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	resp = env.do(t, http.MethodGet, "/rss.xml?category_id=9999", nil)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)

	// 写坏的 id 不能悄悄退回全站订阅
	for _, raw := range []string{"?tag_id=abc", "?tag_id=0", "?tag_id=-1", "?category_id=abc", "?category_id=0"} {
		resp = env.do(t, http.MethodGet, "/rss.xml"+raw, nil)
		assert.Equal(t, g.ErrRequest.Code(), resp.Code, raw)
	}

	// 不传 id 时仍是全站订阅, 没有回归
	all := seoRequest(t, env, "/rss.xml").Body.String()
	assert.Contains(t, all, "别的文章")
}

// RSS / sitemap 支持条件请求: 内容没变时回 304, 阅读器轮询不用每次重传全文。
// lastBuildDate 必须取内容的更新时间; 用 time.Now() 会让每次响应都不同,
// ETag 永远匹配不上。
func TestSEOFeedsConditionalGet(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/sitemap.xml", (&SEO{}).Sitemap)
	env.engine.GET("/rss.xml", (&SEO{}).RSS)
	pub := &model.Article{Title: "稳定内容", Content: "正文", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(pub).Error)

	for _, path := range []string{"/sitemap.xml", "/rss.xml"} {
		w := seoRequest(t, env, path)
		assert.Equal(t, http.StatusOK, w.Code)
		etag := w.Header().Get("ETag")
		assert.NotEmptyf(t, etag, "%s 应带 ETag", path)
		assert.Contains(t, w.Header().Get("Cache-Control"), "max-age=600")

		// 两次普通请求的 ETag 必须一致, 否则条件请求形同虚设
		again := seoRequest(t, env, path)
		assert.Equalf(t, etag, again.Header().Get("ETag"), "%s 两次请求的 ETag 应一致", path)

		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("If-None-Match", etag)
		none := httptest.NewRecorder()
		env.engine.ServeHTTP(none, req)
		assert.Equal(t, http.StatusNotModified, none.Code)
		assert.Empty(t, none.Body.String())
	}

	// lastBuildDate 是文章的最后更新时间, 不是本次响应的时间。
	// 把更新时间改到过去, 等于把两者区分开, 否则同一秒内测试分辨不出差异
	past := time.Date(2020, 1, 2, 3, 4, 5, 0, time.UTC)
	assert.Nil(t, env.db.Model(&model.Article{}).Where("id = ?", pub.ID).Update("updated_at", past).Error)
	var stored model.Article
	assert.Nil(t, env.db.First(&stored, pub.ID).Error)
	assert.Contains(t, seoRequest(t, env, "/rss.xml").Body.String(),
		"lastBuildDate>"+stored.UpdatedAt.Format(time.RFC1123Z))
}

// RSS 输出正文: 站内相对地址要补全成站点地址, ]]> 要拆开 CDATA
func TestSEORSSContent(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/rss.xml", (&SEO{}).RSS)
	assert.Nil(t, env.db.Create(&model.Article{
		Title:   "全文文章",
		Content: `<p>正文</p><img src="/image/a.png"><a href="/article/2">站内</a><a href="//cdn.example.com/x">CDN</a><img src='/image/s.png'><img src='//cdn.example.com/y'><p>结束]]> 后面</p>`,
		Status:  model.STATUS_PUBLIC,
	}).Error)

	body := seoRequest(t, env, "/rss.xml").Body.String()
	assert.Contains(t, body, "<content:encoded><![CDATA[<p>正文</p>")
	assert.Contains(t, body, `src="https://blog.example.com/image/a.png"`)
	assert.Contains(t, body, `href="https://blog.example.com/article/2"`)
	assert.Contains(t, body, `href="//cdn.example.com/x"`)
	// 导入文章里的单引号 HTML 也要补全, 引号保持原样; 协议相对地址不动
	assert.Contains(t, body, `src='https://blog.example.com/image/s.png'`)
	assert.Contains(t, body, `src='//cdn.example.com/y'`)
	// 原文里的 ]]> 不能直接出现在 CDATA 里, 要拆成两段
	assert.Contains(t, body, "]]]]><![CDATA[>")
	assert.NotContains(t, body, "<p>结束]]></content:encoded>")
}

// RSS 正文是 Markdown 时要渲染成 HTML: 以前原文直接进 content:encoded, 阅读器里挤成一整段
func TestSEORSSRendersMarkdown(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/rss.xml", (&SEO{}).RSS)
	assert.Nil(t, env.db.Create(&model.Article{
		Title:   "Markdown 文章",
		Content: "# 标题\n\n正文 **加粗**\n\n- 一\n- 二\n\n![图](/public/uploaded/a.png)\n\n```go\nfmt.Println(1 < 2)\n```\n",
		Status:  model.STATUS_PUBLIC,
	}).Error)

	body := seoRequest(t, env, "/rss.xml").Body.String()
	assert.Contains(t, body, "<h1>标题</h1>")
	assert.Contains(t, body, "<strong>加粗</strong>")
	assert.Contains(t, body, "<li>一</li>")
	assert.Contains(t, body, `src="https://blog.example.com/public/uploaded/a.png"`)
	assert.Contains(t, body, `<code class="language-go">fmt.Println(1 &lt; 2)`)
	assert.NotContains(t, body, "# 标题")
	assert.NotContains(t, body, "```")
}

// robots.txt: 禁止后台与接口, 声明 sitemap
func TestSEORobots(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/robots.txt", (&SEO{}).Robots)

	w := seoRequest(t, env, "/robots.txt")
	assert.Equal(t, http.StatusOK, w.Code)
	body := w.Body.String()
	assert.Contains(t, body, "Disallow: /admin")
	assert.Contains(t, body, "Disallow: /api")
	assert.Contains(t, body, "Disallow: /prerender")
	assert.Contains(t, body, "Disallow: /swagger")
	assert.Contains(t, body, "Sitemap: https://blog.example.com/sitemap.xml")
}

// 没有配置 SITE_URL 时按请求的 Host 拼, 反向代理传来的协议优先
func TestSEOSiteBaseURLFromRequest(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/robots.txt", (&SEO{}).Robots)

	req := httptest.NewRequest(http.MethodGet, "http://internal:8765/robots.txt", nil)
	req.Host = "blog.example.com"
	req.Header.Set("X-Forwarded-Proto", "https")
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)

	assert.Contains(t, w.Body.String(), "Sitemap: https://blog.example.com/sitemap.xml")
}

// 草稿文章 ID 不会出现在站点地图里
func TestSEOSitemapExcludesDraft(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/sitemap.xml", (&SEO{}).Sitemap)
	_, draft := seedSEOArticles(t, env)

	body := seoRequest(t, env, "/sitemap.xml").Body.String()
	assert.NotContains(t, body, "/article/"+itoa(draft.ID))
}

// 爬虫访问文章详情时拿到的是后端拼的 HTML 快照: 标题/摘要/正文都要转义,
// 草稿、私密、已删除文章一律 404, 不能让爬虫抓到不该公开的内容。
func TestArticlePrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/article/:id", (&SEO{}).ArticlePrerender)

	pub := &model.Article{
		Title:   `标题 <script>alert(1)</script>`,
		Desc:    "简介 & \"引号\"",
		Content: "第一行\n第二行 <b>加粗</b>",
		Img:     "public/uploaded/cover 1.jpg",
		Status:  model.STATUS_PUBLIC,
	}
	assert.Nil(t, env.db.Create(pub).Error)
	draft := &model.Article{Title: "草稿", Content: "x", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(draft).Error)
	deleted := &model.Article{Title: "已删除", Content: "x", Status: model.STATUS_PUBLIC, IsDelete: true}
	assert.Nil(t, env.db.Create(deleted).Error)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	w := seoRequest(t, env, fmt.Sprintf("/prerender/article/%d", pub.ID))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	assert.Contains(t, w.Header().Get("Cache-Control"), "max-age=600")

	body := w.Body.String()
	assert.Contains(t, body, "<h1>标题 &lt;script&gt;alert(1)&lt;/script&gt;</h1>")
	assert.NotContains(t, body, "<script>alert(1)</script>")
	assert.Contains(t, body, "<title>标题 &lt;script&gt;alert(1)&lt;/script&gt; - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/article/"+strconv.Itoa(pub.ID)+"\">")
	assert.Contains(t, body, "<meta name=\"description\" content=\"简介 &amp; &#34;引号&#34;\">")
	assert.Contains(t, body, "第一行\n第二行 &lt;b&gt;加粗&lt;/b&gt;")
	// 分享卡片: 封面用缩略图接口的绝对地址, 且给出 twitter 大图卡声明
	assert.Contains(t, body, "<meta property=\"og:image\" content=\"https://blog.example.com/api/thumb?name=cover+1.jpg&amp;w=1280\">")
	assert.Contains(t, body, "<meta name=\"twitter:card\" content=\"summary_large_image\">")
	assert.Contains(t, body, "<meta name=\"twitter:image\" content=\"https://blog.example.com/api/thumb?name=cover+1.jpg&amp;w=1280\">")

	for _, article := range []*model.Article{draft, deleted} {
		assert.Equal(t, http.StatusNotFound, seoRequest(t, env, fmt.Sprintf("/prerender/article/%d", article.ID)).Code)
	}
	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/article/abc").Code)
	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/article/9999").Code)
}

// 分享卡片的图片地址: 外链原样保留, 本地图片走缩略图, 空封面不出 og:image
func TestPrerenderImageURL(t *testing.T) {
	base := "https://blog.example.com"
	assert.Equal(t, "", prerenderImageURL(base, "  "))
	assert.Equal(t, "https://cdn.example.com/a.png", prerenderImageURL(base, "https://cdn.example.com/a.png"))
	assert.Equal(t, "https:"+"//cdn.example.com/a.png", prerenderImageURL(base, "//cdn.example.com/a.png"))
	assert.Equal(t, base+"/api/thumb?name=a.jpg&w=1280", prerenderImageURL(base, "/public/uploaded/a.jpg"))
	assert.Equal(t, base+"/api/thumb?name=a.jpg&w=1280", prerenderImageURL(base, "public/uploaded/a.jpg"))
	assert.Equal(t, base+"/images/cover.png", prerenderImageURL(base, "images/cover.png"))

	var b strings.Builder
	writePrerenderHead(&b, "标题", "摘要", base+"/article/1", "我的博客", "article", "")
	assert.NotContains(t, b.String(), "og:image")
	assert.NotContains(t, b.String(), "twitter:card")
}

// 没填摘要时用正文压成一行做 description, 过长按字符截断而不是按字节
func TestArticlePrerenderDescFallsBackToContent(t *testing.T) {
	long := strings.Repeat("中文", 100)
	article := &model.SitemapArticle{Content: "多行\n\n正文   " + long}
	desc := articlePrerenderDesc(article)
	assert.True(t, strings.HasPrefix(desc, "多行 正文 中文"))
	assert.NotContains(t, desc, "\n")
	assert.LessOrEqual(t, len([]rune(desc)), 161)
	assert.True(t, strings.HasSuffix(desc, "…"))
}

// 分类 / 标签快照要列出该分类或标签下的公开文章; 草稿、别的分类的文章不能混进来
func TestTermPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/category/:id", (&SEO{}).CategoryPrerender)
	env.engine.GET("/prerender/tag/:id", (&SEO{}).TagPrerender)

	category := &model.Category{Name: `分类 <b>`}
	emptyCategory := &model.Category{Name: "空分类"}
	assert.Nil(t, env.db.Create(category).Error)
	assert.Nil(t, env.db.Create(emptyCategory).Error)
	tag := &model.Tag{Name: "Go"}
	assert.Nil(t, env.db.Create(tag).Error)

	inCategory := &model.Article{Title: "分类里的公开文章", Status: model.STATUS_PUBLIC, CategoryId: category.ID}
	inDraft := &model.Article{Title: "分类里的草稿", Status: model.STATUS_DRAFT, CategoryId: category.ID}
	inTag := &model.Article{Title: "标签下的公开文章", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(inCategory).Error)
	assert.Nil(t, env.db.Create(inDraft).Error)
	assert.Nil(t, env.db.Create(inTag).Error)
	assert.Nil(t, env.db.Create(&model.ArticleTag{ArticleId: inTag.ID, TagId: tag.ID}).Error)

	w := seoRequest(t, env, fmt.Sprintf("/prerender/category/%d", category.ID))
	assert.Equal(t, http.StatusOK, w.Code)
	body := w.Body.String()
	assert.Contains(t, body, "<h1>分类 &lt;b&gt;</h1>")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/article/%d\"", inCategory.ID))
	assert.NotContains(t, body, "分类里的草稿")
	assert.NotContains(t, body, "标签下的公开文章")
	assert.Contains(t, body, "rel=\"canonical\" href=\"https://blog.example.com/categories/"+strconv.Itoa(category.ID)+"\"")
	assert.Contains(t, body, "og:type\" content=\"website\"")

	// 没有公开文章的分类仍然能打开, 给爬虫一个明确的空页面
	w = seoRequest(t, env, fmt.Sprintf("/prerender/category/%d", emptyCategory.ID))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), "暂无文章")

	w = seoRequest(t, env, fmt.Sprintf("/prerender/tag/%d", tag.ID))
	assert.Equal(t, http.StatusOK, w.Code)
	body = w.Body.String()
	assert.Contains(t, body, "<h1>Go</h1>")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/article/%d\"", inTag.ID))
	assert.NotContains(t, body, "分类里的公开文章")

	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/category/9999").Code)
	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/tag/9999").Code)
	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/category/abc").Code)
}

// 说说快照: sitemap 收录了说说地址, 爬虫必须拿到正文而不是 SPA 空壳;
// 私密说说和不存在一样 404, 正文里的 HTML 要转义。
func TestTalkPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/talk/:id", (&SEO{}).TalkPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	talk := &model.Talk{Content: "今天写了点 <script>alert(1)</script>\n第二行", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(talk).Error)
	secret := &model.Talk{Content: "私密内容", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(secret).Error)

	w := seoRequest(t, env, fmt.Sprintf("/prerender/talk/%d", talk.ID))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	assert.Contains(t, w.Header().Get("Cache-Control"), "max-age=600")

	body := w.Body.String()
	assert.Contains(t, body, "<title>今天写了点 &lt;script&gt;alert(… - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/talk/"+strconv.Itoa(talk.ID)+"\">")
	assert.Contains(t, body, "今天写了点 &lt;script&gt;alert(1)&lt;/script&gt;\n第二行")
	assert.NotContains(t, body, "<script>alert(1)</script>")

	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, fmt.Sprintf("/prerender/talk/%d", secret.ID)).Code)
	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/talk/abc").Code)
	assert.Equal(t, http.StatusNotFound, seoRequest(t, env, "/prerender/talk/9999").Code)
}

// 说说列表快照: /talks 在 sitemap 里, 爬虫要能拿到公开说说的入口;
// 私密说说不能出现, 内容和摘要里的 HTML 都要转义。
func TestTalksPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/talks", (&SEO{}).TalksPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	pub := &model.Talk{Content: "公开说说 <b>加粗</b>", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(pub).Error)
	secret := &model.Talk{Content: "私密说说", Status: model.STATUS_SECRET}
	assert.Nil(t, env.db.Create(secret).Error)

	w := seoRequest(t, env, "/prerender/talks")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	assert.Contains(t, w.Header().Get("Cache-Control"), "max-age=600")

	body := w.Body.String()
	assert.Contains(t, body, "<title>说说 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/talks\">")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/talk/%d\"", pub.ID))
	assert.Contains(t, body, "公开说说 &lt;b&gt;加粗&lt;/b&gt;")
	assert.NotContains(t, body, "<b>加粗</b>")
	assert.NotContains(t, body, "私密说说")
}

// 分类 / 标签索引页快照: 只列有公开文章的词条, 链接到详情快照, 名称转义
func TestTermIndexPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/categories", (&SEO{}).CategoriesPrerender)
	env.engine.GET("/prerender/tags", (&SEO{}).TagsPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	article := &model.Article{Title: "公开文章", Content: "正文", Status: model.STATUS_PUBLIC}
	assert.Nil(t, env.db.Create(article).Error)

	category := &model.Category{Name: "后端 <script>alert(1)</script>"}
	emptyCategory := &model.Category{Name: "空分类"}
	assert.Nil(t, env.db.Create(category).Error)
	assert.Nil(t, env.db.Create(emptyCategory).Error)
	assert.Nil(t, env.db.Model(article).Updates(map[string]any{
		"category_id": category.ID,
	}).Error)

	tag := &model.Tag{Name: "Go"}
	emptyTag := &model.Tag{Name: "空标签"}
	assert.Nil(t, env.db.Create(tag).Error)
	assert.Nil(t, env.db.Create(emptyTag).Error)
	assert.Nil(t, env.db.Create(&model.ArticleTag{ArticleId: article.ID, TagId: tag.ID}).Error)

	w := seoRequest(t, env, "/prerender/categories")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	body := w.Body.String()
	assert.Contains(t, body, "<title>分类 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/categories\">")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/categories/%d\"", category.ID))
	assert.Contains(t, body, "后端 &lt;script&gt;alert(1)&lt;/script&gt;")
	assert.NotContains(t, body, "<script>alert(1)</script>")
	assert.NotContains(t, body, "空分类")

	w = seoRequest(t, env, "/prerender/tags")
	assert.Equal(t, http.StatusOK, w.Code)
	body = w.Body.String()
	assert.Contains(t, body, "<title>标签 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/tags\">")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/tags/%d\"", tag.ID))
	assert.Contains(t, body, "Go")
	assert.NotContains(t, body, "空标签")
}

// 归档在 sitemap 里的优先级仅次于首页, 快照要按月份分组列出公开文章入口
func TestArchivesPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/archives", (&SEO{}).ArchivesPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	newer := &model.Article{Title: "新文章", Content: "正文", Status: model.STATUS_PUBLIC}
	older := &model.Article{Title: "旧文章 <b>", Content: "正文", Status: model.STATUS_PUBLIC}
	draft := &model.Article{Title: "草稿", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(newer).Error)
	assert.Nil(t, env.db.Create(older).Error)
	assert.Nil(t, env.db.Create(draft).Error)
	// 控制发布时间, 让两篇文章落在不同的月份
	assert.Nil(t, env.db.Model(newer).Update("created_at", time.Date(2024, 3, 5, 10, 0, 0, 0, time.UTC)).Error)
	assert.Nil(t, env.db.Model(older).Update("created_at", time.Date(2024, 1, 20, 10, 0, 0, 0, time.UTC)).Error)

	w := seoRequest(t, env, "/prerender/archives")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	body := w.Body.String()
	assert.Contains(t, body, "<title>归档 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/archives\">")
	assert.Contains(t, body, "<h2>2024年3月</h2>")
	assert.Contains(t, body, "<h2>2024年1月</h2>")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/article/%d\">新文章</a>", newer.ID))
	assert.Contains(t, body, "旧文章 &lt;b&gt;")
	assert.NotContains(t, body, "旧文章 <b>")
	assert.NotContains(t, body, "草稿")
}

// 首页是 sitemap 里优先级最高的页面, 快照要列出置顶 / 最新文章和站内入口
func TestHomePrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/home", (&SEO{}).HomePrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})
	env.db.Create(&model.Config{Key: "website_intro", Value: "记录 <思考>"})

	pinned := &model.Article{Title: "置顶文章", Desc: "置顶摘要", IsTop: true, Status: model.STATUS_PUBLIC}
	newer := &model.Article{Title: "新文章 <b>", Desc: "新文章摘要", Status: model.STATUS_PUBLIC}
	draft := &model.Article{Title: "草稿", Status: model.STATUS_DRAFT}
	assert.Nil(t, env.db.Create(pinned).Error)
	assert.Nil(t, env.db.Create(newer).Error)
	assert.Nil(t, env.db.Create(draft).Error)

	w := seoRequest(t, env, "/prerender/home")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	body := w.Body.String()
	assert.Contains(t, body, "<title>我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/\">")
	assert.Contains(t, body, "记录 &lt;思考&gt;")
	assert.NotContains(t, body, "记录 <思考>")
	assert.Contains(t, body, fmt.Sprintf("href=\"https://blog.example.com/article/%d\">置顶文章</a>", pinned.ID))
	assert.Contains(t, body, "新文章 &lt;b&gt;")
	assert.Contains(t, body, "置顶摘要")
	assert.NotContains(t, body, "草稿")
	// 置顶优先, 即使新文章发布时间更晚 ("新文章" 是 "最新文章" 标题的子串, 用完整锚文本定位)
	assert.Less(t,
		strings.Index(body, ">置顶文章</a>"),
		strings.Index(body, ">新文章 &lt;b&gt;</a>"),
		"置顶文章应排在最新文章前面")
	for _, path := range []string{"/archives", "/categories", "/tags", "/talks", "/links", "/about", "/message"} {
		assert.Contains(t, body, "href=\"https://blog.example.com"+path+"\"")
	}
}

// 友链页在 sitemap 里, 快照要列出全部友链, 名称 / 简介 / 地址都要转义
func TestLinksPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/links", (&SEO{}).LinksPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	link := &model.FriendLink{Name: "友链 <b>", Address: "https://x.example/?a=1&b=2", Intro: "介绍 & 更多"}
	assert.Nil(t, env.db.Create(link).Error)

	w := seoRequest(t, env, "/prerender/links")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	body := w.Body.String()
	assert.Contains(t, body, "<title>友情链接 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/links\">")
	assert.Contains(t, body, "href=\"https://x.example/?a=1&amp;b=2\"")
	assert.Contains(t, body, "友链 &lt;b&gt;")
	assert.Contains(t, body, "介绍 &amp; 更多")
	assert.NotContains(t, body, "友链 <b>")
}

// 关于页正文是 Markdown, 快照渲染成安全的 HTML: 结构保留, 原始 HTML 不透传
func TestAboutPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/about", (&SEO{}).AboutPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})
	env.db.Create(&model.Config{Key: "about", Value: "# 关于我\n\n[站点](https://example.com) <script>alert(1)</script> 你好"})

	w := seoRequest(t, env, "/prerender/about")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	body := w.Body.String()
	assert.Contains(t, body, "<title>关于 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/about\">")
	// Markdown 结构正常渲染, 链接可被爬虫跟随
	assert.Contains(t, body, "<h1>关于我</h1>")
	assert.Contains(t, body, "<a href=\"https://example.com\">站点</a>")
	// 原始 HTML 不放行 (安全渲染器会替换成注释)
	assert.NotContains(t, body, "<script>alert(1)</script>")
	// meta description 去掉 Markdown 标记: 链接缩成链接文字, 不留 # 和 [](...)
	assert.Contains(t, body, "<meta name=\"description\" content=\"关于我 站点")
	assert.NotContains(t, body, "](https://example.com)")

	// 没填关于信息时也返回 200, 明确写「暂无内容」而不是空 body
	assert.Nil(t, env.db.Model(&model.Config{}).Where("key = ?", "about").Update("value", "").Error)
	w = seoRequest(t, env, "/prerender/about")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), "暂无内容")
}

// 留言页在 sitemap 里, 快照只列审核通过的留言; 内容入库前已经转过义, 不能再转一层
func TestMessagePrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/message", (&SEO{}).MessagePrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	// 真实留言在 SaveMessage 里做过一次 HTML 转义, 前台展示前再解码
	approved := &model.Message{Nickname: "访客 <b>", Content: "你好 &amp; &lt;script&gt;alert(1)&lt;/script&gt;", IsReview: true}
	// 历史数据里可能有没转过义的原始内容, 快照同样要按文本安全输出
	legacy := &model.Message{Nickname: "老数据", Content: "裸 <i>HTML</i>", IsReview: true}
	pending := &model.Message{Nickname: "待审", Content: "还没审核", IsReview: false}
	assert.Nil(t, env.db.Create(approved).Error)
	assert.Nil(t, env.db.Create(legacy).Error)
	assert.Nil(t, env.db.Create(pending).Error)

	w := seoRequest(t, env, "/prerender/message")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	body := w.Body.String()
	assert.Contains(t, body, "<title>留言 - 我的博客</title>")
	assert.Contains(t, body, "<link rel=\"canonical\" href=\"https://blog.example.com/message\">")
	assert.Contains(t, body, "访客 &lt;b&gt;")
	// 只保留一层转义: 不能出现 &amp;amp; / &amp;lt; 这类双重转义
	assert.Contains(t, body, "你好 &amp; &lt;script&gt;alert(1)&lt;/script&gt;")
	assert.NotContains(t, body, "&amp;amp;")
	assert.NotContains(t, body, "&amp;lt;")
	assert.Contains(t, body, "裸 &lt;i&gt;HTML&lt;/i&gt;")
	assert.NotContains(t, body, "<i>HTML</i>")
	assert.NotContains(t, body, "<script>alert(1)</script>")
	assert.NotContains(t, body, "还没审核")
}

// 专栏页的爬虫快照: 索引列出全部专栏, ?name= 输出专栏内文章;
// 草稿 / 私密 / 回收站的文章都不能出现在快照里
func TestSeriesPrerender(t *testing.T) {
	t.Setenv("SITE_URL", "https://blog.example.com")
	env := newTestEnv(t)
	env.engine.GET("/prerender/series", (&SEO{}).SeriesPrerender)
	env.db.Create(&model.Config{Key: "website_name", Value: "我的博客"})

	series := "Go 进阶 <&>"
	first := &model.Article{Title: "系列一 <b>", Status: model.STATUS_PUBLIC, Series: series, SeriesOrder: 1}
	second := &model.Article{Title: "系列二", Status: model.STATUS_PUBLIC, Series: series, SeriesOrder: 2}
	draft := &model.Article{Title: "草稿", Status: model.STATUS_DRAFT, Series: series, SeriesOrder: 3}
	hidden := &model.Article{Title: "私密", Status: model.STATUS_SECRET, Series: series, SeriesOrder: 4}
	deleted := &model.Article{Title: "回收站", Status: model.STATUS_PUBLIC, Series: series, IsDelete: true}
	other := &model.Article{Title: "别的专栏", Status: model.STATUS_PUBLIC, Series: "Vue 实战", SeriesOrder: 1}
	for _, a := range []*model.Article{first, second, draft, hidden, deleted, other} {
		assert.Nil(t, env.db.Create(a).Error)
	}

	// 索引页: 两个专栏, 篇数只算公开文章
	w := seoRequest(t, env, "/prerender/series")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "text/html")
	assert.Equal(t, "public, max-age=600", w.Header().Get("Cache-Control"))
	body := w.Body.String()
	assert.Contains(t, body, "<h1>专栏</h1>")
	assert.Contains(t, body, htmlEscape(series))
	assert.Contains(t, body, htmlEscape("/series?name="+url.QueryEscape(series)))
	assert.Contains(t, body, "2 篇")
	assert.Contains(t, body, "Vue 实战")
	assert.NotContains(t, body, "<h1>草稿</h1>")

	// 详情页: 按专栏序号排序, 名字和标题都转义
	w = seoRequest(t, env, "/prerender/series?name="+url.QueryEscape(series))
	assert.Equal(t, http.StatusOK, w.Code)
	body = w.Body.String()
	assert.Contains(t, body, "<h1>专栏 · "+htmlEscape(series)+"</h1>")
	firstLink := fmt.Sprintf(`<li><a href="https://blog.example.com/article/%d">系列一 &lt;b&gt;</a>`, first.ID)
	secondLink := fmt.Sprintf(`<li><a href="https://blog.example.com/article/%d">系列二</a>`, second.ID)
	assert.Contains(t, body, firstLink)
	assert.Contains(t, body, secondLink)
	assert.Less(t, strings.Index(body, firstLink), strings.Index(body, secondLink))
	for _, a := range []*model.Article{draft, hidden, deleted} {
		assert.NotContains(t, body, fmt.Sprintf("/article/%d", a.ID))
	}

	// 空专栏 / 不存在的专栏: 200 + 暂无内容, 爬虫不会停在错误页
	w = seoRequest(t, env, "/prerender/series?name=不存在的专栏")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Body.String(), "暂无内容")
}

func htmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&#34;", "'", "&#39;").Replace(s)
}
