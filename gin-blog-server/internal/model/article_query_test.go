package model

import (
	"bytes"
	"log"
	"strings"
	"time"

	"testing"

	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func seedArticle(t *testing.T, db *gorm.DB, a Article) *Article {
	t.Helper()
	assert.Nil(t, db.Create(&a).Error)
	return &a
}

// 后台文章列表的各种过滤条件
func TestGetArticleListFilters(t *testing.T) {
	db := newModelDB(t)
	category, _ := SaveOrUpdateCategory(db, 0, "后端")
	tag, _ := SaveOrUpdateTag(db, 0, "Go")

	public := seedArticle(t, db, Article{
		Title: "公开文章", Status: STATUS_PUBLIC, Type: TYPE_ORIGINAL,
		CategoryId: category.ID, Tags: []*Tag{tag},
	})
	seedArticle(t, db, Article{Title: "草稿", Status: STATUS_DRAFT, Type: TYPE_REPRINT})
	seedArticle(t, db, Article{Title: "回收站文章", Status: STATUS_PUBLIC, IsDelete: true})

	// 无条件
	_, total, err := GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total)

	// 标题模糊
	list, total, err := GetArticleList(db, 1, 10, "公开", nil, 0, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, public.ID, list[0].ID)

	// 回收站
	isDelete := true
	list, total, err = GetArticleList(db, 1, 10, "", &isDelete, 0, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "回收站文章", list[0].Title)

	// 状态 / 类型 / 分类 / 标签
	_, total, _ = GetArticleList(db, 1, 10, "", nil, STATUS_DRAFT, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Equal(t, int64(1), total)
	_, total, _ = GetArticleList(db, 1, 10, "", nil, 0, TYPE_REPRINT, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Equal(t, int64(1), total)
	_, total, _ = GetArticleList(db, 1, 10, "", nil, 0, 0, category.ID, 0, "", "", time.Time{}, time.Time{})
	assert.Equal(t, int64(1), total)
	list, total, _ = GetArticleList(db, 1, 10, "", nil, 0, 0, 0, tag.ID, "", "", time.Time{}, time.Time{})
	assert.Equal(t, int64(1), total)
	assert.Equal(t, public.ID, list[0].ID)
}

// 后台文章列表按创建日期过滤: 起止都含当天, 结束日是次日零点开区间
func TestGetArticleListDateRange(t *testing.T) {
	db := newModelDB(t)
	at := func(month, day int) time.Time {
		return time.Date(2026, time.Month(month), day, 12, 0, 0, 0, time.Local)
	}
	early := seedArticle(t, db, Article{Title: "三月初", Status: STATUS_PUBLIC})
	middle := seedArticle(t, db, Article{Title: "三月中", Status: STATUS_PUBLIC})
	late := seedArticle(t, db, Article{Title: "四月", Status: STATUS_PUBLIC})
	for article, created := range map[*Article]time.Time{
		early:  at(3, 1),
		middle: at(3, 5),
		late:   at(4, 1),
	} {
		assert.Nil(t, db.Model(article).UpdateColumn("created_at", created).Error)
	}

	ids := func(list []Article) []int {
		out := make([]int, 0, len(list))
		for _, a := range list {
			out = append(out, a.ID)
		}
		return out
	}

	// 3-01 到 3-10: 结束日当天也算, 4 月的不算
	list, total, err := GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", "", at(3, 1), at(3, 11))
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.ElementsMatch(t, []int{early.ID, middle.ID}, ids(list))

	// 只给起始 / 只给截止
	_, total, _ = GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", "", at(3, 6), time.Time{})
	assert.Equal(t, int64(1), total)
	_, total, _ = GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", "", time.Time{}, at(3, 6))
	assert.Equal(t, int64(2), total)
}

// 后台文章列表排序: created / updated 按对应时间倒序, 非法值回落默认(新 id 优先)
func TestGetArticleListSort(t *testing.T) {
	db := newModelDB(t)
	// 三篇文章让「id 倒序 / 创建时间倒序 / 更新时间倒序」三种顺序互不相同
	a := seedArticle(t, db, Article{Title: "新创建旧更新", Status: STATUS_PUBLIC})
	b := seedArticle(t, db, Article{Title: "旧创建新更新", Status: STATUS_PUBLIC})
	c := seedArticle(t, db, Article{Title: "中间", Status: STATUS_PUBLIC})
	at := func(day int) time.Time { return time.Date(2026, 3, day, 12, 0, 0, 0, time.Local) }
	for article, times := range map[*Article][2]time.Time{
		a: {at(5), at(1)},
		b: {at(1), at(5)},
		c: {at(3), at(3)},
	} {
		assert.Nil(t, db.Model(article).UpdateColumn("created_at", times[0]).Error)
		assert.Nil(t, db.Model(article).UpdateColumn("updated_at", times[1]).Error)
	}

	titles := func(list []Article) []string {
		out := make([]string, 0, len(list))
		for _, article := range list {
			out = append(out, article.Title)
		}
		return out
	}
	for _, tc := range []struct {
		sort string
		want []string
	}{
		{"", []string{"中间", "旧创建新更新", "新创建旧更新"}},
		{"created", []string{"新创建旧更新", "中间", "旧创建新更新"}},
		{"updated", []string{"旧创建新更新", "中间", "新创建旧更新"}},
		{"updated; DROP TABLE article;--", []string{"中间", "旧创建新更新", "新创建旧更新"}},
	} {
		list, total, err := GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", tc.sort, time.Time{}, time.Time{})
		assert.Nil(t, err)
		assert.Equal(t, int64(3), total)
		assert.Equal(t, tc.want, titles(list), tc.sort)
	}
}

// 归档年份统计: 只算公开且未删除的文章, 最近的年份在前
func TestGetArchiveYearCounts(t *testing.T) {
	db := newModelDB(t)
	mk := func(title string, created time.Time, status int, isDelete bool) {
		a := seedArticle(t, db, Article{Title: title, Status: status, IsDelete: isDelete})
		assert.Nil(t, db.Model(a).UpdateColumn("created_at", created).Error)
	}
	mk("2026 一", time.Date(2026, 3, 1, 12, 0, 0, 0, time.Local), STATUS_PUBLIC, false)
	mk("2026 二", time.Date(2026, 5, 1, 12, 0, 0, 0, time.Local), STATUS_PUBLIC, false)
	mk("2025 一", time.Date(2025, 9, 1, 12, 0, 0, 0, time.Local), STATUS_PUBLIC, false)
	// 元旦凌晨: 按本地时间属于 2026, 按 UTC 会落到 2025
	mk("2026 元旦凌晨", time.Date(2026, 1, 1, 3, 0, 0, 0, time.Local), STATUS_PUBLIC, false)
	// 私密 / 回收站不算
	mk("2026 私密", time.Date(2026, 1, 1, 12, 0, 0, 0, time.Local), STATUS_SECRET, false)
	mk("2025 回收站", time.Date(2025, 2, 1, 12, 0, 0, 0, time.Local), STATUS_PUBLIC, true)

	rows, err := GetArchiveYearCounts(db)
	assert.Nil(t, err)
	assert.Equal(t, []ArchiveYearCount{
		{Year: "2026", Count: 3},
		{Year: "2025", Count: 1},
	}, rows)
}

// 一篇文章挂多个标签时, join 会出多行; 总数要按文章去重
func TestGetArticleListTotalWithMultiTags(t *testing.T) {
	db := newModelDB(t)
	tag1, _ := SaveOrUpdateTag(db, 0, "Go")
	tag2, _ := SaveOrUpdateTag(db, 0, "SQL")

	seedArticle(t, db, Article{Title: "单标签", Status: STATUS_PUBLIC, Tags: []*Tag{tag1}})
	seedArticle(t, db, Article{Title: "双标签", Status: STATUS_PUBLIC, Tags: []*Tag{tag1, tag2}})
	seedArticle(t, db, Article{Title: "三标签", Status: STATUS_PUBLIC, Tags: []*Tag{tag1, tag2, mustTag(t, db, "Redis")}})

	list, total, err := GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total, "总数按文章去重, 不能被标签行数放大")
	assert.Len(t, list, 3)

	// 按标签过滤时总数同样只算文章
	_, total, err = GetArticleList(db, 1, 10, "", nil, 0, 0, 0, tag2.ID, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
}

func mustTag(t *testing.T, db *gorm.DB, name string) *Tag {
	t.Helper()
	tag, err := SaveOrUpdateTag(db, 0, name)
	assert.Nil(t, err)
	return tag
}

// 后台列表页用不到正文, 查询也不该把 content 读出来;
// 没有按标签过滤时更不该白连 article_tag 再 GROUP BY
func TestGetArticleListSkipsContentAndUselessJoin(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	seedArticle(t, db, Article{
		Title: "长文", Status: STATUS_PUBLIC, Content: strings.Repeat("正文内容", 500),
		Tags: []*Tag{tag},
	})

	var buf bytes.Buffer
	l := logger.New(log.New(&buf, "", 0), logger.Config{LogLevel: logger.Info})
	list, total, err := GetArticleList(db.Session(&gorm.Session{Logger: l}), 1, 10, "", nil, 0, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Empty(t, list[0].Content, "列表查询不返回正文")

	found := false
	for _, line := range strings.Split(buf.String(), "\n") {
		// 主查询按 is_top 排序, Preload 出来的标签查询没有
		if !strings.Contains(line, "ORDER BY is_top") {
			continue
		}
		found = true
		assert.NotContains(t, line, "content", "主查询不该带 content 列")
		assert.NotContains(t, line, "article_tag", "没有标签过滤时不该 join 关联表")
		assert.NotContains(t, line, "GROUP BY", "没有标签过滤时不需要去重分组")
	}
	assert.True(t, found, "没抓到主查询的 SQL")

	// 按标签过滤仍然要能查到, 且只算一次
	list, total, err = GetArticleList(db, 1, 10, "", nil, 0, 0, 0, tag.ID, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "长文", list[0].Title)
}

// 前台列表只出公开且未删除的文章, 置顶优先
func TestGetBlogArticleList(t *testing.T) {
	db := newModelDB(t)
	category, _ := SaveOrUpdateCategory(db, 0, "后端")
	tag, _ := SaveOrUpdateTag(db, 0, "Go")

	seedArticle(t, db, Article{Title: "普通", Status: STATUS_PUBLIC, CategoryId: category.ID, Tags: []*Tag{tag}})
	top := seedArticle(t, db, Article{Title: "置顶", Status: STATUS_PUBLIC, IsTop: true})
	seedArticle(t, db, Article{Title: "私密", Status: STATUS_SECRET})
	seedArticle(t, db, Article{Title: "已删除", Status: STATUS_PUBLIC, IsDelete: true})

	list, total, err := GetBlogArticleList(db, 1, 10, 0, 0)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Equal(t, top.ID, list[0].ID, "置顶文章排最前")

	_, total, err = GetBlogArticleList(db, 1, 10, category.ID, 0)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)

	_, total, err = GetBlogArticleList(db, 1, 10, 0, tag.ID)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
}

// 归档按发布时间倒序, 不受置顶影响, 也不跟着 id 走
//
// 曾经的 bug: 归档直接复用 GetBlogArticleList("is_top DESC, id DESC"),
// 于是置顶文章跑到时间轴最前, 而 id 顺序和发布时间不一致时整条时间轴都是乱的
func TestGetBlogArticleArchiveList(t *testing.T) {
	db := newModelDB(t)

	// 刻意让 id 递增方向和发布时间相反
	newest := seedArticle(t, db, Article{
		Title: "最新", Status: STATUS_PUBLIC,
		Model: Model{CreatedAt: time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)},
	})
	middle := seedArticle(t, db, Article{
		Title: "中间", Status: STATUS_PUBLIC, IsTop: true,
		Model: Model{CreatedAt: time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)},
	})
	oldest := seedArticle(t, db, Article{
		Title: "最早", Status: STATUS_PUBLIC,
		Model: Model{CreatedAt: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)},
	})
	seedArticle(t, db, Article{Title: "私密", Status: STATUS_SECRET})
	seedArticle(t, db, Article{Title: "已删除", Status: STATUS_PUBLIC, IsDelete: true})

	list, total, err := GetBlogArticleArchiveList(db, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total, "私密和已删除的不进归档")
	assert.Equal(t,
		[]int{newest.ID, middle.ID, oldest.ID},
		[]int{list[0].ID, list[1].ID, list[2].ID},
		"按时间倒序, 置顶的那篇(中间)不该被顶到最前",
	)

	// 分页也按同一个顺序切
	page2, _, err := GetBlogArticleArchiveList(db, 2, 2)
	assert.Nil(t, err)
	assert.Len(t, page2, 1)
	assert.Equal(t, oldest.ID, page2[0].ID)
}

func TestGetArticleDetail(t *testing.T) {
	db := newModelDB(t)
	category, _ := SaveOrUpdateCategory(db, 0, "后端")
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	article := seedArticle(t, db, Article{
		Title: "文章", Status: STATUS_PUBLIC, CategoryId: category.ID, Tags: []*Tag{tag},
	})
	secret := seedArticle(t, db, Article{Title: "私密", Status: STATUS_SECRET})

	got, err := GetArticle(db, article.ID)
	assert.Nil(t, err)
	assert.Equal(t, "后端", got.Category.Name)
	assert.Len(t, got.Tags, 1)

	// 前台只能拿到公开文章
	_, err = GetBlogArticle(db, article.ID)
	assert.Nil(t, err)
	_, err = GetBlogArticle(db, secret.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
}

// 上一篇 / 下一篇 / 最新 / 推荐
func TestArticleNavigationAndRecommend(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")

	a1 := seedArticle(t, db, Article{Title: "第一篇", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	a2 := seedArticle(t, db, Article{Title: "第二篇", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	a3 := seedArticle(t, db, Article{Title: "第三篇", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})

	last, err := GetLastArticle(db, a2.ID)
	assert.Nil(t, err)
	assert.Equal(t, a1.ID, last.ID)

	next, err := GetNextArticle(db, a2.ID)
	assert.Nil(t, err)
	assert.Equal(t, a3.ID, next.ID)

	newest, err := GetNewestList(db, 2)
	assert.Nil(t, err)
	assert.Len(t, newest, 2)

	// 同标签的其他文章
	recommend, err := GetRecommendList(db, a1.ID, 0, 5)
	assert.Nil(t, err)
	assert.Len(t, recommend, 2)
	for _, r := range recommend {
		assert.NotEqual(t, a1.ID, r.ID, "推荐里不能有自己")
	}
}

// 推荐按共有标签数排序, 一样多时新文章在前
func TestRecommendOrderedBySharedTags(t *testing.T) {
	db := newModelDB(t)
	goTag, _ := SaveOrUpdateTag(db, 0, "Go")
	dbTag, _ := SaveOrUpdateTag(db, 0, "数据库")
	cacheTag, _ := SaveOrUpdateTag(db, 0, "缓存")
	other, _ := SaveOrUpdateTag(db, 0, "其他")

	cur := seedArticle(t, db, Article{Title: "当前", Status: STATUS_PUBLIC, Tags: []*Tag{goTag, dbTag, cacheTag}})
	three := seedArticle(t, db, Article{Title: "三个相同", Status: STATUS_PUBLIC, Tags: []*Tag{goTag, dbTag, cacheTag}})
	oneOld := seedArticle(t, db, Article{Title: "一个相同(旧)", Status: STATUS_PUBLIC, Tags: []*Tag{goTag}})
	two := seedArticle(t, db, Article{Title: "两个相同", Status: STATUS_PUBLIC, Tags: []*Tag{goTag, dbTag, other}})
	oneNew := seedArticle(t, db, Article{Title: "一个相同(新)", Status: STATUS_PUBLIC, Tags: []*Tag{cacheTag}})
	seedArticle(t, db, Article{Title: "无关", Status: STATUS_PUBLIC, Tags: []*Tag{other}})

	recommend, err := GetRecommendList(db, cur.ID, 0, 10)
	assert.Nil(t, err)
	ids := make([]int, 0, len(recommend))
	for _, r := range recommend {
		ids = append(ids, r.ID)
	}
	assert.Equal(t, []int{three.ID, two.ID, oneNew.ID, oneOld.ID}, ids)

	// 条数限制在排序之后生效: 只要 2 篇时拿到最相关的两篇
	top2, err := GetRecommendList(db, cur.ID, 0, 2)
	assert.Nil(t, err)
	assert.Len(t, top2, 2)
	assert.Equal(t, three.ID, top2[0].ID)
	assert.Equal(t, two.ID, top2[1].ID)
}

// 推荐里「一样多时新文章优先」按发布时间, 不按 id: 导入的旧文 id 大但时间早
func TestRecommendTieBreakByPublishTime(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")

	cur := seedArticle(t, db, Article{Title: "当前", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	newer := seedArticle(t, db, Article{Title: "新的", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	imported := seedArticle(t, db, Article{Title: "导入的旧文", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})

	now := time.Now()
	assert.Nil(t, db.Model(&Article{}).Where("id = ?", newer.ID).UpdateColumn("created_at", now).Error)
	assert.Nil(t, db.Model(&Article{}).Where("id = ?", imported.ID).UpdateColumn("created_at", now.AddDate(-2, 0, 0)).Error)

	recommend, err := GetRecommendList(db, cur.ID, 0, 10)
	assert.Nil(t, err)
	assert.Len(t, recommend, 2)
	assert.Equal(t, newer.ID, recommend[0].ID, "同样相关时按发布时间, 不是 id")
	assert.Equal(t, imported.ID, recommend[1].ID)
}

// 标签命中的不够时用同分类的最新公开文章补足; 没有标签的文章也能有推荐
func TestRecommendFallsBackToCategory(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	cat, _ := SaveOrUpdateCategory(db, 0, "后端")
	otherCat, _ := SaveOrUpdateCategory(db, 0, "前端")

	cur := seedArticle(t, db, Article{Title: "当前", Status: STATUS_PUBLIC, CategoryId: cat.ID, Tags: []*Tag{tag}})
	byTag := seedArticle(t, db, Article{Title: "标签命中", Status: STATUS_PUBLIC, CategoryId: cat.ID, Tags: []*Tag{tag}})
	catNew := seedArticle(t, db, Article{Title: "同分类新", Status: STATUS_PUBLIC, CategoryId: cat.ID})
	catOld := seedArticle(t, db, Article{Title: "同分类旧", Status: STATUS_PUBLIC, CategoryId: cat.ID})
	seedArticle(t, db, Article{Title: "别的分类", Status: STATUS_PUBLIC, CategoryId: otherCat.ID})
	seedArticle(t, db, Article{Title: "同分类草稿", Status: STATUS_DRAFT, CategoryId: cat.ID})
	seedArticle(t, db, Article{Title: "同分类私密", Status: STATUS_SECRET, CategoryId: cat.ID})
	seedArticle(t, db, Article{Title: "同分类回收站", Status: STATUS_PUBLIC, CategoryId: cat.ID, IsDelete: true})

	now := time.Now()
	assert.Nil(t, db.Model(catNew).UpdateColumn("created_at", now).Error)
	assert.Nil(t, db.Model(catOld).UpdateColumn("created_at", now.AddDate(0, -1, 0)).Error)

	ids := func(list []RecommendArticleVO) []int {
		out := make([]int, 0, len(list))
		for _, item := range list {
			out = append(out, item.ID)
		}
		return out
	}

	// 标签命中的排前面, 其余用同分类的公开文章补足
	recommend, err := GetRecommendList(db, cur.ID, cat.ID, 3)
	assert.Nil(t, err)
	assert.Equal(t, []int{byTag.ID, catNew.ID, catOld.ID}, ids(recommend))

	// 不传分类时保持只按标签, 不补分类文章
	onlyTag, err := GetRecommendList(db, cur.ID, 0, 3)
	assert.Nil(t, err)
	assert.Equal(t, []int{byTag.ID}, ids(onlyTag))

	// 一篇文章没有任何标签: 推荐全部来自同分类
	noTag := seedArticle(t, db, Article{Title: "无标签", Status: STATUS_PUBLIC, CategoryId: cat.ID})
	// catNew 是刚设成最新的; 其余同分类文章按发布时间, catOld 是一个月前的被截掉
	fromCategory, err := GetRecommendList(db, noTag.ID, cat.ID, 2)
	assert.Nil(t, err)
	assert.Equal(t, []int{catNew.ID, byTag.ID}, ids(fromCategory))
}

// 草稿 / 私密文章不能出现在推荐和上下篇里: 它们会露出标题和封面
func TestHiddenArticlesNotInPublicNavigation(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")

	pub1 := seedArticle(t, db, Article{Title: "公开一", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	draft := seedArticle(t, db, Article{Title: "草稿", Status: STATUS_DRAFT, Tags: []*Tag{tag}})
	pub2 := seedArticle(t, db, Article{Title: "公开二", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})
	private := seedArticle(t, db, Article{Title: "私密", Status: STATUS_SECRET, Tags: []*Tag{tag}})
	pub3 := seedArticle(t, db, Article{Title: "公开三", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})

	// 上一篇: 跨过中间的草稿
	last, err := GetLastArticle(db, pub2.ID)
	assert.Nil(t, err)
	assert.Equal(t, pub1.ID, last.ID)

	// 下一篇: 跨过中间的私密文章
	next, err := GetNextArticle(db, pub2.ID)
	assert.Nil(t, err)
	assert.Equal(t, pub3.ID, next.ID)

	// 推荐里不能出现草稿或私密文章
	recommend, err := GetRecommendList(db, pub1.ID, 0, 10)
	assert.Nil(t, err)
	for _, r := range recommend {
		assert.NotEqual(t, draft.ID, r.ID)
		assert.NotEqual(t, private.ID, r.ID)
	}
}

func TestArticleTopSoftDeleteAndDelete(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	article := seedArticle(t, db, Article{Title: "文章", Status: STATUS_PUBLIC, Tags: []*Tag{tag}})

	assert.Nil(t, UpdateArticleTop(db, article.ID, true))
	got, _ := GetArticle(db, article.ID)
	assert.True(t, got.IsTop)

	rows, err := UpdateArticleSoftDelete(db, []int{article.ID}, true)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)
	got, _ = GetArticle(db, article.ID)
	assert.True(t, got.IsDelete)
	// 只改 is_delete, 置顶状态保留 (前台列表已经过滤了回收站文章)
	assert.True(t, got.IsTop)

	// 物理删除会一并清掉标签关联
	rows, _, err = DeleteArticle(db, []int{article.ID})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)

	var count int64
	db.Model(&ArticleTag{}).Where("article_id = ?", article.ID).Count(&count)
	assert.Zero(t, count)
}

// 物理删除文章要连带删掉文章下的评论(含回复), 并把评论 id 交给调用方清理 Redis
func TestDeleteArticleRemovesComments(t *testing.T) {
	db := newModelDB(t)
	gone := seedArticle(t, db, Article{Title: "待删除", Status: STATUS_PUBLIC})
	kept := seedArticle(t, db, Article{Title: "保留", Status: STATUS_PUBLIC})

	comment, err := AddComment(db, 1, TYPE_ARTICLE, gone.ID, "评论", true)
	assert.Nil(t, err)
	reply, err := ReplyComment(db, 2, 1, comment.ID, "回复", true)
	assert.Nil(t, err)
	keptComment, err := AddComment(db, 1, TYPE_ARTICLE, kept.ID, "别动我", true)
	assert.Nil(t, err)
	linkComment, err := AddComment(db, 1, TYPE_LINK, 0, "友链留言", true)
	assert.Nil(t, err)

	// 指向被删文章的通知一起清; 别的文章、联动的通知不动
	assert.Nil(t, AddNotification(db, &Notification{
		UserId: 1, Type: NOTIFY_ARTICLE_COMMENT, ArticleId: gone.ID, CommentId: comment.ID, Content: "文章通知",
	}))
	assert.Nil(t, AddNotification(db, &Notification{
		UserId: 2, Type: NOTIFY_COMMENT_REPLY, ArticleId: kept.ID, CommentId: keptComment.ID, Content: "别的文章",
	}))
	assert.Nil(t, AddNotification(db, &Notification{
		UserId: 1, Type: NOTIFY_TALK_COMMENT, ArticleId: gone.ID, CommentId: 0, Content: "同 id 的说说通知",
	}))

	// 收藏关系: 文章删了还留着会让收藏总数多算, id 复用时新文章直接继承旧收藏
	assert.Nil(t, AddArticleFavorite(db, 1, gone.ID))
	assert.Nil(t, AddArticleFavorite(db, 2, gone.ID))
	assert.Nil(t, AddArticleFavorite(db, 1, kept.ID))

	// 修订历史也要跟着删, 否则正文快照永远留在库里
	assert.Nil(t, AddArticleRevision(db, gone, 1))
	var revCount int64
	assert.Nil(t, db.Model(&ArticleRevision{}).Where("article_id = ?", gone.ID).Count(&revCount).Error)
	assert.Equal(t, int64(1), revCount)

	rows, commentIds, err := DeleteArticle(db, []int{gone.ID})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), rows)
	assert.ElementsMatch(t, []int{comment.ID, reply.ID}, commentIds)

	var ids []int
	assert.Nil(t, db.Model(&Comment{}).Pluck("id", &ids).Error)
	assert.ElementsMatch(t, []int{keptComment.ID, linkComment.ID}, ids,
		"其他文章的评论和友链留言不受影响")

	var favArticleIds []int
	assert.Nil(t, db.Model(&ArticleFavorite{}).Pluck("article_id", &favArticleIds).Error)
	assert.ElementsMatch(t, []int{kept.ID}, favArticleIds, "被删文章的收藏关系要清掉, 其他文章不动")

	var left []Notification
	assert.Nil(t, db.Order("id").Find(&left).Error)
	assert.Len(t, left, 2, "只留下别的文章的通知和同 id 的说说通知")
	assert.Equal(t, NOTIFY_COMMENT_REPLY, left[0].Type)
	assert.Equal(t, NOTIFY_TALK_COMMENT, left[1].Type)

	assert.Nil(t, db.Model(&ArticleRevision{}).Where("article_id = ?", gone.ID).Count(&revCount).Error)
	assert.Zero(t, revCount, "修订历史要一起删掉")
}

// 迁移要真的把热点查询的索引建出来, 漏掉就是全表扫描
func TestHotQueryIndexesCreated(t *testing.T) {
	db := newModelDB(t)
	m := db.Migrator()

	cases := []struct {
		model any
		index string
	}{
		{&Article{}, "idx_article_list"},     // is_delete + status
		{&Article{}, "idx_article_category"}, // 按分类筛选
		{&Comment{}, "idx_comment_topic"},    // type + topic_id
		{&Comment{}, "idx_comment_parent"},   // 查回复
		{&Resource{}, "idx_resource_api"},    // url + method, 每个请求都要查
	}
	for _, c := range cases {
		assert.True(t, m.HasIndex(c.model, c.index), "缺少索引: "+c.index)
	}
}

// 标签名重复或为空时不能撞联合主键, 也不能建出没有名字的标签
func TestSaveArticleDedupesTags(t *testing.T) {
	db := newModelDB(t)
	article := Article{Title: "标题", Content: "内容", Status: STATUS_PUBLIC, Type: TYPE_ORIGINAL}
	assert.Nil(t, SaveOrUpdateArticle(db, &article, "", []string{"Go", "Go", " ", " Gin "}))

	var tags []Tag
	assert.Nil(t, db.Order("id").Find(&tags).Error)
	assert.Len(t, tags, 2, "重复和空白的标签只建一次")
	assert.Equal(t, "Go", tags[0].Name)
	assert.Equal(t, "Gin", tags[1].Name, "标签名要去掉首尾空白")

	var links []ArticleTag
	assert.Nil(t, db.Where("article_id = ?", article.ID).Find(&links).Error)
	assert.Len(t, links, 2, "每篇文章每个标签只关联一次")
}

// 导入 markdown: 草稿状态, 不带分类和标签
func TestImportArticle(t *testing.T) {
	db := newModelDB(t)
	user := UserAuth{Username: "admin", Password: "x", UserInfo: &UserInfo{Nickname: "管理员"}}
	assert.Nil(t, db.Create(&user).Error)

	article, err := ImportArticle(db, user.UserInfo.ID, "标题", "内容", "cover.png")
	assert.Nil(t, err)
	assert.NotZero(t, article.ID)

	list, total, err := GetArticleList(db, 1, 10, "", nil, 0, 0, 0, 0, "", "", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, "标题", list[0].Title)
	assert.Equal(t, "cover.png", list[0].Img)
	assert.Equal(t, user.UserInfo.ID, list[0].UserId)
	assert.Equal(t, STATUS_DRAFT, list[0].Status, "导入的文章是草稿")

	// 不再硬编码分类标签, 也不会凭空建出来
	assert.Zero(t, list[0].CategoryId)

	names, err := GetTagNamesByArticleId(db, list[0].ID)
	assert.Nil(t, err)
	assert.Empty(t, names)

	var count int64
	assert.Nil(t, db.Model(&Category{}).Count(&count).Error)
	assert.Zero(t, count)
	assert.Nil(t, db.Model(&Tag{}).Count(&count).Error)
	assert.Zero(t, count)

	// 文件名可能超过 varchar(100), 导入要按 rune 截断而不是直接报数据库错误
	longTitle := strings.Repeat("长", articleTitleLen+20)
	long, err := ImportArticle(db, user.UserInfo.ID, longTitle, "内容", "")
	assert.Nil(t, err)
	assert.Equal(t, string([]rune(longTitle)[:articleTitleLen]), long.Title)

	var saved Article
	assert.Nil(t, db.First(&saved, long.ID).Error)
	assert.Equal(t, long.Title, saved.Title)
}

// 前台列表按发布时间倒序 (置顶仍在最前): 后导入的历史文章 id 大但时间早, 不能排到新文章前面
func TestBlogArticleListOrdersByPublishTime(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	recent := seedArticle(t, db, Article{Model: Model{CreatedAt: now.Add(-time.Hour)}, Title: "新写的", Status: STATUS_PUBLIC})
	imported := seedArticle(t, db, Article{Model: Model{CreatedAt: now.AddDate(-3, 0, 0)}, Title: "导入的旧文", Status: STATUS_PUBLIC})
	top := seedArticle(t, db, Article{Model: Model{CreatedAt: now.AddDate(-5, 0, 0)}, Title: "置顶", Status: STATUS_PUBLIC, IsTop: true})

	list, _, err := GetBlogArticleList(db, 1, 10, 0, 0)
	assert.Nil(t, err)
	ids := []int{}
	for _, a := range list {
		ids = append(ids, a.ID)
	}
	assert.Equal(t, []int{top.ID, recent.ID, imported.ID}, ids)
}

// 上一篇 / 下一篇按发布时间相邻: 导入的旧文 id 大但时间早
func TestPrevNextByPublishTime(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	mid := seedArticle(t, db, Article{Model: Model{CreatedAt: now.AddDate(0, -1, 0)}, Title: "上月", Status: STATUS_PUBLIC})
	newest := seedArticle(t, db, Article{Model: Model{CreatedAt: now}, Title: "本周", Status: STATUS_PUBLIC})
	oldest := seedArticle(t, db, Article{Model: Model{CreatedAt: now.AddDate(-3, 0, 0)}, Title: "导入的旧文", Status: STATUS_PUBLIC})
	seedArticle(t, db, Article{Model: Model{CreatedAt: now.AddDate(0, 0, -15)}, Title: "私密", Status: STATUS_SECRET})

	last, err := GetLastArticle(db, mid.ID)
	assert.Nil(t, err)
	assert.Equal(t, oldest.ID, last.ID)
	next, err := GetNextArticle(db, mid.ID)
	assert.Nil(t, err)
	assert.Equal(t, newest.ID, next.ID, "跳过中间的私密文章")

	last, _ = GetLastArticle(db, oldest.ID)
	assert.Zero(t, last.ID, "最早的一篇没有上一篇")
	next, _ = GetNextArticle(db, newest.ID)
	assert.Zero(t, next.ID, "最新的一篇没有下一篇")
}

// 爬虫快照的分类 / 标签列表和前台列表同序: 置顶优先, 其余按发布时间
func TestPrerenderTermListsOrderByPublishTime(t *testing.T) {
	db := newModelDB(t)
	tag, _ := SaveOrUpdateTag(db, 0, "Go")
	cat := Category{Name: "后端"}
	assert.Nil(t, db.Create(&cat).Error)
	now := time.Now()
	recent := seedArticle(t, db, Article{Model: Model{CreatedAt: now}, Title: "新", Status: STATUS_PUBLIC, CategoryId: cat.ID, Tags: []*Tag{tag}})
	old := seedArticle(t, db, Article{Model: Model{CreatedAt: now.AddDate(-2, 0, 0)}, Title: "旧", Status: STATUS_PUBLIC, CategoryId: cat.ID, Tags: []*Tag{tag}})

	byCat, err := GetPublicArticlesByCategory(db, cat.ID, 10)
	assert.Nil(t, err)
	assert.Equal(t, []int{recent.ID, old.ID}, []int{byCat[0].ID, byCat[1].ID})
	byTag, err := GetPublicArticlesByTag(db, tag.ID, 10)
	assert.Nil(t, err)
	assert.Equal(t, []int{recent.ID, old.ID}, []int{byTag[0].ID, byTag[1].ID})
}

// 搜索: 标题命中的排前面, 同档按发布时间倒序; 两个搜索函数排序一致
func TestSearchArticleTitleMatchFirst(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	mk := func(title, content string, ago time.Duration) int {
		a := Article{Title: title, Content: content, Status: STATUS_PUBLIC}
		assert.Nil(t, db.Create(&a).Error)
		assert.Nil(t, db.Model(&a).UpdateColumn("created_at", now.Add(-ago)).Error)
		return a.ID
	}
	// id 越大越新插入, 但发布时间故意打乱
	oldTitle := mk("Golang 入门", "基础", 72*time.Hour)
	newBody := mk("随笔", "今天写了点 golang", time.Hour)
	newTitle := mk("GOLANG 并发", "goroutine", 24*time.Hour)
	oldBody := mk("周记", "提到 Golang", 48*time.Hour)

	want := []int{newTitle, oldTitle, newBody, oldBody}

	list, err := SearchArticle(db, "golang", 10)
	assert.Nil(t, err)
	got := make([]int, 0, len(list))
	for _, a := range list {
		got = append(got, a.ID)
	}
	assert.Equal(t, want, got)

	page, total, err := SearchArticlePage(db, "golang", 0, 0, "", "", time.Time{}, time.Time{}, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(4), total)
	got = got[:0]
	for _, a := range page {
		got = append(got, a.ID)
	}
	assert.Equal(t, want, got)

	// sort=new: 只看发布时间倒序, 标题命中不再优先
	page, total, err = SearchArticlePage(db, "golang", 0, 0, "", "new", time.Time{}, time.Time{}, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(4), total)
	got = got[:0]
	for _, a := range page {
		got = append(got, a.ID)
	}
	assert.Equal(t, []int{newBody, newTitle, oldBody, oldTitle}, got)
}

// 多词搜索: 每个词都要命中 (标题或正文), 顺序不限; 标题里命中的词越多越靠前
func TestSearchArticleMultipleTerms(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	mk := func(title, content string, ago time.Duration) int {
		a := Article{Title: title, Content: content, Status: STATUS_PUBLIC}
		assert.Nil(t, db.Create(&a).Error)
		assert.Nil(t, db.Model(&a).UpdateColumn("created_at", now.Add(-ago)).Error)
		return a.ID
	}
	// 发布时间故意和标题命中数相反: 标题两个词都中的最老, 也要排最前
	bothInTitle := mk("Gin 路由详解", "中间件", 72*time.Hour)
	oneInTitle := mk("Gin 入门", "路由注册", time.Hour)
	bothInBody := mk("随笔", "gin 和 路由 都提到", 48*time.Hour)
	onlyOne := mk("Gin 笔记", "和第二个词无关", 2*time.Hour)

	ids := func(list []Article) []int {
		out := make([]int, 0, len(list))
		for _, a := range list {
			out = append(out, a.ID)
		}
		return out
	}

	list, err := SearchArticle(db, "gin 路由", 10)
	assert.Nil(t, err)
	assert.Equal(t, []int{bothInTitle, oneInTitle, bothInBody}, ids(list))

	// 词序反过来结果一样
	list, err = SearchArticle(db, "路由 gin", 10)
	assert.Nil(t, err)
	assert.Equal(t, []int{bothInTitle, oneInTitle, bothInBody}, ids(list))

	// 只命中一个词的文章不出现
	for _, a := range list {
		assert.NotEqual(t, onlyOne, a.ID)
	}

	page, total, err := SearchArticlePage(db, "gin 路由", 0, 0, "", "", time.Time{}, time.Time{}, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(3), total)
	assert.Equal(t, []int{bothInTitle, oneInTitle, bothInBody}, ids(page))
}

// 定时发布列表按发布时间升序: 最近要上线的排最前
func TestGetArticleListScheduledByPublishTime(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	mk := func(title string, publishAt time.Time) int {
		a := Article{Title: title, Content: "正文", Status: STATUS_SCHEDULED, PublishAt: &publishAt}
		assert.Nil(t, db.Create(&a).Error)
		return a.ID
	}
	later := mk("后发", now.Add(48*time.Hour))
	sooner := mk("先发", now.Add(24*time.Hour))

	list, total, err := GetArticleList(db, 1, 10, "", nil, STATUS_SCHEDULED, 0, 0, 0, "", "publish", time.Time{}, time.Time{})
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
	assert.Equal(t, []int{sooner, later}, []int{list[0].ID, list[1].ID})
}

// 搜索按发布日期过滤: dateFrom 含当天, dateTo 是次日零点开区间, 起止都能单独用
func TestSearchArticleDateRange(t *testing.T) {
	db := newModelDB(t)
	at := func(month, day, hour int) time.Time {
		return time.Date(2026, time.Month(month), day, hour, 0, 0, 0, time.Local)
	}
	mk := func(title string, created time.Time) int {
		a := Article{Title: title, Content: "golang 正文", Status: STATUS_PUBLIC}
		assert.Nil(t, db.Create(&a).Error)
		assert.Nil(t, db.Model(&a).UpdateColumn("created_at", created).Error)
		return a.ID
	}
	february := mk("Golang 二月", at(2, 28, 10))
	marchFirst := mk("Golang 三月初", at(3, 1, 0))
	marchLast := mk("Golang 三月末", at(3, 10, 23))
	april := mk("Golang 四月", at(4, 1, 9))

	ids := func(list []Article) []int {
		out := make([]int, 0, len(list))
		for _, a := range list {
			out = append(out, a.ID)
		}
		return out
	}
	search := func(from, to time.Time) ([]int, int64) {
		list, total, err := SearchArticlePage(db, "golang", 0, 0, "", "", from, to, 1, 10)
		assert.Nil(t, err)
		return ids(list), total
	}

	// 起止都含当天: 3-01 00:00 和 3-10 23:00 都要进来, 边界外的不要
	got, total := search(at(3, 1, 0), at(3, 11, 0))
	assert.Equal(t, int64(2), total)
	assert.Equal(t, []int{marchLast, marchFirst}, got)

	// 只给起始日期: 之后发布的都算
	got, total = search(at(3, 2, 0), time.Time{})
	assert.Equal(t, int64(2), total)
	assert.Equal(t, []int{april, marchLast}, got)

	// 只给截止日期: 之前发布的都算, 结束当天包含在内
	got, total = search(time.Time{}, at(3, 2, 0))
	assert.Equal(t, int64(2), total)
	assert.Equal(t, []int{marchFirst, february}, got)

	// 区间内没有文章
	got, total = search(at(5, 1, 0), at(5, 2, 0))
	assert.Equal(t, int64(0), total)
	assert.Empty(t, got)
}

// 搜索按专栏过滤: 只返回该专栏的公开文章, 空串表示不限 (和分类 / 标签筛选同一个口径)
func TestSearchArticleBySeries(t *testing.T) {
	db := newModelDB(t)
	mk := func(title, series string, status int) int {
		a := Article{Title: title, Content: "golang 正文", Status: status, Series: series}
		assert.Nil(t, db.Create(&a).Error)
		return a.ID
	}
	seriesA := mk("Golang 专栏甲", "Go 进阶", STATUS_PUBLIC)
	mk("Golang 专栏乙", "Vue 实战", STATUS_PUBLIC)
	// 草稿即使同名专栏也不能出现在搜索结果里
	mk("Golang 专栏草稿", "Go 进阶", STATUS_DRAFT)

	list, total, err := SearchArticlePage(db, "golang", 0, 0, "Go 进阶", "", time.Time{}, time.Time{}, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, []int{seriesA}, []int{list[0].ID})

	// 不传专栏时两个公开的都出来
	_, total, err = SearchArticlePage(db, "golang", 0, 0, "", "", time.Time{}, time.Time{}, 1, 10)
	assert.Nil(t, err)
	assert.Equal(t, int64(2), total)
}

// 「最新文章」同一发布时间时新插入的排前面, 和列表 / 归档 / 上下篇的兜底一致
func TestNewestListTieBreak(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	a := seedArticle(t, db, Article{Title: "先发", Status: STATUS_PUBLIC})
	b := seedArticle(t, db, Article{Title: "后发", Status: STATUS_PUBLIC})
	assert.Nil(t, db.Model(&Article{}).Where("id IN ?", []int{a.ID, b.ID}).UpdateColumn("created_at", now).Error)

	list, err := GetNewestList(db, 5)
	assert.Nil(t, err)
	assert.Len(t, list, 2)
	assert.Equal(t, b.ID, list[0].ID)
	assert.Equal(t, a.ID, list[1].ID)
}

// 专栏列表 / 专栏详情: 只算公开且未删除的文章, 详情按专栏序号排
func TestSeriesListAndPage(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()

	first := seedArticle(t, db, Article{Title: "系列二", Status: STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 2, Img: "img-b"})
	second := seedArticle(t, db, Article{Title: "系列一", Status: STATUS_PUBLIC, Series: "Go 进阶", SeriesOrder: 1, Img: "img-a"})
	// 私密 / 回收站 / 不属于专栏的文章都不能出现在列表和详情里
	seedArticle(t, db, Article{Title: "私密", Status: STATUS_SECRET, Series: "Go 进阶", SeriesOrder: 3})
	seedArticle(t, db, Article{Title: "回收站", Status: STATUS_PUBLIC, Series: "Go 进阶", IsDelete: true})
	other := seedArticle(t, db, Article{Title: "Vue 专栏", Status: STATUS_PUBLIC, Series: "Vue 实战", SeriesOrder: 1})
	seedArticle(t, db, Article{Title: "散篇", Status: STATUS_PUBLIC})

	assert.Nil(t, db.Model(&Article{}).Where("id IN ?", []int{first.ID, second.ID}).UpdateColumn("created_at", now.Add(-time.Hour)).Error)
	assert.Nil(t, db.Model(&Article{}).Where("id = ?", other.ID).UpdateColumn("created_at", now).Error)

	list, err := GetSeriesList(db)
	assert.Nil(t, err)
	assert.Len(t, list, 2, "空专栏不计入")
	// 最近有更新的专栏在前
	assert.Equal(t, "Vue 实战", list[0].Name)
	assert.Equal(t, "Go 进阶", list[1].Name)
	assert.Equal(t, 1, list[0].Count)
	assert.Equal(t, 2, list[1].Count)
	assert.NotEmpty(t, list[1].Cover)

	page, err := GetSeriesPage(db, "Go 进阶")
	assert.Nil(t, err)
	assert.Equal(t, "Go 进阶", page.Name)
	got := make([]int, 0, len(page.Articles))
	for _, a := range page.Articles {
		got = append(got, a.ID)
	}
	assert.Equal(t, []int{second.ID, first.ID}, got, "按专栏序号升序, 私密和回收站的文章排除")
	assert.Equal(t, second.Img, page.Articles[0].Img)

	empty, err := GetSeriesPage(db, "  ")
	assert.Nil(t, err)
	assert.Empty(t, empty.Articles)

	gone, err := GetSeriesPage(db, "不存在的专栏")
	assert.Nil(t, err)
	assert.Empty(t, gone.Articles)
}

// 随便逛逛: 只在公开、未删除的文章里随机; 没有公开文章时明确返回不存在
func TestGetRandomPublicArticleID(t *testing.T) {
	db := newModelDB(t)

	if _, err := GetRandomPublicArticleID(db); !assert.ErrorIs(t, err, gorm.ErrRecordNotFound) {
		return
	}

	secret := Article{Title: "私密", Status: STATUS_SECRET}
	deleted := Article{Title: "回收站", Status: STATUS_PUBLIC, IsDelete: true}
	assert.Nil(t, db.Create(&secret).Error)
	assert.Nil(t, db.Create(&deleted).Error)
	// 只有私密和回收站时同样当作没有文章
	_, err := GetRandomPublicArticleID(db)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	pub := Article{Title: "公开", Status: STATUS_PUBLIC}
	assert.Nil(t, db.Create(&pub).Error)

	for i := 0; i < 20; i++ {
		id, err := GetRandomPublicArticleID(db)
		assert.Nil(t, err)
		assert.Equal(t, pub.ID, id, "只可能抽到公开文章")
	}
}
