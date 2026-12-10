package model

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

/*
内容相关模型的测试

initModelDB 用的是 file::memory:, 事务里换连接会拿到空库,
所以这里单独用 cache=shared + 每个测试独立的库名。
*/
func newModelDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:" + strings.NewReplacer("/", "_", " ", "_").Replace(t.Name()) +
		"?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		SkipDefaultTransaction: true,
		NamingStrategy:         schema.NamingStrategy{SingularTable: true},
	})
	assert.Nil(t, err)
	assert.Nil(t, MakeMigrate(db))
	return db
}

func TestCategoryCRUD(t *testing.T) {
	db := newModelDB(t)

	c, err := SaveOrUpdateCategory(db, 0, "后端")
	assert.Nil(t, err)
	assert.NotZero(t, c.ID)

	// id > 0 走更新
	_, err = SaveOrUpdateCategory(db, c.ID, "服务端")
	assert.Nil(t, err)
	got, err := GetCategoryById(db, c.ID)
	assert.Nil(t, err)
	assert.Equal(t, "服务端", got.Name)

	byName, err := GetCategoryByName(db, "服务端")
	assert.Nil(t, err)
	assert.Equal(t, c.ID, byName.ID)

	options, err := GetCategoryOption(db)
	assert.Nil(t, err)
	assert.Len(t, options, 1)

	rows, err := DeleteCategory(db, []int{c.ID})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)
}

// 分类列表只统计已发布且未删除的文章
func TestGetCategoryListArticleCount(t *testing.T) {
	db := newModelDB(t)
	c, _ := SaveOrUpdateCategory(db, 0, "后端")

	assert.Nil(t, db.Create(&Article{Title: "已发布", CategoryId: c.ID, Status: 1}).Error)
	assert.Nil(t, db.Create(&Article{Title: "草稿", CategoryId: c.ID, Status: 3}).Error)
	assert.Nil(t, db.Create(&Article{Title: "回收站", CategoryId: c.ID, Status: 1, IsDelete: true}).Error)

	list, total, err := GetCategoryList(db, 1, 10, "", "", "", false)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, 1, list[0].ArticleCount)

	// 后台管理页: 草稿也计入(删除守卫数的就是这些文章), 回收站仍不计
	adminList, _, err := GetCategoryList(db, 1, 10, "", "", "", true)
	assert.Nil(t, err)
	assert.Equal(t, 2, adminList[0].ArticleCount)

	// 关键字过滤
	_, total, err = GetCategoryList(db, 1, 10, "前端", "", "", false)
	assert.Nil(t, err)
	assert.Zero(t, total)
}

// 后台分类表格排序: 同样只接受白名单字段
func TestGetCategoryListSorting(t *testing.T) {
	db := newModelDB(t)

	alpha, _ := SaveOrUpdateCategory(db, 0, "Alpha")
	beta, _ := SaveOrUpdateCategory(db, 0, "Beta")
	assert.Nil(t, db.Create(&Article{Title: "a1", CategoryId: alpha.ID, Status: 1}).Error)
	assert.Nil(t, db.Create(&Article{Title: "a2", CategoryId: alpha.ID, Status: 1}).Error)
	assert.Nil(t, db.Create(&Article{Title: "b1", CategoryId: beta.ID, Status: 1}).Error)
	// 草稿不计入文章量, 但分类本身仍要出现在列表里
	assert.Nil(t, db.Create(&Article{Title: "b2", CategoryId: beta.ID, Status: 3}).Error)

	list, total, err := GetCategoryList(db, 1, 10, "", "article_count", "asc", false)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Equal(t, []string{"Beta", "Alpha"}, []string{list[0].Name, list[1].Name})
	assert.Equal(t, 1, list[0].ArticleCount)

	list, _, err = GetCategoryList(db, 1, 10, "", "name", "asc", false)
	assert.Nil(t, err)
	assert.Equal(t, []string{"Alpha", "Beta"}, []string{list[0].Name, list[1].Name})

	list, _, err = GetCategoryList(db, 1, 10, "", "article_count; DROP TABLE category;--", "asc", false)
	assert.Nil(t, err)
	assert.Len(t, list, 2)
}

func TestTagCRUD(t *testing.T) {
	db := newModelDB(t)

	tag, err := SaveOrUpdateTag(db, 0, "Go")
	assert.Nil(t, err)
	assert.NotZero(t, tag.ID)

	_, err = SaveOrUpdateTag(db, tag.ID, "Golang")
	assert.Nil(t, err)

	options, err := GetTagOption(db)
	assert.Nil(t, err)
	assert.Len(t, options, 1)
	assert.Equal(t, "Golang", options[0].Name)
}

// 标签列表带上每个标签关联的文章数
func TestGetTagListArticleCount(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	article := Article{Title: "文章", Status: 1, Tags: []*Tag{tag}}
	assert.Nil(t, db.Create(&article).Error)

	list, total, err := GetTagList(db, 1, 10, "", "", "", false)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, 1, list[0].ArticleCount)

	// 草稿和回收站里的文章不计入标签文章量
	assert.Nil(t, db.Create(&Article{Title: "草稿", Status: 3, Tags: []*Tag{tag}}).Error)
	assert.Nil(t, db.Create(&Article{Title: "回收站", Status: 1, IsDelete: true, Tags: []*Tag{tag}}).Error)
	list, total, err = GetTagList(db, 1, 10, "", "", "", false)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, 1, list[0].ArticleCount)

	// 后台管理页: 草稿也计入, 回收站仍不计
	adminList, _, err := GetTagList(db, 1, 10, "", "", "", true)
	assert.Nil(t, err)
	assert.Equal(t, 2, adminList[0].ArticleCount)

	names, err := GetTagNamesByArticleId(db, article.ID)
	assert.Nil(t, err)
	assert.Equal(t, []string{"Go"}, names)

	_, total, err = GetTagList(db, 1, 10, "Rust", "", "", false)
	assert.Nil(t, err)
	assert.Zero(t, total)
}

// 后台表格排序: 只接受白名单列, 非法的 order_by 回落到默认排序而不是拼进 SQL
func TestGetTagListSorting(t *testing.T) {
	db := newModelDB(t)

	alpha, _ := SaveOrUpdateTag(db, 0, "Alpha")
	beta, _ := SaveOrUpdateTag(db, 0, "Beta")
	assert.Nil(t, db.Create(&Article{Title: "a1", Status: 1, Tags: []*Tag{alpha}}).Error)
	assert.Nil(t, db.Create(&Article{Title: "a2", Status: 1, Tags: []*Tag{alpha}}).Error)
	assert.Nil(t, db.Create(&Article{Title: "b1", Status: 1, Tags: []*Tag{beta}}).Error)

	list, total, err := GetTagList(db, 1, 10, "", "article_count", "asc", false)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total, "总数按标签去重, 不能被文章行数放大")
	if !assert.Len(t, list, 2) {
		t.Logf("list=%+v", list)
		return
	}
	assert.Equal(t, []string{"Beta", "Alpha"}, []string{list[0].Name, list[1].Name})

	list, _, err = GetTagList(db, 1, 10, "", "name", "asc", false)
	assert.Nil(t, err)
	assert.Equal(t, []string{"Alpha", "Beta"}, []string{list[0].Name, list[1].Name})

	// 非法字段名不能进 ORDER BY, 回落默认排序即可
	list, _, err = GetTagList(db, 1, 10, "", "name; DROP TABLE tag;--", "asc", false)
	assert.Nil(t, err)
	assert.Len(t, list, 2)
}

func TestMessageCRUD(t *testing.T) {
	db := newModelDB(t)

	m1, err := SaveMessage(db, "张三", "avatar", "留言1", "127.0.0.1", "内网IP", 10, false)
	assert.Nil(t, err)
	m2, err := SaveMessage(db, "李四", "avatar", "留言2", "127.0.0.1", "内网IP", 10, true)
	assert.Nil(t, err)

	// 昵称模糊查询
	list, total, err := GetMessageList(db, 1, 10, "张", "", nil, time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, m1.ID, list[0].ID)

	// 内容关键字: 只命中内容里带「言1」的, 和昵称过滤可以叠加
	list, total, err = GetMessageList(db, 1, 10, "", "言1", nil, time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, m1.ID, list[0].ID)
	_, total, err = GetMessageList(db, 1, 10, "李四", "言1", nil, time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(0), total)

	// 审核状态过滤
	reviewed := true
	list, total, err = GetMessageList(db, 1, 10, "", "", &reviewed, time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, m2.ID, list[0].ID)

	rows, err := UpdateMessagesReview(db, []int{m1.ID}, true)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)
	_, total, _ = GetMessageList(db, 1, 10, "", "", &reviewed, time.Time{}, time.Time{})
	assert.Equal(t, int64(2), total)

	rows, err = DeleteMessages(db, []int{m1.ID, m2.ID})
	assert.Nil(t, err)
	assert.Equal(t, int64(2), rows)
}

// 后台留言列表按留言时间过滤: 起止都含当天
func TestGetMessageListDateRange(t *testing.T) {
	db := newModelDB(t)
	at := func(day int) time.Time { return time.Date(2026, 3, day, 12, 0, 0, 0, time.Local) }
	for _, day := range []int{1, 5, 10} {
		m, err := SaveMessage(db, "昵称"+strconv.Itoa(day), "", "内容", "", "", 0, true)
		assert.Nil(t, err)
		assert.Nil(t, db.Model(m).UpdateColumn("created_at", at(day)).Error)
	}

	_, total, err := GetMessageList(db, 1, 10, "", "", nil, at(1), at(11))
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total)
	_, total, err = GetMessageList(db, 1, 10, "", "", nil, at(6), time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	_, total, err = GetMessageList(db, 1, 10, "", "", nil, time.Time{}, at(6))
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
}

func TestFriendLinkCRUD(t *testing.T) {
	db := newModelDB(t)

	link, err := SaveOrUpdateLink(db, 0, "博客", "avatar", "https://test.com", "简介")
	assert.Nil(t, err)
	assert.NotZero(t, link.ID)

	_, err = SaveOrUpdateLink(db, link.ID, "新博客", "avatar", "https://test.com", "简介")
	assert.Nil(t, err)

	list, total, err := GetLinkList(db, 1, 10, "新")
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "新博客", list[0].Name)

	_, total, err = GetLinkList(db, 1, 10, "不存在")
	assert.Nil(t, err)
	assert.Zero(t, total)
}

func TestGetOperationLogList(t *testing.T) {
	db := newModelDB(t)
	assert.Nil(t, db.Create(&OperationLog{OptModule: "文章", OptDesc: "新增文章"}).Error)
	assert.Nil(t, db.Create(&OperationLog{OptModule: "标签", OptDesc: "删除标签"}).Error)

	list, total, err := GetOperationLogList(db, 1, 10, "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, list, 2)

	_, total, err = GetOperationLogList(db, 1, 10, "文章", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
}

// 前台首页统计: 只算已发布未删除的文章、审核通过的留言
func TestGetFrontStatistics(t *testing.T) {
	db := newModelDB(t)
	assert.Nil(t, db.Create(&Article{Title: "已发布", Status: 1}).Error)
	assert.Nil(t, db.Create(&Article{Title: "回收站", Status: 1, IsDelete: true}).Error)
	_, _ = SaveOrUpdateCategory(db, 0, "后端")
	_, _ = SaveOrUpdateTag(db, 0, "Go")
	_, _ = SaveMessage(db, "张三", "", "留言", "", "", 10, true)
	_, _ = SaveMessage(db, "李四", "", "待审核的留言", "", "", 10, false)
	assert.Nil(t, db.Create(&UserAuth{Username: "test", Password: "x"}).Error)

	data, err := GetFrontStatistics(db)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), data.ArticleCount)
	assert.Equal(t, int64(1), data.UserCount)
	assert.Equal(t, int64(1), data.MessageCount)
	assert.Equal(t, int64(1), data.CategoryCount)
	assert.Equal(t, int64(1), data.TagCount)
	assert.NotNil(t, data.Config)
}
