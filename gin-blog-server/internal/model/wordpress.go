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
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	Content     string `xml:"http://purl.org/rss/1.0/modules/content/ encoded"`
	Excerpt     string `xml:"http://wordpress.org/export/1.2/excerpt/ encoded"`
	PostDate    string `xml:"http://wordpress.org/export/1.2/ post_date"`
	PostDateGMT string `xml:"http://wordpress.org/export/1.2/ post_date_gmt"`
	Status      string `xml:"http://wordpress.org/export/1.2/ status"`
	PostType    string `xml:"http://wordpress.org/export/1.2/ post_type"`
	PostId      string `xml:"http://wordpress.org/export/1.2/ post_id"`
	// 附件(attachment)才有: 图片的真实地址
	AttachmentUrl string `xml:"http://wordpress.org/export/1.2/ attachment_url"`
	// 文章的 _thumbnail_id 指向附件的 post_id
	PostMeta []wxrPostMeta `xml:"http://wordpress.org/export/1.2/ postmeta"`

	// 老版本 WordPress 导出的是 WXR 1.1, 命名空间不同, 同一字段再收一份
	Excerpt11       string        `xml:"http://wordpress.org/export/1.1/excerpt/ encoded"`
	PostDate11      string        `xml:"http://wordpress.org/export/1.1/ post_date"`
	PostDateGMT11   string        `xml:"http://wordpress.org/export/1.1/ post_date_gmt"`
	Status11        string        `xml:"http://wordpress.org/export/1.1/ status"`
	PostType11      string        `xml:"http://wordpress.org/export/1.1/ post_type"`
	PostId11        string        `xml:"http://wordpress.org/export/1.1/ post_id"`
	AttachmentUrl11 string        `xml:"http://wordpress.org/export/1.1/ attachment_url"`
	PostMeta11      []wxrPostMeta `xml:"http://wordpress.org/export/1.1/ postmeta"`

	Categories []wxrCategory `xml:"category"`
}

type wxrPostMeta struct {
	Key   string `xml:"meta_key"`
	Value string `xml:"meta_value"`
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

	// 附件先收集起来: 文章的「特色图像」用 postmeta._thumbnail_id 指向附件,
	// 附件的 attachment_url 才是要显示在外面的图片地址。
	attachments := make(map[string]string)
	for _, item := range rss.Channel.Items {
		if firstNonEmpty(item.PostType, item.PostType11) != "attachment" {
			continue
		}
		id := strings.TrimSpace(firstNonEmpty(item.PostId, item.PostId11))
		url := strings.TrimSpace(firstNonEmpty(item.AttachmentUrl, item.AttachmentUrl11))
		if id != "" && url != "" {
			attachments[id] = url
		}
	}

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
		cover := wxrThumbnail(item, attachments)
		if cover == "" {
			cover = img
		}
		article := &Article{
			Title:       wxrTitle(item.Title),
			Desc:        wxrDesc(firstNonEmpty(item.Excerpt, item.Excerpt11), content),
			Content:     content,
			Img:         cover,
			Type:        TYPE_ORIGINAL,
			Status:      STATUS_DRAFT,
			OriginalUrl: item.Link,
			UserId:      userId,
		}
		created := parseWXRTime(
			firstNonEmpty(item.PostDateGMT, item.PostDateGMT11),
			firstNonEmpty(item.PostDate, item.PostDate11),
		)
		if !created.IsZero() {
			// 统一按站点本地时区保存: SQLite 的排序 / 日期筛选按文本比较,
			// 混着 UTC 和本地偏移会错序, 后台看到的发布时间也会差几个小时
			article.CreatedAt = created.In(time.Local)
		}

		if err := SaveOrUpdateArticle(db, article, category, tags); err != nil {
			result.Failed++
			continue
		}
		result.Imported++
	}
	return result, nil
}

// wxrThumbnail 返回文章特色图像的地址: postmeta._thumbnail_id -> 附件的 attachment_url。
// 没有设置特色图像时返回空串, 由调用方用默认封面。
func wxrThumbnail(item wxrItem, attachments map[string]string) string {
	// 1.2 / 1.1 各看一遍: 同一个文件通常只有一种, 但不必假设
	for _, metas := range [][]wxrPostMeta{item.PostMeta, item.PostMeta11} {
		for _, meta := range metas {
			if strings.TrimSpace(meta.Key) != "_thumbnail_id" {
				continue
			}
			if url := attachments[strings.TrimSpace(meta.Value)]; url != "" {
				return url
			}
		}
	}
	return ""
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

/*
WXR 的发布时间有两个字段:

  - post_date: 站点本地时间, 不带时区; 用它解析时只能猜一个时区
  - post_date_gmt: UTC 时间, 草稿等还没发布时可能是 0000-00-00 00:00:00

优先用 post_date_gmt; 没有(或还是零值)时再退回 post_date, 按服务器本地时区
解释。之前只读 post_date, 服务器时区与导出站点不一致时, 导入后的发布时间会
整体偏移几个小时, 靠近月初月末还会落到别的月份。
*/
func parseWXRTime(gmt, local string) time.Time {
	if t := parseWXRTimeIn(gmt, time.UTC); !t.IsZero() {
		return t
	}
	return parseWXRTimeIn(local, time.Local)
}

func parseWXRTimeIn(s string, loc *time.Location) time.Time {
	s = strings.TrimSpace(s)
	if s == "" || strings.HasPrefix(s, "0000-00-00") {
		return time.Time{}
	}
	for _, layout := range []string{"2006-01-02 15:04:05", "2006-01-02 15:04", time.RFC3339} {
		if t, err := time.ParseInLocation(layout, s, loc); err == nil {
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
