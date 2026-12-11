package model

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

const wxr12Sample = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <item>
      <title>第一篇</title>
      <link>https://old.blog/2023/05/first</link>
      <content:encoded><![CDATA[<p>正文 <strong>加粗</strong></p>]]></content:encoded>
      <excerpt:encoded><![CDATA[这是摘要]]></excerpt:encoded>
      <wp:post_date>2023-05-01 10:20:30</wp:post_date>
      <wp:post_date_gmt>2023-05-01 02:20:30</wp:post_date_gmt>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <wp:post_id>11</wp:post_id>
      <wp:postmeta>
        <wp:meta_key>_thumbnail_id</wp:meta_key>
        <wp:meta_value>12</wp:meta_value>
      </wp:postmeta>
      <category domain="category" nicename="go">Go 语言</category>
      <category domain="post_tag" nicename="web">Web</category>
      <category domain="post_tag" nicename="web">Web</category>
    </item>
    <item>
      <title>附件</title>
      <wp:post_type>attachment</wp:post_type>
      <wp:post_id>12</wp:post_id>
      <wp:attachment_url>https://old.blog/wp-content/uploads/2023/05/cover.jpg</wp:attachment_url>
    </item>
    <item>
      <title>回收站里的文章</title>
      <wp:status>trash</wp:status>
      <wp:post_type>post</wp:post_type>
    </item>
    <item>
      <title>第二篇</title>
      <link>https://old.blog/2023/06/second</link>
      <content:encoded><![CDATA[<p>第二篇正文</p>]]></content:encoded>
      <wp:post_date>2023-06-02 08:00:00</wp:post_date>
      <wp:status>draft</wp:status>
      <wp:post_type>post</wp:post_type>
    </item>
  </channel>
</rss>`

func TestImportWordPress(t *testing.T) {
	db := newModelDB(t)

	result, err := ImportWordPress(db, 1, strings.NewReader(wxr12Sample), "cover.png")
	assert.Nil(t, err)
	assert.Equal(t, 2, result.Imported)
	assert.Equal(t, 2, result.Skipped)
	assert.Zero(t, result.Failed)

	var articles []Article
	assert.Nil(t, db.Order("id").Find(&articles).Error)
	assert.Len(t, articles, 2)

	first := articles[0]
	assert.Equal(t, "第一篇", first.Title)
	assert.Equal(t, "这是摘要", first.Desc)
	assert.Equal(t, STATUS_DRAFT, first.Status, "导入后应该是草稿")
	assert.Equal(t, TYPE_ORIGINAL, first.Type)
	assert.Equal(t, "https://old.blog/2023/05/first", first.OriginalUrl)
	// 设置了特色图像 (postmeta._thumbnail_id) 的文章用附件地址, 不用默认封面
	assert.Equal(t, "https://old.blog/wp-content/uploads/2023/05/cover.jpg", first.Img)
	assert.Contains(t, first.Content, "<strong>加粗</strong>")
	// 优先用 post_date_gmt(UTC): 导出站点是 UTC+8 时, 10:20 的正文对应 02:20 UTC
	assert.Equal(t, "2023-05-01T02:20:30Z", first.CreatedAt.UTC().Format(time.RFC3339))
	// 但入库按站点本地时区保存, 和本地创建的文章用同一种偏移
	assert.Equal(t, time.Date(2023, 5, 1, 2, 20, 30, 0, time.UTC).In(time.Local).Format("2006-01-02 15:04"), first.CreatedAt.Format("2006-01-02 15:04"))

	// 没有特色图像的第二篇退回调用方给的默认封面
	assert.Equal(t, "cover.png", articles[1].Img)

	// 分类和标签被创建, 重复标签只建一条
	category, err := GetCategoryByName(db, "Go 语言")
	assert.Nil(t, err)
	assert.Equal(t, category.ID, first.CategoryId)
	var tags []Tag
	assert.Nil(t, db.Find(&tags).Error)
	assert.Len(t, tags, 1)
	assert.Equal(t, "Web", tags[0].Name)

	// 再导一次: 两篇按 original_url 跳过, 附件也跳过
	result, err = ImportWordPress(db, 1, strings.NewReader(wxr12Sample), "cover.png")
	assert.Nil(t, err)
	assert.Zero(t, result.Imported)
	assert.Equal(t, 4, result.Skipped)
}

// 老版本 WXR 1.1 的命名空间也要能读
func TestImportWordPressWXR11(t *testing.T) {
	db := newModelDB(t)
	const sample = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:excerpt="http://wordpress.org/export/1.1/excerpt/"
  xmlns:wp="http://wordpress.org/export/1.1/">
  <channel>
    <item>
      <title>老导出</title>
      <link>https://old.blog/2019/old</link>
      <content:encoded><![CDATA[<p>老版本</p>]]></content:encoded>
      <wp:post_date>2019-01-02 03:04:05</wp:post_date>
      <wp:post_type>post</wp:post_type>
      <wp:post_id>20</wp:post_id>
      <wp:postmeta>
        <wp:meta_key>_thumbnail_id</wp:meta_key>
        <wp:meta_value>21</wp:meta_value>
      </wp:postmeta>
    </item>
    <item>
      <title>1.1 的附件</title>
      <wp:post_type>attachment</wp:post_type>
      <wp:post_id>21</wp:post_id>
      <wp:attachment_url>https://old.blog/uploads/old-cover.jpg</wp:attachment_url>
    </item>
  </channel>
</rss>`

	result, err := ImportWordPress(db, 1, strings.NewReader(sample), "")
	assert.Nil(t, err)
	assert.Equal(t, 1, result.Imported)
	assert.Equal(t, 1, result.Skipped)

	var article Article
	assert.Nil(t, db.First(&article).Error)
	assert.Equal(t, "老导出", article.Title)
	assert.Equal(t, 2019, article.CreatedAt.Year())
	// 1.1 的 postmeta / attachment_url 命名空间也要能认出特色图像
	assert.Equal(t, "https://old.blog/uploads/old-cover.jpg", article.Img)
}

func TestImportWordPressRejectsBrokenXML(t *testing.T) {
	db := newModelDB(t)
	_, err := ImportWordPress(db, 1, strings.NewReader("<rss><channel>"), "")
	assert.NotNil(t, err)
}

// 没有 post_date_gmt(或还是 0000-00-00)时退回 post_date, 按本地时区解释
func TestParseWXRTimeFallback(t *testing.T) {
	// 两个字段故意给不同的值: 只要读了 post_date_gmt, 结果就与服务器时区无关
	gmt := parseWXRTime("2023-05-01 02:20:30", "2020-01-01 00:00:00")
	assert.Equal(t, "2023-05-01T02:20:30Z", gmt.UTC().Format(time.RFC3339))

	local := parseWXRTime("0000-00-00 00:00:00", "2023-05-01 10:20:30")
	assert.Equal(t, 2023, local.Year())
	assert.Equal(t, 10, local.Hour())
	assert.Equal(t, 20, local.Minute())

	assert.True(t, parseWXRTime("", "").IsZero())
}
