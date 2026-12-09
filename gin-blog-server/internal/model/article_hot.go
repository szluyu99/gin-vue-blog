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
排行榜里可能还留着已删除 / 转私密的文章, 所以按名次往后扫, 过滤后再截到 limit;
否则回收站里一篇高阅读量的文章就能把榜单挤出一个空位。

不能只多取固定的 3 倍: 失效条目的占比不确定, 失效的比 3 倍还多时榜单会空出
名额甚至整张列表为空。这里按批往后扫, 直到凑够 limit 条或扫完/到达上限。
*/
type HotArticleVO struct {
	Id        int    `json:"id"`
	Title     string `json:"title"`
	Img       string `json:"img"`
	ViewCount int64  `json:"view_count"`
}

const (
	// 每批从 zset 取多少条去数据库核实
	hotScanBatch = 100
	// 一次请求最多核实多少个名次, 防止排行榜里全是失效条目时无限扫下去
	hotScanMax = 2000
)

func GetHotArticles(db *gorm.DB, rdb *redis.Client, limit int) ([]HotArticleVO, error) {
	list := make([]HotArticleVO, 0, limit)
	if limit <= 0 {
		return list, nil
	}

	// 同一个 id 在 zset 里可能有多个成员写法 ("1" / "01"), 去重避免重复展示
	seen := make(map[int]struct{})
	var cursor int64
	for cursor < hotScanMax && len(list) < limit {
		stop := cursor + hotScanBatch - 1
		if stop > hotScanMax-1 {
			stop = hotScanMax - 1
		}
		pairs, err := rdb.ZRevRangeWithScores(context.Background(), g.ARTICLE_VIEW_COUNT, cursor, stop).Result()
		if err != nil {
			return list, err
		}
		if len(pairs) == 0 {
			break
		}
		cursor += int64(len(pairs))

		ids := make([]int, 0, len(pairs))
		batchIds := make(map[int]struct{}, len(pairs))
		for _, p := range pairs {
			id, err := strconv.Atoi(fmt.Sprint(p.Member))
			if err != nil {
				continue
			}
			if _, dup := seen[id]; dup {
				continue
			}
			if _, dup := batchIds[id]; dup {
				continue
			}
			batchIds[id] = struct{}{}
			ids = append(ids, id)
		}
		if len(ids) > 0 {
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
			// 按 zset 的名次顺序追加, 跨批也保持阅读量倒序
			for _, p := range pairs {
				id, err := strconv.Atoi(fmt.Sprint(p.Member))
				if err != nil {
					continue
				}
				if _, dup := seen[id]; dup {
					continue
				}
				seen[id] = struct{}{}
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
					return list, nil
				}
			}
		}
		if len(pairs) < hotScanBatch {
			break
		}
	}
	return list, nil
}
