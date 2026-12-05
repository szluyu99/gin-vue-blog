package model

import (
	"encoding/xml"
	"io"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/k3a/html2text"
	"gorm.io/gorm"
)

// WordPressImportResult 导入结果, 给后台提示用
type WordPressImportResult struct {
	Imported int `json:"imported"` // 新导入的文章数
	Skipped  int `json:"skipped"`  // 非文章/已导入/空内容跳过的条数
	Failed   int `json:"failed"`   // 解析或写库失败的条数
}

type wxrRSS struct {
	Channel struct {
		Items []wxrItem `xml:"item"`
	} `xml:"channel"`
}

type wxrItem struct {
	Title    string `xml:"title"`
	Link     string `xml:"link"`
	Content  string `xml:"http://purl.org/rss/1.0/modules/content/ encoded"`
	Excerpt  string `xml:"http://wordpress.org/export/1.2/excerpt/ encoded"`
	PostDate string `xml:"http://wordpress.org/export/1.2/ post_date"`
	Status   string `xml:"http://wordpress.org/export/1.2/ status"`
	PostType string `xml:"http://wordpress.org/export/1.2/ post_type"`

	// 老版本 WordPress 导出的是 WXR 1.1, 命名空间不同, 同一字段再收一份
	Excerpt11  string `xml:"http://wordpress.org/export/1.1/excerpt/ encoded"`
	PostDate11 string `xml:"http://wordpress.org/export/1.1/ post_date"`
	Status11   string `xml:"http://wordpress.org/export/1.1/ status"`
	PostType11 string `xml:"http://wordpress.org/export/1.1/ post_type"`

	Categories []wxrCategory `xml:"category"`
}

type wxrCategory struct {
	Domain string `xml:"domain,attr"`
	Name   string `xml:",chardata"`
}

/*
ImportWordPress 从 WordPress 导出的 WXR (XML) 里导入文章。

- 只收 wp:post_type = post, 页面/附件/菜单/修订版跳过
- 分类取第一个 domain=category, 标签取 domain=post_tag
- 正文保留 WordPress 的 HTML, 前台 marked + DOMPurify 能正常渲染
- 全部按草稿导入: 导入的 HTML 没有经过人工检查, 不应该直接公开
- 用原文链接 (original_url) 去重, 重复导入不会堆出多份
*/
func ImportWordPress(db *gorm.DB, userId int, r io.Reader, img string) (*WordPressImportResult, error) {
	var rss wxrRSS
	if err := xml.NewDecoder(r).Decode(&rss); err != nil {
		return nil, err
	}

	result := &WordPressImportResult{}
	for _, item := range rss.Channel.Items {
		if firstNonEmpty(item.PostType, item.PostType11) != "post" {
			result.Skipped++
			continue
		}
		switch firstNonEmpty(item.Status, item.Status11) {
		case "trash", "auto-draft", "inherit":
			result.Skipped++
			continue
		}
		content := strings.TrimSpace(item.Content)
		if content == "" && strings.TrimSpace(item.Title) == "" {
			result.Skipped++
			continue
		}
		if item.Link != "" {
			var count int64
			db.Model(&Article{}).Where("original_url = ? AND is_delete = 0", item.Link).Count(&count)
			if count > 0 {
				result.Skipped++
				continue
			}
		}

		category, tags := splitWordPressTerms(item.Categories)
		article := &Article{
			Title:       wxrTitle(item.Title),
			Desc:        wxrDesc(firstNonEmpty(item.Excerpt, item.Excerpt11), content),
			Content:     content,
			Img:         img,
			Type:        TYPE_ORIGINAL,
			Status:      STATUS_DRAFT,
			OriginalUrl: item.Link,
			UserId:      userId,
		}
		if created := parseWXRTime(firstNonEmpty(item.PostDate, item.PostDate11)); !created.IsZero() {
			article.CreatedAt = created
		}

		if err := SaveOrUpdateArticle(db, article, category, tags); err != nil {
			result.Failed++
			continue
		}
		result.Imported++
	}
	return result, nil
}

func wxrTitle(title string) string {
	title = strings.TrimSpace(html2text.HTML2Text(title))
	if title == "" {
		return "未命名"
	}
	return truncateRunes(title, 100)
}

func wxrDesc(excerpt, content string) string {
	desc := strings.TrimSpace(html2text.HTML2Text(excerpt))
	if desc == "" {
		desc = strings.TrimSpace(html2text.HTML2Text(content))
	}
	return truncateRunes(desc, 150)
}

// splitWordPressTerms 返回第一个分类和所有标签; 名称截到数据库字段的 20 字符
func splitWordPressTerms(categories []wxrCategory) (category string, tags []string) {
	seen := make(map[string]bool)
	for _, c := range categories {
		name := truncateRunes(strings.TrimSpace(c.Name), 20)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		switch c.Domain {
		case "category":
			if category == "" {
				category = name
			}
		case "post_tag":
			tags = append(tags, name)
		}
	}
	return category, tags
}

func parseWXRTime(s string) time.Time {
	s = strings.TrimSpace(s)
	for _, layout := range []string{"2006-01-02 15:04:05", "2006-01-02 15:04", time.RFC3339} {
		if t, err := time.ParseInLocation(layout, s, time.Local); err == nil {
			return t
		}
	}
	return time.Time{}
}

func truncateRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	runes := []rune(s)
	return string(runes[:n])
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
