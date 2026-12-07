package model

import (
	"context"
	"fmt"
	"strconv"

	g "gin-blog/internal/global"

	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

/*
热门文章

阅读量只在 Redis 的 zset 里累加, 数据库没有对应字段 (见 counter_snapshot.go)。
排行榜里可能还留着已删除 / 转私密的文章, 所以按名次多取几倍, 过滤后再截到 limit;
否则回收站里一篇高阅读量的文章就能把榜单挤出一个空位。
*/
type HotArticleVO struct {
	Id        int    `json:"id"`
	Title     string `json:"title"`
	Img       string `json:"img"`
	ViewCount int64  `json:"view_count"`
}

func GetHotArticles(db *gorm.DB, rdb *redis.Client, limit int) ([]HotArticleVO, error) {
	list := make([]HotArticleVO, 0, limit)
	if limit <= 0 {
		return list, nil
	}

	pairs, err := rdb.ZRevRangeWithScores(context.Background(), g.ARTICLE_VIEW_COUNT, 0, int64(limit*3-1)).Result()
	if err != nil {
		return list, err
	}
	if len(pairs) == 0 {
		return list, nil
	}

	ids := make([]int, 0, len(pairs))
	for _, p := range pairs {
		if id, err := strconv.Atoi(fmt.Sprint(p.Member)); err == nil {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return list, nil
	}

	type articleBrief struct {
		Id    int
		Title string
		Img   string
	}
	var rows []articleBrief
	if err := db.Model(&Article{}).
		Select("id, title, img").
		Where("id IN ? AND status = ? AND is_delete = ?", ids, STATUS_PUBLIC, false).
		Find(&rows).Error; err != nil {
		return list, err
	}

	byId := make(map[int]articleBrief, len(rows))
	for _, r := range rows {
		byId[r.Id] = r
	}
	for _, p := range pairs {
		id, err := strconv.Atoi(fmt.Sprint(p.Member))
		if err != nil {
			continue
		}
		r, ok := byId[id]
		if !ok {
			continue
		}
		list = append(list, HotArticleVO{
			Id:        r.Id,
			Title:     r.Title,
			Img:       r.Img,
			ViewCount: int64(p.Score),
		})
		if len(list) >= limit {
			break
		}
	}
	return list, nil
}
