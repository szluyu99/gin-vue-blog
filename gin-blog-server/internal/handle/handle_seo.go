package handle

import (
	"bytes"
	"crypto/md5"
	"encoding/hex"
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"html"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"
	gmhtml "github.com/yuin/goldmark/renderer/html"
	"gorm.io/gorm"
)

/*
站点级输出: sitemap.xml / rss.xml / robots.txt

纯前端 SPA 对爬虫不友好(拿到的只有空壳 HTML), 这三个接口由后端按数据库
里的公开文章直接生成 XML, nginx 把三个路径转发到后端即可。

站点地址优先用环境变量 SITE_URL(例如 https://blog.example.com), 没配置时
用请求的 Host 拼; 反向代理后面要保证 nginx 传了 X-Forwarded-Proto。
*/

type SEO struct{}

// 固定页面, 和前台 router.js 里的公开路由保持一致
var seoStaticPages = []struct {
	Path     string
	Priority string
}{
	{"/", "1.0"},
	{"/archives", "0.8"},
	{"/categories", "0.7"},
	{"/tags", "0.7"},
	{"/series", "0.6"},
	{"/talks", "0.6"},
	{"/links", "0.5"},
	{"/about", "0.5"},
	{"/message", "0.5"},
}

// 站点地图最多输出多少篇文章: 再多应该分片, 这里按个人博客的量级取一个上限
const sitemapMaxArticles = 2000

// 说说同理, 单独给一个上限
const sitemapMaxTalks = 2000

// 分类 / 标签快照最多列出多少篇文章: 先给爬虫足够多的入口, 不做分页
const prerenderListLimit = 50

// 归档快照最多列出多少篇文章: 归档页按时间轴展示全部文章, 快照取最近的一批
// 就够爬虫顺着入口抓, 完整列表在 sitemap 里
const prerenderArchiveLimit = 500

// 首页快照列出多少篇文章: 前台首屏一页 8 条, 多给一些入口, 其余由归档页接住
const prerenderHomeArticles = 20

// 留言页快照列出最近多少条审核通过的留言
const prerenderMessageLimit = 50

func siteBaseURL(c *gin.Context) string {
	if site := strings.TrimSpace(os.Getenv("SITE_URL")); site != "" {
		return strings.TrimRight(site, "/")
	}
	scheme := c.GetHeader("X-Forwarded-Proto")
	if scheme != "http" && scheme != "https" {
		scheme = "http"
	}
	host := c.Request.Host
	if host == "" {
		host = "localhost"
	}
	return scheme + "://" + host
}

/*
邮件里的链接必须用可信的站点地址

siteBaseURL 在没配 SITE_URL 时会退回请求的 Host, 这对 sitemap / RSS 这类
当次请求的输出没问题; 但邮件链接不能这样做 —— Host 完全由客户端控制,
攻击者发一条 Host: evil.example 的找回密码请求, 受害者收到的邮件链接就指向
攻击者的服务器, 点开时一次性 code 直接泄露, 账号被接管。注册验证链接同理。

可信地址只来自配置: SITE_URL, 其次是后台已经配好的跨域白名单
(AllowedOrigins, 同样是站点自己的域名)。两者都没有时宁可不发信,
也不能拼一个客户端能控制的地址。
*/
func trustedSiteBaseURL() (string, bool) {
	valid := func(site string) bool {
		return strings.HasPrefix(site, "http://") || strings.HasPrefix(site, "https://")
	}
	if site := strings.TrimSpace(os.Getenv("SITE_URL")); valid(site) {
		return strings.TrimRight(site, "/"), true
	}
	if g.Conf != nil {
		for _, origin := range g.Conf.Server.AllowedOrigins {
			origin = strings.TrimSpace(origin)
			// 白名单里可能有 "*" 或别的写法, 只有完整的 http(s) 地址能放进邮件
			if valid(origin) {
				return strings.TrimRight(origin, "/"), true
			}
		}
	}
	return "", false
}

// @Summary 站点地图
// @Description 生成 sitemap.xml, 供搜索引擎抓取公开文章、公开说说、有公开文章的分类/标签页与固定页面
// @Tags SEO
// @Produce application/xml
// @Success 200 {string} string "sitemap.xml"
// @Router /sitemap.xml [get]
func (*SEO) Sitemap(c *gin.Context) {
	base := siteBaseURL(c)
	articles, err := model.GetPublicArticlesForFeed(GetDB(c), sitemapMaxArticles)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	talks, err := model.GetPublicTalksForSitemap(GetDB(c), sitemapMaxTalks)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	// 分类 / 标签详情页也是可抓取的入口, 只要下面还有公开文章就收进来
	categories, err := model.GetPublicCategoriesForSitemap(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	tags, err := model.GetPublicTagsForSitemap(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	// 专栏页同样是有公开文章的入口; 专栏名放在 query 里, 前后端都用 url 编码
	seriesList, err := model.GetSeriesList(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	var b strings.Builder
	b.WriteString("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
	b.WriteString("<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n")
	for _, page := range seoStaticPages {
		b.WriteString("  <url><loc>")
		b.WriteString(html.EscapeString(base + page.Path))
		b.WriteString("</loc><priority>")
		b.WriteString(page.Priority)
		b.WriteString("</priority></url>\n")
	}
	for _, category := range categories {
		b.WriteString("  <url><loc>")
		b.WriteString(html.EscapeString(base + "/categories/" + strconv.Itoa(category.ID)))
		b.WriteString("</loc><priority>0.6</priority></url>\n")
	}
	for _, tag := range tags {
		b.WriteString("  <url><loc>")
		b.WriteString(html.EscapeString(base + "/tags/" + strconv.Itoa(tag.ID)))
		b.WriteString("</loc><priority>0.5</priority></url>\n")
	}
	for _, series := range seriesList {
		b.WriteString("  <url><loc>")
		b.WriteString(html.EscapeString(base + "/series?name=" + url.QueryEscape(series.Name)))
		b.WriteString("</loc><priority>0.5</priority></url>\n")
	}
	for _, article := range articles {
		b.WriteString("  <url><loc>")
		b.WriteString(html.EscapeString(base + "/article/" + strconv.Itoa(article.ID)))
		b.WriteString("</loc><lastmod>")
		b.WriteString(article.UpdatedAt.Format(time.RFC3339))
		b.WriteString("</lastmod></url>\n")
	}
	for _, talk := range talks {
		b.WriteString("  <url><loc>")
		b.WriteString(html.EscapeString(base + "/talk/" + strconv.Itoa(talk.ID)))
		b.WriteString("</loc><lastmod>")
		b.WriteString(talk.UpdatedAt.Format(time.RFC3339))
		b.WriteString("</lastmod></url>\n")
	}
	b.WriteString("</urlset>\n")

	writeFeedWithETag(c, "application/xml; charset=utf-8", b.String())
}

// 订阅地址里的可选 id: 空串表示不筛选, 其它必须是正整数
func parseFeedQueryID(raw string) (int, error) {
	if raw == "" {
		return 0, nil
	}
	id, err := strconv.Atoi(raw)
	if err != nil || id <= 0 {
		return 0, userErr("id 不合法")
	}
	return id, nil
}

// @Summary RSS 订阅
// @Description 最新 20 篇公开文章的 RSS 2.0 订阅源; 传 series / tag_id / category_id 时只输出对应范围的文章
// @Tags SEO
// @Produce application/rss+xml
// @Param series query string false "专栏名称"
// @Param tag_id query int false "标签 ID"
// @Param category_id query int false "分类 ID"
// @Success 200 {string} string "rss.xml"
// @Router /rss.xml [get]
func (*SEO) RSS(c *gin.Context) {
	base := siteBaseURL(c)
	db := GetDB(c)
	series := strings.TrimSpace(c.Query("series"))
	// 写坏的 id (abc / 0 / 负数) 直接报错: 忽略掉会悄悄退回全站订阅,
	// 用户以为订阅的是某个标签, 实际收到全部文章
	tagId, err := parseFeedQueryID(c.Query("tag_id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, userErr("标签 ID 不合法"))
		return
	}
	categoryId, err := parseFeedQueryID(c.Query("category_id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, userErr("分类 ID 不合法"))
		return
	}

	// 三种范围同时传时按 series > tag > category 取第一个, 不叠成「与」条件:
	// 订阅地址只该有一个语义, 叠起来查不到东西时用户会以为订阅坏了
	var tagName, categoryName string
	var articles []model.SitemapArticle
	switch {
	case series != "":
		articles, err = model.GetPublicArticlesForRSSBySeries(db, series, 20)
	case tagId > 0:
		tag, tagErr := model.GetTagById(db, tagId)
		if tagErr != nil {
			if errors.Is(tagErr, gorm.ErrRecordNotFound) {
				ReturnError(c, g.ErrRequest, userErr("标签不存在"))
				return
			}
			ReturnError(c, g.ErrDbOp, tagErr)
			return
		}
		tagName = tag.Name
		articles, err = model.GetPublicArticlesForRSSByTag(db, tagId, 20)
	case categoryId > 0:
		category, categoryErr := model.GetCategoryById(db, categoryId)
		if categoryErr != nil {
			if errors.Is(categoryErr, gorm.ErrRecordNotFound) {
				ReturnError(c, g.ErrRequest, userErr("分类不存在"))
				return
			}
			ReturnError(c, g.ErrDbOp, categoryErr)
			return
		}
		categoryName = category.Name
		articles, err = model.GetPublicArticlesForRSSByCategory(db, categoryId, 20)
	default:
		articles, err = model.GetPublicArticlesForRSS(db, 20)
	}
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}
	siteIntro := model.GetConfig(db, "website_intro")

	// 分类名一次查回来: 20 篇文章挨个查会多出 20 条 SQL
	categoryIDs := make([]int, 0, len(articles))
	seen := make(map[int]bool, len(articles))
	for _, article := range articles {
		if article.CategoryId != 0 && !seen[article.CategoryId] {
			seen[article.CategoryId] = true
			categoryIDs = append(categoryIDs, article.CategoryId)
		}
	}
	categoryNames, err := model.GetCategoryNamesByIDs(db, categoryIDs)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	var b strings.Builder
	b.WriteString("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
	b.WriteString("<rss version=\"2.0\" xmlns:content=\"http://purl.org/rss/1.0/modules/content/\" xmlns:atom=\"http://www.w3.org/2005/Atom\">\n<channel>\n")
	// atom:link rel=self 告诉阅读器订阅源自己的地址, 换域名/镜像时能跟着更新;
	// 单专栏订阅要带上 series, 否则阅读器刷新时会把订阅退回成全站
	feedURL := base + "/rss.xml"
	feedTitle := siteName
	channelLink := base
	switch {
	case series != "":
		feedURL += "?series=" + url.QueryEscape(series)
		feedTitle = series + " - " + siteName
		channelLink = base + "/series?name=" + url.QueryEscape(series)
	case tagId > 0:
		feedURL += "?tag_id=" + strconv.Itoa(tagId)
		feedTitle = tagName + " - " + siteName
		channelLink = base + "/tags/" + strconv.Itoa(tagId)
	case categoryId > 0:
		feedURL += "?category_id=" + strconv.Itoa(categoryId)
		feedTitle = categoryName + " - " + siteName
		channelLink = base + "/categories/" + strconv.Itoa(categoryId)
	}
	b.WriteString("<atom:link href=\"")
	b.WriteString(html.EscapeString(feedURL))
	b.WriteString("\" rel=\"self\" type=\"application/rss+xml\" />\n")
	writeXMLTag(&b, "title", feedTitle)
	writeXMLTag(&b, "link", channelLink)
	writeXMLTag(&b, "description", siteIntro)
	writeXMLTag(&b, "language", "zh-CN")
	// lastBuildDate 表示「内容最后一次变化的时间」, 不是本次响应的时间:
	// 用 time.Now() 会让每次请求的正文都不一样, ETag 永远匹配不上, 轮询只能
	// 每次重传全文。取最新一篇的更新时间, 内容不变时 ETag 稳定。
	var lastBuild time.Time
	for _, article := range articles {
		if article.UpdatedAt.After(lastBuild) {
			lastBuild = article.UpdatedAt
		}
	}
	if !lastBuild.IsZero() {
		writeXMLTag(&b, "lastBuildDate", lastBuild.Format(time.RFC1123Z))
	}
	for _, article := range articles {
		link := base + "/article/" + strconv.Itoa(article.ID)
		desc := article.Desc
		if desc == "" {
			// 有些文章没填摘要, 空 description 会让某些阅读器显示成空白卡片
			desc = article.Title
		}
		b.WriteString("<item>\n")
		writeXMLTag(&b, "title", article.Title)
		writeXMLTag(&b, "link", link)
		b.WriteString("<guid isPermaLink=\"true\">")
		b.WriteString(html.EscapeString(link))
		b.WriteString("</guid>\n")
		writeXMLTag(&b, "description", desc)
		if name := categoryNames[article.CategoryId]; name != "" {
			writeXMLTag(&b, "category", name)
		}
		if content := rssContentCDATA(article.Content, base); content != "" {
			b.WriteString("<content:encoded><![CDATA[")
			b.WriteString(content)
			b.WriteString("]]></content:encoded>\n")
		}
		writeXMLTag(&b, "pubDate", article.CreatedAt.Format(time.RFC1123Z))
		b.WriteString("</item>\n")
	}
	b.WriteString("</channel>\n</rss>\n")

	writeFeedWithETag(c, "application/rss+xml; charset=utf-8", b.String())
}

// @Summary robots.txt
// @Description 允许抓取公开页面, 禁止抓取后台, 并声明 sitemap 地址
// @Tags SEO
// @Produce text/plain
// @Success 200 {string} string "robots.txt"
// @Router /robots.txt [get]
func (*SEO) Robots(c *gin.Context) {
	base := siteBaseURL(c)
	body := "User-agent: *\n" +
		"Disallow: /admin\n" +
		"Disallow: /api\n" +
		// 快照是给爬虫看 /article 时由 nginx 内转的, 原始快照地址不该单独被收录
		"Disallow: /prerender\n" +
		"Disallow: /swagger\n" +
		"Allow: /\n\n" +
		"Sitemap: " + base + "/sitemap.xml\n"
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(body))
}

// @Summary 文章 HTML 快照(爬虫)
// @Description SPA 首页对爬虫只有空壳, Nginx 按 UA 把搜索引擎爬虫转发到这里; 只输出公开文章, 正文经过 HTML 转义
// @Tags SEO
// @Produce html
// @Param id path int true "文章 ID"
// @Success 200 {string} string "文章 HTML 页面"
// @Failure 404 {string} string "文章不存在"
// @Router /prerender/article/{id} [get]
func (*SEO) ArticlePrerender(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.String(http.StatusNotFound, "文章不存在")
		return
	}
	db := GetDB(c)
	article, err := model.GetPublicArticleByID(db, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.String(http.StatusNotFound, "文章不存在")
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/article/" + strconv.Itoa(article.ID)
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}
	desc := articlePrerenderDesc(article)

	var b strings.Builder
	writePrerenderHead(&b, article.Title+" - "+siteName, desc, url, siteName, "article", prerenderImageURL(base, article.Img))
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<article>\n<h1>")
	b.WriteString(html.EscapeString(article.Title))
	b.WriteString("</h1>\n<p><time datetime=\"")
	b.WriteString(article.CreatedAt.Format(time.RFC3339))
	b.WriteString("\">")
	b.WriteString(article.CreatedAt.Format("2006-01-02"))
	b.WriteString("</time></p>\n")
	if desc != "" {
		b.WriteString("<p>")
		b.WriteString(html.EscapeString(desc))
		b.WriteString("</p>\n")
	}
	b.WriteString("<pre style=\"white-space:pre-wrap;word-break:break-word\">")
	b.WriteString(html.EscapeString(article.Content))
	b.WriteString("</pre>\n</article>\n<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读全文</a></p>\n</main>\n</body>\n</html>\n")

	// 抓取频率不高, 缓存 10 分钟; 文章更新后最多 10 分钟爬虫就能看到新版本
	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 说说 HTML 快照(爬虫)
// @Description 说说详情对爬虫输出纯 HTML; sitemap 已经收录了说说地址, 再给 SPA 空壳爬虫抓不到内容
// @Tags SEO
// @Produce html
// @Param id path int true "说说 ID"
// @Success 200 {string} string "说说 HTML 页面"
// @Failure 404 {string} string "说说不存在"
// @Router /prerender/talk/{id} [get]
func (*SEO) TalkPrerender(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.String(http.StatusNotFound, "说说不存在")
		return
	}

	db := GetDB(c)
	talk, err := model.GetBlogTalk(db, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// 私密说说和不存在一样处理, 不能借快照接口探测
			c.String(http.StatusNotFound, "说说不存在")
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/talk/" + strconv.Itoa(talk.ID)
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}
	// 说说没有标题: 取正文开头做标题和摘要, 和前台详情页的分享元信息同一口径
	plain := strings.Join(strings.Fields(talk.Content), " ")
	runes := []rune(plain)
	title := "说说"
	if len(runes) > 20 {
		title = string(runes[:20]) + "…"
	} else if len(runes) > 0 {
		title = plain
	}
	desc := plain
	if len(runes) > 160 {
		desc = string(runes[:160]) + "…"
	}

	var b strings.Builder
	writePrerenderHead(&b, title+" - "+siteName, desc, url, siteName, "article", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<article>\n<h1>")
	b.WriteString(html.EscapeString(title))
	b.WriteString("</h1>\n<p>")
	if talk.Nickname != "" {
		b.WriteString(html.EscapeString(talk.Nickname))
		b.WriteString(" · ")
	}
	b.WriteString("<time datetime=\"")
	b.WriteString(talk.CreatedAt.Format(time.RFC3339))
	b.WriteString("\">")
	b.WriteString(talk.CreatedAt.Format("2006-01-02"))
	b.WriteString("</time></p>\n")
	b.WriteString("<pre style=\"white-space:pre-wrap;word-break:break-word\">")
	b.WriteString(html.EscapeString(talk.Content))
	b.WriteString("</pre>\n</article>\n<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读全文</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 说说列表 HTML 快照(爬虫)
// @Description 说说列表对爬虫输出纯 HTML, 列出最近的公开说说入口; /talks 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "说说列表 HTML 页面"
// @Router /prerender/talks [get]
func (*SEO) TalksPrerender(c *gin.Context) {
	db := GetDB(c)
	// 和分类 / 标签快照一样只给入口, 不做分页
	talks, _, err := model.GetBlogTalkList(db, 1, prerenderListLimit)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/talks"
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}

	var b strings.Builder
	writePrerenderHead(&b, "说说 - "+siteName, "最近的说说", url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>说说</h1>\n")
	if len(talks) == 0 {
		b.WriteString("<p>暂无说说</p>\n")
	} else {
		b.WriteString("<ul>\n")
		for _, talk := range talks {
			b.WriteString("<li><a href=\"")
			b.WriteString(html.EscapeString(base + "/talk/" + strconv.Itoa(talk.ID)))
			b.WriteString("\">")
			b.WriteString(html.EscapeString(talkPrerenderSnippet(talk.Content, 60)))
			b.WriteString("</a> <time datetime=\"")
			b.WriteString(talk.CreatedAt.Format(time.RFC3339))
			b.WriteString("\">")
			b.WriteString(talk.CreatedAt.Format("2006-01-02"))
			b.WriteString("</time></li>\n")
		}
		b.WriteString("</ul>\n")
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 归档 HTML 快照(爬虫)
// @Description 归档页对爬虫输出纯 HTML, 按月份列出公开文章入口; /archives 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "归档 HTML 页面"
// @Router /prerender/archives [get]
func (*SEO) ArchivesPrerender(c *gin.Context) {
	db := GetDB(c)
	// 归档页本身分页, 快照只给最近的入口; 完整文章列表 sitemap 里都有
	articles, err := model.GetPublicArticlesForFeed(db, prerenderArchiveLimit)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/archives"
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}

	var b strings.Builder
	writePrerenderHead(&b, "归档 - "+siteName, "按时间归档的文章", url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>归档</h1>\n")
	if len(articles) == 0 {
		b.WriteString("<p>暂无文章</p>\n")
	} else {
		// 已按发布时间倒序, 顺序遍历按月分组即可
		currentMonth := ""
		for _, article := range articles {
			month := article.CreatedAt.Format("2006年1月")
			if month != currentMonth {
				if currentMonth != "" {
					b.WriteString("</ul>\n")
				}
				b.WriteString("<h2>")
				b.WriteString(html.EscapeString(month))
				b.WriteString("</h2>\n<ul>\n")
				currentMonth = month
			}
			b.WriteString("<li><time datetime=\"")
			b.WriteString(article.CreatedAt.Format("2006-01-02"))
			b.WriteString("\">")
			b.WriteString(article.CreatedAt.Format("01-02"))
			b.WriteString("</time> <a href=\"")
			b.WriteString(html.EscapeString(base + "/article/" + strconv.Itoa(article.ID)))
			b.WriteString("\">")
			b.WriteString(html.EscapeString(article.Title))
			b.WriteString("</a></li>\n")
		}
		b.WriteString("</ul>\n")
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 首页 HTML 快照(爬虫)
// @Description 首页对爬虫输出纯 HTML, 列出最新文章和站内索引页入口; / 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "首页 HTML 页面"
// @Router /prerender/home [get]
func (*SEO) HomePrerender(c *gin.Context) {
	db := GetDB(c)
	// 和前台首页同序: 置顶优先, 其余按发布时间倒序
	articles, err := model.GetPublicArticlesForHome(db, prerenderHomeArticles)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/"
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}
	intro := strings.Join(strings.Fields(model.GetConfig(db, "website_intro")), " ")
	desc := intro
	if desc == "" {
		desc = siteName + " 的最新文章"
	}

	var b strings.Builder
	writePrerenderHead(&b, siteName, desc, url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>")
	b.WriteString(html.EscapeString(siteName))
	b.WriteString("</h1>\n")
	if intro != "" {
		b.WriteString("<p>")
		b.WriteString(html.EscapeString(intro))
		b.WriteString("</p>\n")
	}
	b.WriteString("<h2>最新文章</h2>\n")
	if len(articles) == 0 {
		b.WriteString("<p>暂无文章</p>\n")
	} else {
		b.WriteString("<ul>\n")
		for _, article := range articles {
			b.WriteString("<li><a href=\"")
			b.WriteString(html.EscapeString(base + "/article/" + strconv.Itoa(article.ID)))
			b.WriteString("\">")
			b.WriteString(html.EscapeString(article.Title))
			b.WriteString("</a> <time datetime=\"")
			b.WriteString(article.CreatedAt.Format(time.RFC3339))
			b.WriteString("\">")
			b.WriteString(article.CreatedAt.Format("2006-01-02"))
			b.WriteString("</time>")
			if snippet := articlePrerenderDesc(&article); snippet != "" {
				b.WriteString(" <span>")
				b.WriteString(html.EscapeString(snippet))
				b.WriteString("</span>")
			}
			b.WriteString("</li>\n")
		}
		b.WriteString("</ul>\n")
	}
	// 爬虫从首页继续抓站内其他入口, 不用只依赖 sitemap
	b.WriteString("<nav>\n")
	for _, entry := range []struct{ path, label string }{
		{"/archives", "归档"}, {"/categories", "分类"}, {"/tags", "标签"},
		{"/talks", "说说"}, {"/links", "友链"}, {"/about", "关于"}, {"/message", "留言"},
	} {
		b.WriteString("<a href=\"")
		b.WriteString(html.EscapeString(base + entry.path))
		b.WriteString("\">")
		b.WriteString(html.EscapeString(entry.label))
		b.WriteString("</a>\n")
	}
	b.WriteString("</nav>\n")
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 友链页 HTML 快照(爬虫)
// @Description 友链页对爬虫输出纯 HTML, 列出全部友情链接; /links 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "友链 HTML 页面"
// @Router /prerender/links [get]
func (*SEO) LinksPrerender(c *gin.Context) {
	db := GetDB(c)
	// 友链数量有限, 一次取全, 不做分页
	links, _, err := model.GetLinkList(db, 1, model.PageSizeAll, "")
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/links"
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}

	var b strings.Builder
	writePrerenderHead(&b, "友情链接 - "+siteName, "友情链接", url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>友情链接</h1>\n")
	if len(links) == 0 {
		b.WriteString("<p>暂无友情链接</p>\n")
	} else {
		b.WriteString("<ul>\n")
		for _, link := range links {
			b.WriteString("<li><a href=\"")
			b.WriteString(html.EscapeString(link.Address))
			b.WriteString("\">")
			b.WriteString(html.EscapeString(link.Name))
			b.WriteString("</a>")
			if intro := strings.Join(strings.Fields(link.Intro), " "); intro != "" {
				b.WriteString(" <span>")
				b.WriteString(html.EscapeString(intro))
				b.WriteString("</span>")
			}
			b.WriteString("</li>\n")
		}
		b.WriteString("</ul>\n")
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 关于页 HTML 快照(爬虫)
// @Description 关于页对爬虫输出纯 HTML, 正文为转义后的 Markdown 原文; /about 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "关于 HTML 页面"
// @Router /prerender/about [get]
func (*SEO) AboutPrerender(c *gin.Context) {
	db := GetDB(c)
	// 关于页是管理员写的 Markdown。用不带 WithUnsafe 的渲染器输出 HTML:
	// 标题 / 列表 / 链接对搜索引擎更友好, 原始 HTML 会被忽略, 没有注入面。
	about := strings.TrimSpace(model.GetConfig(db, g.CONFIG_ABOUT))

	base := siteBaseURL(c)
	url := base + "/about"
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}
	desc := prerenderPlainText(about, 160)
	if desc == "" {
		desc = "关于 " + siteName
	}

	var b strings.Builder
	writePrerenderHead(&b, "关于 - "+siteName, desc, url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>关于</h1>\n")
	if about == "" {
		b.WriteString("<p>暂无内容</p>\n")
	} else {
		var rendered bytes.Buffer
		if err := safePrerenderMarkdown.Convert([]byte(about), &rendered); err != nil {
			// 极少见: 渲染失败退回转义后的原文, 不让快照直接 500
			rendered.Reset()
			rendered.WriteString("<pre style=\"white-space:pre-wrap;word-break:break-word\">")
			rendered.WriteString(html.EscapeString(about))
			rendered.WriteString("</pre>\n")
		}
		b.WriteString(rendered.String())
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 留言页 HTML 快照(爬虫)
// @Description 留言页对爬虫输出纯 HTML, 列出最近审核通过的留言; /message 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "留言 HTML 页面"
// @Router /prerender/message [get]
func (*SEO) MessagePrerender(c *gin.Context) {
	db := GetDB(c)
	// 和前台弹幕墙同口径: 只取审核通过的留言, 不带 IP / 属地
	messages, err := model.GetPublicMessages(db, prerenderMessageLimit)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	url := base + "/message"
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}

	var b strings.Builder
	writePrerenderHead(&b, "留言 - "+siteName, "留言板", url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>留言</h1>\n")
	if len(messages) == 0 {
		b.WriteString("<p>暂无留言</p>\n")
	} else {
		b.WriteString("<ul>\n")
		for _, message := range messages {
			b.WriteString("<li><time datetime=\"")
			b.WriteString(message.CreatedAt.Format(time.RFC3339))
			b.WriteString("\">")
			b.WriteString(message.CreatedAt.Format("2006-01-02"))
			b.WriteString("</time> <strong>")
			b.WriteString(html.EscapeString(message.Nickname))
			b.WriteString("</strong> <span>")
			// 留言入库前已经做过一次 HTML 转义(前台展示时再解码), 直接再转义会双重转义;
			// 先解码再转义, 把历史数据里可能存在的原始 HTML 也统一归一到一层转义
			b.WriteString(html.EscapeString(html.UnescapeString(message.Content)))
			b.WriteString("</span></li>\n")
		}
		b.WriteString("</ul>\n")
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

/*
描述用的纯文本: 去掉 Markdown 链接语法和标题 / 强调标记再截断。
直接用原文会得到 "# 关于我 [站点](https://...)" 这样的 meta description;
和前台关于页的摘要处理保持一致 (同样去掉这些标记, 额外把链接缩成链接文字)。
*/
var (
	prerenderMarkdownLink    = regexp.MustCompile(`\[([^\]]*)\]\([^)]*\)`)
	prerenderMarkdownMarkers = regexp.MustCompile("[#*>`_~-]+")
)

func prerenderPlainText(markdown string, max int) string {
	plain := prerenderMarkdownLink.ReplaceAllString(markdown, "$1")
	plain = prerenderMarkdownMarkers.ReplaceAllString(plain, " ")
	return talkPrerenderSnippet(plain, max)
}

// 列表里每条只说开头: 空白压成单个空格, 超长按字符截断
func talkPrerenderSnippet(content string, max int) string {
	plain := strings.Join(strings.Fields(content), " ")
	runes := []rune(plain)
	if len(runes) > max {
		return string(runes[:max]) + "…"
	}
	return plain
}

// @Summary 分类列表 HTML 快照(爬虫)
// @Description 分类索引页对爬虫输出纯 HTML, 列出有公开文章的分类; /categories 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "分类列表 HTML 页面"
// @Router /prerender/categories [get]
func (*SEO) CategoriesPrerender(c *gin.Context) {
	(&SEO{}).prerenderTermIndex(c, "category")
}

// @Summary 专栏页 HTML 快照(爬虫)
// @Description 专栏索引与专栏详情对爬虫输出纯 HTML; /series 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Param name query string false "专栏名称, 为空时输出全部专栏"
// @Success 200 {string} string "专栏 HTML 页面"
// @Router /prerender/series [get]
func (*SEO) SeriesPrerender(c *gin.Context) {
	db := GetDB(c)
	name := strings.TrimSpace(c.Query("name"))
	base := siteBaseURL(c)
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}

	var b strings.Builder
	if name == "" {
		list, err := model.GetSeriesList(db)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		pageURL := base + "/series"
		writePrerenderHead(&b, "专栏 - "+siteName, "全部专栏", pageURL, siteName, "website", "")
		writePrerenderHeader(&b, base, siteName)
		b.WriteString("<main>\n<h1>专栏</h1>\n")
		if len(list) == 0 {
			b.WriteString("<p>暂无内容</p>\n")
		} else {
			b.WriteString("<ul>\n")
			for _, series := range list {
				href := base + "/series?name=" + url.QueryEscape(series.Name)
				b.WriteString("<li><a href=\"")
				b.WriteString(html.EscapeString(href))
				b.WriteString("\">")
				b.WriteString(html.EscapeString(series.Name))
				b.WriteString("</a>（")
				b.WriteString(strconv.Itoa(series.Count))
				b.WriteString(" 篇）</li>\n")
			}
			b.WriteString("</ul>\n")
		}
		b.WriteString("<p><a href=\"")
		b.WriteString(html.EscapeString(pageURL))
		b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")
	} else {
		page, err := model.GetSeriesPage(db, name)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		pageURL := base + "/series?name=" + url.QueryEscape(page.Name)
		writePrerenderHead(&b, "专栏 · "+page.Name+" - "+siteName, "专栏 "+page.Name, pageURL, siteName, "website", "")
		writePrerenderHeader(&b, base, siteName)
		b.WriteString("<main>\n<h1>专栏 · ")
		b.WriteString(html.EscapeString(page.Name))
		b.WriteString("</h1>\n")
		if len(page.Articles) == 0 {
			b.WriteString("<p>暂无内容</p>\n")
		} else {
			b.WriteString("<ol>\n")
			for _, article := range page.Articles {
				b.WriteString("<li><a href=\"")
				b.WriteString(html.EscapeString(base + "/article/" + strconv.Itoa(article.ID)))
				b.WriteString("\">")
				b.WriteString(html.EscapeString(article.Title))
				b.WriteString("</a> <time>")
				b.WriteString(article.CreatedAt.Format("2006-01-02"))
				b.WriteString("</time></li>\n")
			}
			b.WriteString("</ol>\n")
		}
		b.WriteString("<p><a href=\"")
		b.WriteString(html.EscapeString(pageURL))
		b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")
	}

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 标签列表 HTML 快照(爬虫)
// @Description 标签索引页对爬虫输出纯 HTML, 列出有公开文章的标签; /tags 在 sitemap 里, 不能只给 SPA 空壳
// @Tags SEO
// @Produce html
// @Success 200 {string} string "标签列表 HTML 页面"
// @Router /prerender/tags [get]
func (*SEO) TagsPrerender(c *gin.Context) {
	(&SEO{}).prerenderTermIndex(c, "tag")
}

// 分类 / 标签索引页共用: 只列有公开文章的词条, 链接到详情快照
func (*SEO) prerenderTermIndex(c *gin.Context, kind string) {
	db := GetDB(c)

	type term struct {
		id    int
		name  string
		count int
	}
	terms := make([]term, 0, 32)
	path := "/categories"
	label := "分类"
	if kind == "tag" {
		path = "/tags"
		label = "标签"
		tags, _, err := model.GetTagList(db, 1, model.PageSizeAll, "", "", "", false)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		for _, tag := range tags {
			if tag.ArticleCount > 0 {
				terms = append(terms, term{id: int(tag.ID), name: tag.Name, count: tag.ArticleCount})
			}
		}
	} else {
		categories, _, err := model.GetCategoryList(db, 1, model.PageSizeAll, "", "", "", false)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		for _, category := range categories {
			if category.ArticleCount > 0 {
				terms = append(terms, term{id: category.ID, name: category.Name, count: category.ArticleCount})
			}
		}
	}

	base := siteBaseURL(c)
	url := base + path
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}

	var b strings.Builder
	writePrerenderHead(&b, label+" - "+siteName, "全部"+label, url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>")
	b.WriteString(html.EscapeString(label))
	b.WriteString("</h1>\n")
	if len(terms) == 0 {
		b.WriteString("<p>暂无内容</p>\n")
	} else {
		b.WriteString("<ul>\n")
		for _, item := range terms {
			b.WriteString("<li><a href=\"")
			b.WriteString(html.EscapeString(base + path + "/" + strconv.Itoa(item.id)))
			b.WriteString("\">")
			b.WriteString(html.EscapeString(item.name))
			b.WriteString("</a>（")
			b.WriteString(strconv.Itoa(item.count))
			b.WriteString(" 篇）</li>\n")
		}
		b.WriteString("</ul>\n")
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// @Summary 分类 HTML 快照(爬虫)
// @Description 分类页对爬虫输出纯 HTML, 列出该分类下的公开文章入口; 分类不存在返回 404
// @Tags SEO
// @Produce html
// @Param id path int true "分类 ID"
// @Success 200 {string} string "分类 HTML 页面"
// @Failure 404 {string} string "分类不存在"
// @Router /prerender/category/{id} [get]
func (*SEO) CategoryPrerender(c *gin.Context) {
	(&SEO{}).prerenderTerm(c, "category")
}

// @Summary 标签 HTML 快照(爬虫)
// @Description 标签页对爬虫输出纯 HTML, 列出该标签下的公开文章入口; 标签不存在返回 404
// @Tags SEO
// @Produce html
// @Param id path int true "标签 ID"
// @Success 200 {string} string "标签 HTML 页面"
// @Failure 404 {string} string "标签不存在"
// @Router /prerender/tag/{id} [get]
func (*SEO) TagPrerender(c *gin.Context) {
	(&SEO{}).prerenderTerm(c, "tag")
}

// prerenderTerm 分类页 / 标签页共用: 名字不同, 文章查询一个按 category_id 一个走 article_tag
func (*SEO) prerenderTerm(c *gin.Context, kind string) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.String(http.StatusNotFound, "页面不存在")
		return
	}

	db := GetDB(c)
	var name string
	var articles []model.SitemapArticle
	if kind == "category" {
		var category model.Category
		err = db.First(&category, id).Error
		if err == nil {
			name = category.Name
			articles, err = model.GetPublicArticlesByCategory(db, id, prerenderListLimit)
		}
	} else {
		var tag model.Tag
		err = db.First(&tag, id).Error
		if err == nil {
			name = tag.Name
			articles, err = model.GetPublicArticlesByTag(db, id, prerenderListLimit)
		}
	}
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.String(http.StatusNotFound, "页面不存在")
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	base := siteBaseURL(c)
	path := "/categories/"
	if kind == "tag" {
		path = "/tags/"
	}
	url := base + path + strconv.Itoa(id)
	siteName := model.GetConfig(db, "website_name")
	if siteName == "" {
		siteName = "Blog"
	}
	desc := name + " 相关的文章"

	var b strings.Builder
	writePrerenderHead(&b, name+" - "+siteName, desc, url, siteName, "website", "")
	writePrerenderHeader(&b, base, siteName)
	b.WriteString("<main>\n<h1>")
	b.WriteString(html.EscapeString(name))
	b.WriteString("</h1>\n<p>")
	b.WriteString(html.EscapeString(desc))
	b.WriteString("</p>\n")
	if len(articles) == 0 {
		b.WriteString("<p>暂无文章</p>\n")
	} else {
		b.WriteString("<ul>\n")
		for _, article := range articles {
			link := base + "/article/" + strconv.Itoa(article.ID)
			b.WriteString("<li><a href=\"")
			b.WriteString(html.EscapeString(link))
			b.WriteString("\">")
			b.WriteString(html.EscapeString(article.Title))
			b.WriteString("</a> <time datetime=\"")
			b.WriteString(article.CreatedAt.Format(time.RFC3339))
			b.WriteString("\">")
			b.WriteString(article.CreatedAt.Format("2006-01-02"))
			b.WriteString("</time></li>\n")
		}
		b.WriteString("</ul>\n")
	}
	b.WriteString("<p><a href=\"")
	b.WriteString(html.EscapeString(url))
	b.WriteString("\">在浏览器中阅读</a></p>\n</main>\n</body>\n</html>\n")

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(b.String()))
}

// writePrerenderHead 输出 DOCTYPE + head, og:type 文章是 article, 列表页是 website。
// image 为空时不输出 og:image —— 分享卡片宁可只显示标题, 也不要裂图。
func writePrerenderHead(b *strings.Builder, title, desc, canonical, siteName, ogType, image string) {
	b.WriteString("<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n")
	b.WriteString("<meta charset=\"utf-8\">\n")
	b.WriteString("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n")
	b.WriteString("<title>")
	b.WriteString(html.EscapeString(title))
	b.WriteString("</title>\n")
	b.WriteString("<meta name=\"description\" content=\"")
	b.WriteString(html.EscapeString(desc))
	b.WriteString("\">\n")
	b.WriteString("<meta name=\"robots\" content=\"index,follow\">\n")
	b.WriteString("<link rel=\"canonical\" href=\"")
	b.WriteString(html.EscapeString(canonical))
	b.WriteString("\">\n")
	b.WriteString("<meta property=\"og:type\" content=\"")
	b.WriteString(ogType)
	b.WriteString("\">\n")
	b.WriteString("<meta property=\"og:site_name\" content=\"")
	b.WriteString(html.EscapeString(siteName))
	b.WriteString("\">\n")
	b.WriteString("<meta property=\"og:title\" content=\"")
	b.WriteString(html.EscapeString(title))
	b.WriteString("\">\n")
	b.WriteString("<meta property=\"og:description\" content=\"")
	b.WriteString(html.EscapeString(desc))
	b.WriteString("\">\n")
	b.WriteString("<meta property=\"og:url\" content=\"")
	b.WriteString(html.EscapeString(canonical))
	b.WriteString("\">\n")
	if image != "" {
		b.WriteString("<meta property=\"og:image\" content=\"")
		b.WriteString(html.EscapeString(image))
		b.WriteString("\">\n")
		b.WriteString("<meta property=\"og:image:alt\" content=\"")
		b.WriteString(html.EscapeString(title))
		b.WriteString("\">\n")
		// Twitter 不认 summary_large_image 之外的 og:image 组合, 显式声明才会出大图卡
		b.WriteString("<meta name=\"twitter:card\" content=\"summary_large_image\">\n")
		b.WriteString("<meta name=\"twitter:title\" content=\"")
		b.WriteString(html.EscapeString(title))
		b.WriteString("\">\n")
		b.WriteString("<meta name=\"twitter:description\" content=\"")
		b.WriteString(html.EscapeString(desc))
		b.WriteString("\">\n")
		b.WriteString("<meta name=\"twitter:image\" content=\"")
		b.WriteString(html.EscapeString(image))
		b.WriteString("\">\n")
	}
	b.WriteString("</head>\n<body>\n")
}

// prerenderImageURL 把文章封面转成分享卡片能直接抓的绝对地址。
// 本地图片走 /api/thumb 缩到 1280 宽: 上传原图可能几 MB, 微信/Twitter 抓取超时会
// 直接放弃图片; 外链和七牛地址有自己的 CDN / 图片处理, 原样返回。
func prerenderImageURL(base, img string) string {
	img = strings.TrimSpace(img)
	if img == "" {
		return ""
	}
	if strings.HasPrefix(img, "//") {
		return "https:" + img
	}
	if strings.HasPrefix(img, "http://") || strings.HasPrefix(img, "https://") {
		return img
	}
	path := "/" + strings.TrimLeft(img, "/")
	// 和前台 imageUrl 同口径: 只改写本地 /uploaded/ 路径, 其余按站内绝对路径处理
	if i := strings.LastIndex(path, "/uploaded/"); i >= 0 {
		name := path[i+len("/uploaded/"):]
		if name != "" && !strings.ContainsAny(name, "/?#") {
			return base + "/api/thumb?name=" + url.QueryEscape(name) + "&w=1280"
		}
	}
	return base + path
}

func writePrerenderHeader(b *strings.Builder, base, siteName string) {
	b.WriteString("<header><a href=\"")
	b.WriteString(html.EscapeString(base))
	b.WriteString("\">")
	b.WriteString(html.EscapeString(siteName))
	b.WriteString("</a></header>\n")
}

// articlePrerenderDesc 摘要优先用文章自带的 desc, 没填就从正文里截一段;
// 换行和多余空白压成单个空格, 避免 meta description 里出现大段空行。
func articlePrerenderDesc(article *model.SitemapArticle) string {
	desc := strings.TrimSpace(article.Desc)
	if desc == "" {
		desc = article.Content
	}
	desc = strings.Join(strings.Fields(desc), " ")
	runes := []rune(desc)
	if len(runes) > 160 {
		return string(runes[:160]) + "…"
	}
	return desc
}

/*
sitemap / RSS 的阅读器与搜索引擎会定时轮询。内容没变时回 304, 不用每次重传
整份 XML(RSS 还带 20 篇全文)。ETag 由内容算出, 文章增删改后自动变化;
Cache-Control 仍然保留, 让中间层在两次轮询之间直接用缓存。
*/
func writeFeedWithETag(c *gin.Context, contentType, body string) {
	sum := md5.Sum([]byte(body))
	etag := `"` + hex.EncodeToString(sum[:]) + `"`
	c.Header("ETag", etag)
	c.Header("Cache-Control", "public, max-age=600")

	// If-None-Match 可能是逗号分隔的多个值, 或 W/ 弱校验; 自己生成的 ETag
	// 是强校验, 只做精确匹配和 * 已够用, 匹配不上就正常回 200
	inm := strings.TrimSpace(c.GetHeader("If-None-Match"))
	if inm == etag || inm == "*" {
		c.Status(http.StatusNotModified)
		return
	}
	c.Data(http.StatusOK, contentType, []byte(body))
}

func writeXMLTag(b *strings.Builder, tag, value string) {
	b.WriteString("<")
	b.WriteString(tag)
	b.WriteString(">")
	b.WriteString(html.EscapeString(value))
	b.WriteString("</")
	b.WriteString(tag)
	b.WriteString(">\n")
}

// 正文里的站内绝对路径(上传的图片、站内链接)在阅读器里会指向阅读器自己的域名,
// 需要补全成站点地址; 以 // 开头的协议相对地址和 http(s) 地址保持原样。
// 双引号和单引号都处理: WordPress 导入的原文 HTML 常用单引号,
// 只匹配双引号时阅读器里这些站内图片仍然指向阅读器自己的域名。
var rssRootRelativeURL = regexp.MustCompile(`(src|href)=(["'])/([^/])`)

/*
RSS 正文的 Markdown 渲染器。

content:encoded 要的是 HTML, 以前直接塞 Markdown 原文: 阅读器按 HTML 显示,
换行全被吞掉, 标题、列表、代码块挤成一整段。开 GFM (表格、删除线、自动链接);
WithUnsafe 让正文里的原生 HTML (WordPress 导入的文章整篇都是 HTML) 原样保留,
和以前直接输出的效果一致, 阅读器自己会做过滤。
*/
var rssMarkdown = goldmark.New(
	goldmark.WithExtensions(extension.GFM),
	goldmark.WithRendererOptions(gmhtml.WithUnsafe()),
)

/*
关于页快照用的渲染器不带 WithUnsafe: 原始 HTML 会被替换成注释, 配置里的
<script> / 事件属性进不了输出; 标题、列表、链接这些 Markdown 结构仍然正常渲染。
*/
var safePrerenderMarkdown = goldmark.New(goldmark.WithExtensions(extension.GFM))

func renderRSSMarkdown(content string) string {
	var buf bytes.Buffer
	if err := rssMarkdown.Convert([]byte(content), &buf); err != nil {
		// 渲染失败退回原文, 至少还能看
		return content
	}
	return buf.String()
}

func rssContentCDATA(content, base string) string {
	if strings.TrimSpace(content) == "" {
		return ""
	}
	content = renderRSSMarkdown(content)
	// $1 属性名, $2 引号(保持原文), $3 路径首字符; 站点地址里的 $ 要转义
	replacement := `${1}=${2}` + strings.ReplaceAll(base, "$", "$$") + `/${3}`
	content = rssRootRelativeURL.ReplaceAllString(content, replacement)
	// CDATA 里不能出现 ]]> , 拆成两段 CDATA 输出
	return strings.ReplaceAll(content, "]]>", "]]]]><![CDATA[>")
}
