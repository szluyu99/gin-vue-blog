package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"html"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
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
	{"/talks", "0.6"},
	{"/links", "0.5"},
	{"/about", "0.5"},
	{"/message", "0.5"},
}

// 站点地图最多输出多少篇文章: 再多应该分片, 这里按个人博客的量级取一个上限
const sitemapMaxArticles = 2000

// 说说同理, 单独给一个上限
const sitemapMaxTalks = 2000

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

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "application/xml; charset=utf-8", []byte(b.String()))
}

// @Summary RSS 订阅
// @Description 最新 20 篇公开文章的 RSS 2.0 订阅源
// @Tags SEO
// @Produce application/rss+xml
// @Success 200 {string} string "rss.xml"
// @Router /rss.xml [get]
func (*SEO) RSS(c *gin.Context) {
	base := siteBaseURL(c)
	db := GetDB(c)
	articles, err := model.GetPublicArticlesForRSS(db, 20)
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
	// atom:link rel=self 告诉阅读器订阅源自己的地址, 换域名/镜像时能跟着更新
	b.WriteString("<atom:link href=\"")
	b.WriteString(html.EscapeString(base + "/rss.xml"))
	b.WriteString("\" rel=\"self\" type=\"application/rss+xml\" />\n")
	writeXMLTag(&b, "title", siteName)
	writeXMLTag(&b, "link", base)
	writeXMLTag(&b, "description", siteIntro)
	writeXMLTag(&b, "language", "zh-CN")
	writeXMLTag(&b, "lastBuildDate", time.Now().Format(time.RFC1123Z))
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

	c.Header("Cache-Control", "public, max-age=600")
	c.Data(http.StatusOK, "application/rss+xml; charset=utf-8", []byte(b.String()))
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
		"Allow: /\n\n" +
		"Sitemap: " + base + "/sitemap.xml\n"
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(body))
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
var rssRootRelativeURL = regexp.MustCompile(`(src|href)="/([^/])`)

func rssContentCDATA(content, base string) string {
	if strings.TrimSpace(content) == "" {
		return ""
	}
	replacement := `${1}="` + strings.ReplaceAll(base, "$", "$$") + `/$2`
	content = rssRootRelativeURL.ReplaceAllString(content, replacement)
	// CDATA 里不能出现 ]]> , 拆成两段 CDATA 输出
	return strings.ReplaceAll(content, "]]>", "]]]]><![CDATA[>")
}
