package model

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 只留最近 maxArticleRevisions 个版本, 且内容相同的保存不重复记
func TestArticleRevisionTrim(t *testing.T) {
	db := newModelDB(t)
	article := seedArticle(t, db, Article{Title: "文章", Content: "v0", Status: STATUS_PUBLIC})

	for i := 1; i <= maxArticleRevisions+2; i++ {
		article.Content = fmt.Sprintf("v%d", i)
		assert.Nil(t, AddArticleRevision(db, article, article.UserId))
	}

	list, err := GetArticleRevisions(db, article.ID)
	assert.Nil(t, err)
	assert.Len(t, list, maxArticleRevisions)
	// 最新的在最前面
	var latest ArticleRevision
	assert.Nil(t, db.Where("article_id = ?", article.ID).Order("id DESC").First(&latest).Error)
	assert.Equal(t, fmt.Sprintf("v%d", maxArticleRevisions+2), latest.Content)
}
