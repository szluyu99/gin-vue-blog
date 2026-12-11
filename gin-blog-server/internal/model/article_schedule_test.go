package model

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 到点的定时文章转公开: created_at 用 publish_at 覆盖、publish_at 清空;
// 还没到点 / 别的时间字段不能被误转
func TestPublishScheduledArticles(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()

	dueAt := now.Add(-time.Minute)
	due := Article{Title: "到点", Status: STATUS_SCHEDULED, PublishAt: &dueAt}
	futureAt := now.Add(time.Hour)
	future := Article{Title: "没到点", Status: STATUS_SCHEDULED, PublishAt: &futureAt}
	// 私密文章即使带着一个过去的时间也不能被转公开
	secretAt := now.Add(-time.Hour)
	secret := Article{Title: "私密", Status: STATUS_SECRET, PublishAt: &secretAt}
	public := Article{Title: "已公开", Status: STATUS_PUBLIC}
	// 回收站里的定时文章不能被悄悄转公开: 恢复出来时会直接上线, 违背排期
	deleted := Article{Title: "回收站", Status: STATUS_SCHEDULED, PublishAt: &dueAt, IsDelete: true}
	for _, article := range []*Article{&due, &future, &secret, &public, &deleted} {
		assert.Nil(t, db.Create(article).Error)
	}

	rows, err := PublishScheduledArticles(db, now)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)

	// 每次用新结构体: 复用带主键的 struct 会把上一次的主键带进查询
	load := func(id int) Article {
		var article Article
		assert.Nil(t, db.First(&article, id).Error)
		return article
	}

	gotDue := load(due.ID)
	assert.Equal(t, STATUS_PUBLIC, gotDue.Status)
	assert.Nil(t, gotDue.PublishAt)
	// 发布时间成为排序用的创建时间
	assert.WithinDuration(t, dueAt, gotDue.CreatedAt, time.Second)

	gotFuture := load(future.ID)
	assert.Equal(t, STATUS_SCHEDULED, gotFuture.Status)
	assert.NotNil(t, gotFuture.PublishAt)

	gotSecret := load(secret.ID)
	assert.Equal(t, STATUS_SECRET, gotSecret.Status)
	assert.NotNil(t, gotSecret.PublishAt)

	// 回收站里的保持定时状态与排期, 恢复后按原计划处理
	gotDeleted := load(deleted.ID)
	assert.Equal(t, STATUS_SCHEDULED, gotDeleted.Status)
	assert.NotNil(t, gotDeleted.PublishAt)

	// 再跑一次不会重复处理
	rows, err = PublishScheduledArticles(db, now)
	assert.Nil(t, err)
	assert.Zero(t, rows)
}

// 回归: 后台提交的是 UTC 时间, SQLite 按带偏移的文本比较会忽略时区,
// 东八区部署下 publish_at 会提前 8 小时命中。这里手工写一条 UTC 文本模拟。
func TestPublishScheduledArticlesRespectsUTCOffset(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()

	article := Article{Title: "UTC 定时", Status: STATUS_SCHEDULED}
	assert.Nil(t, db.Create(&article).Error)
	// 入库时刻比 now 晚 2 小时, 但按 UTC 墙钟存 (和旧版本/后台直接提交一致)
	utcWall := now.UTC().Add(2 * time.Hour).Format("2006-01-02 15:04:05-07:00")
	assert.Nil(t, db.Exec("UPDATE article SET publish_at = ? WHERE id = ?", utcWall, article.ID).Error)

	rows, err := PublishScheduledArticles(db, now)
	assert.Nil(t, err)
	assert.Zero(t, rows, "还差 2 小时, 不能提前发布")

	// 同一格式改成 1 小时前: 应该正常转公开
	pastWall := now.UTC().Add(-time.Hour).Format("2006-01-02 15:04:05-07:00")
	assert.Nil(t, db.Exec("UPDATE article SET publish_at = ? WHERE id = ?", pastWall, article.ID).Error)
	rows, err = PublishScheduledArticles(db, now)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)
}

// 立即发布: 只动定时文章, 草稿 / 已发布的混进来原样不动, 空正文的不发
func TestPublishArticlesNow(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	futureAt := now.Add(time.Hour)
	scheduled := Article{Title: "定时", Status: STATUS_SCHEDULED, Content: "正文", PublishAt: &futureAt}
	draft := Article{Title: "草稿", Status: STATUS_DRAFT, Content: "正文"}
	already := Article{Title: "已公开", Status: STATUS_PUBLIC, Content: "正文"}
	empty := Article{Title: "空正文", Status: STATUS_SCHEDULED, PublishAt: &futureAt}
	deleted := Article{Title: "已删除", Status: STATUS_SCHEDULED, Content: "正文", IsDelete: true, PublishAt: &futureAt}
	for _, article := range []*Article{&scheduled, &draft, &already, &empty, &deleted} {
		assert.Nil(t, db.Create(article).Error)
	}

	ids := []int{scheduled.ID, draft.ID, already.ID, empty.ID, deleted.ID}
	rows, err := PublishArticlesNow(db, ids, now)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows, "只有一条正常的定时文章应该被发布")

	load := func(id int) Article {
		var article Article
		assert.Nil(t, db.First(&article, id).Error)
		return article
	}

	got := load(scheduled.ID)
	assert.Equal(t, STATUS_PUBLIC, got.Status)
	assert.Nil(t, got.PublishAt)
	// 立即发布是按「现在」上线, 不能保留原来的预约时间
	assert.WithinDuration(t, now, got.CreatedAt, time.Second)

	assert.Equal(t, STATUS_DRAFT, load(draft.ID).Status)
	assert.Equal(t, STATUS_PUBLIC, load(already.ID).Status)
	// 空正文的仍是定时状态, 不会被绕开正文校验发出去
	gotEmpty := load(empty.ID)
	assert.Equal(t, STATUS_SCHEDULED, gotEmpty.Status)
	assert.NotNil(t, gotEmpty.PublishAt)
	assert.Equal(t, STATUS_SCHEDULED, load(deleted.ID).Status)

	// 重复调用不会重复计数
	rows, err = PublishArticlesNow(db, ids, now)
	assert.Nil(t, err)
	assert.Zero(t, rows)
}

// 批量转私密 / 草稿要清掉定时时间, 否则文章改存草稿后还会到点自己上线
func TestUpdateArticleStatusClearsPublishAt(t *testing.T) {
	db := newModelDB(t)
	at := time.Now().Add(time.Hour)
	article := Article{Title: "定时", Status: STATUS_SCHEDULED, PublishAt: &at}
	assert.Nil(t, db.Create(&article).Error)

	rows, err := UpdateArticleStatus(db, []int{article.ID}, STATUS_DRAFT)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)

	var got Article
	assert.Nil(t, db.First(&got, article.ID).Error)
	assert.Equal(t, STATUS_DRAFT, got.Status)
	assert.Nil(t, got.PublishAt)
}
