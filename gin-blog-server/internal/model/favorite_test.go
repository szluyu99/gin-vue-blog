package model

import (
	"math"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestArticleFavorite(t *testing.T) {
	db := newModelDB(t)

	userA, userB := 1, 2
	first := seedArticle(t, db, Article{Title: "第一篇", Status: STATUS_PUBLIC, Type: TYPE_ORIGINAL})
	second := seedArticle(t, db, Article{Title: "第二篇", Desc: "讲缓存的摘要", Status: STATUS_PUBLIC, Type: TYPE_ORIGINAL})
	draft := seedArticle(t, db, Article{Title: "草稿", Status: STATUS_DRAFT, Type: TYPE_ORIGINAL})

	// 收藏是幂等的: 同一个用户重复收藏只留一行
	assert.Nil(t, AddArticleFavorite(db, userA, first.ID))
	assert.Nil(t, AddArticleFavorite(db, userA, first.ID))

	var count int64
	assert.Nil(t, db.Model(&ArticleFavorite{}).Where("user_id = ? AND article_id = ?", userA, first.ID).Count(&count).Error)
	assert.Equal(t, int64(1), count)

	// 收藏数: 两个人各收藏一次就是 2
	assert.Nil(t, AddArticleFavorite(db, userB, first.ID))
	count, err := CountArticleFavorites(db, first.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), count)
	assert.Nil(t, RemoveArticleFavorite(db, userB, first.ID))

	ok, err := IsArticleFavorite(db, userA, first.ID)
	assert.Nil(t, err)
	assert.True(t, ok)
	ok, err = IsArticleFavorite(db, userB, first.ID)
	assert.Nil(t, err)
	assert.False(t, ok, "别人收藏不算我收藏")

	// 列表按收藏时间倒序, 只含公开文章
	assert.Nil(t, AddArticleFavorite(db, userA, second.ID))
	assert.Nil(t, AddArticleFavorite(db, userA, draft.ID))
	list, total, err := GetFavoriteArticleList(db, userA, "", 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total, "草稿不出现")
	assert.Len(t, list, 2)
	assert.Equal(t, "第二篇", list[0].Title)
	// 收藏时间跟文章发布时间分开返回, 前台才不会拿两年前的日期冒充
	assert.False(t, list[0].FavoritedAt.IsZero())

	// 按标题 / 摘要搜自己的收藏
	for _, tc := range []struct {
		keyword string
		want    string
	}{
		{"第一篇", "第一篇"},
		{"缓存", "第二篇"},
	} {
		filtered, fTotal, fErr := GetFavoriteArticleList(db, userA, tc.keyword, 1, 10)
		assert.Nil(t, fErr)
		assert.Equal(t, int64(1), fTotal, tc.keyword)
		assert.Equal(t, tc.want, filtered[0].Title, tc.keyword)
	}
	emptyFav, fTotal, fErr := GetFavoriteArticleList(db, userA, "不存在的词", 1, 10)
	assert.Nil(t, fErr)
	assert.Equal(t, int64(0), fTotal)
	assert.Empty(t, emptyFav)

	// 取消收藏也是幂等的
	assert.Nil(t, RemoveArticleFavorite(db, userA, second.ID))
	assert.Nil(t, RemoveArticleFavorite(db, userA, second.ID))
	list, total, err = GetFavoriteArticleList(db, userA, "", 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "第一篇", list[0].Title)

	// 别人的收藏看不到
	list, total, err = GetFavoriteArticleList(db, userB, "", 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(0), total)
	assert.Empty(t, list)

	// 分页: 第二页没有数据
	list, total, err = GetFavoriteArticleList(db, userA, "", 2, 1)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Empty(t, list)
}

// 收藏列表手写分页: 极大页码不能让 offset 溢出后返回第 1 页
func TestFavoriteListOverflowPageReturnsEmpty(t *testing.T) {
	db := newModelDB(t)
	article := Article{Title: "公开", Status: 1}
	assert.Nil(t, db.Create(&article).Error)
	assert.Nil(t, AddArticleFavorite(db, 1, article.ID))

	list, total, err := GetFavoriteArticleList(db, 1, "", math.MaxInt, 100)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Empty(t, list)
}
