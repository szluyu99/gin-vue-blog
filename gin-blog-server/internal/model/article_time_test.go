package model

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 旧版 WordPress 导入把 UTC 写进 created_at, 和本地偏移混在一起时,
// SQLite 按文本排序 / 比较日期会错序; 迁移统一转成本地偏移
func TestNormalizeSQLiteArticleTimes(t *testing.T) {
	oldLocal := time.Local
	time.Local = time.FixedZone("CST", 8*3600)
	t.Cleanup(func() { time.Local = oldLocal })

	db := newModelDB(t)
	// 本地 08:00 写的文章; 导入的那篇真实时间晚两小时 (本地 10:00),
	// 但 UTC 文本是 02:00, 不迁移就会被排到 08:00 那篇后面
	localAt := time.Date(2026, 1, 1, 8, 0, 0, 0, time.Local)
	imported := Article{Title: "导入", Status: STATUS_PUBLIC}
	imported.CreatedAt = localAt.Add(2 * time.Hour).UTC()
	created := Article{Title: "本地", Status: STATUS_PUBLIC}
	created.CreatedAt = localAt
	assert.Nil(t, db.Create(&imported).Error)
	assert.Nil(t, db.Create(&created).Error)

	// 迁移前: 文本比较把更晚的导入文章排到了后面, 证明这个测试抓得到问题
	var before []Article
	assert.Nil(t, db.Order("created_at DESC, id DESC").Find(&before).Error)
	assert.Equal(t, "本地", before[0].Title)

	assert.Nil(t, normalizeSQLiteArticleTimes(db))

	var after []Article
	assert.Nil(t, db.Order("created_at DESC, id DESC").Find(&after).Error)
	assert.Equal(t, "导入", after[0].Title, "迁移后按真实时间排序")

	// 落库的是本地偏移的文本
	var raw []struct {
		CreatedAt string
	}
	assert.Nil(t, db.Raw("SELECT created_at FROM article WHERE id = ?", imported.ID).Scan(&raw).Error)
	if assert.Len(t, raw, 1) {
		assert.Equal(t, localAt.Add(2*time.Hour).Format(time.RFC3339Nano), raw[0].CreatedAt)
	}

	// 已经是本地偏移的行不动, 重复执行是幂等的
	assert.Nil(t, normalizeSQLiteArticleTimes(db))
	var again []Article
	assert.Nil(t, db.Order("created_at DESC, id DESC").Find(&again).Error)
	assert.Equal(t, after[0].ID, again[0].ID)
}

// 老格式 / 人工写进去的时间不认识就不动, 迁移不能因此挡住启动
func TestNormalizeSQLiteArticleTimesIgnoresUnknownFormat(t *testing.T) {
	db := newModelDB(t)
	article := Article{Title: "手工时间", Status: STATUS_PUBLIC}
	article.CreatedAt = time.Now()
	assert.Nil(t, db.Create(&article).Error)
	assert.Nil(t, db.Exec("UPDATE article SET created_at = ? WHERE id = ?", "not-a-time", article.ID).Error)
	assert.Nil(t, normalizeSQLiteArticleTimes(db))

	var raw []struct {
		CreatedAt string
	}
	assert.Nil(t, db.Raw("SELECT created_at FROM article WHERE id = ?", article.ID).Scan(&raw).Error)
	if assert.Len(t, raw, 1) {
		assert.Equal(t, "not-a-time", raw[0].CreatedAt)
	}
}
