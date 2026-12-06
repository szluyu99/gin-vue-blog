package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 按 article_id 查关联表要走索引, 主键 (tag_id, article_id) 帮不上忙
func TestArticleTagHasArticleIndex(t *testing.T) {
	db := newModelDB(t)
	assert.True(t, db.Migrator().HasIndex(&ArticleTag{}, "idx_article_tag_article"))

	// 迁移不能改掉原来的联合主键: 同一篇文章重复挂同一个标签要报错
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	article := seedArticle(t, db, Article{Title: "文章", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	assert.NotNil(t, db.Create(&ArticleTag{TagId: tag.ID, ArticleId: article.ID}).Error)
}

// 已有的老库 (表是早先建的, 没有这个索引) 再跑一次迁移会补上, 且可以重复迁移
func TestArticleTagIndexAddedOnRemigrate(t *testing.T) {
	db := newModelDB(t)
	assert.Nil(t, db.Migrator().DropIndex(&ArticleTag{}, "idx_article_tag_article"))
	assert.False(t, db.Migrator().HasIndex(&ArticleTag{}, "idx_article_tag_article"))
	assert.Nil(t, MakeMigrate(db))
	assert.True(t, db.Migrator().HasIndex(&ArticleTag{}, "idx_article_tag_article"))
	assert.Nil(t, MakeMigrate(db))
}
