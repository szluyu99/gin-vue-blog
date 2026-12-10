package model

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

/*
分页查询最后要用 id 兜底排序

只按 created_at / article_count 排时, 同分行的先后由数据库决定, 翻页可能
重复或漏掉条目(MySQL 换索引、SQLite 换扫描顺序都会变)。这里造出完全同分的
数据, 断言翻页结果是 id 倒序且没有重复。
*/

func TestCategoryListPaginationOrderIsStable(t *testing.T) {
	db := newModelDB(t)

	// 5 个分类都没有文章: article_count 全是 0, 只靠 id 区分先后
	var created []int
	for _, name := range []string{"一", "二", "三", "四", "五"} {
		c, err := SaveOrUpdateCategory(db, 0, name)
		require.NoError(t, err)
		created = append(created, c.ID)
	}

	var ids []int
	for page := 1; page <= 3; page++ {
		list, total, err := GetCategoryList(db, page, 2, "", "article_count", "desc", false)
		require.NoError(t, err)
		assert.EqualValues(t, 5, total)
		for _, item := range list {
			ids = append(ids, item.ID)
		}
	}

	assert.Equal(t, []int{created[4], created[3], created[2], created[1], created[0]}, ids)
}

func TestMessageListPaginationOrderIsStable(t *testing.T) {
	db := newModelDB(t)

	// 四条留言时间完全相同, 不排 id 的话顺序完全由数据库决定
	at := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	var created []int
	for i := 0; i < 4; i++ {
		msg := &Message{Nickname: "访客", Content: "内容"}
		msg.CreatedAt = at
		require.NoError(t, db.Create(msg).Error)
		created = append(created, msg.ID)
	}

	var ids []int
	for page := 1; page <= 2; page++ {
		list, total, err := GetMessageList(db, page, 2, "", "", nil, time.Time{}, time.Time{})
		require.NoError(t, err)
		assert.EqualValues(t, 4, total)
		for _, item := range list {
			ids = append(ids, item.ID)
		}
	}

	assert.Equal(t, []int{created[3], created[2], created[1], created[0]}, ids)
}
