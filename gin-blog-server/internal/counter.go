package ginblog

import (
	"context"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"log/slog"
	"strconv"

	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

/*
Redis 计数的落库与回填

点赞数 / 浏览数 / 站点访问量 / 访客地域只在 Redis 里累加, 数据库没有对应字段,
Redis 就是唯一数据源。清一次 Redis 或者换台机器部署, 这些数字就归零了。
这里定期把它们抄一份进 counter_snapshot 表, 启动时再把缺的补回 Redis。

按天的访问量(view_count:2006-01-02)不在备份范围内: 那是趋势图的原料, 只留 30 天,
丢一天不影响任何业务判断, 备份反而要额外处理"哪些天已经过期了"。

**三种键的类型不一样, 不能一把抓**(这点踩过: 一开始按 ZSet 统一处理, 端到端时
`ZSCORE article_like_count` 直接报 WRONGTYPE):
  - Hash:   文章点赞数、评论点赞数、访客地域
  - ZSet:   文章浏览数
  - String: 站点访问量
*/
var (
	counterHashes  = []string{g.ARTICLE_LIKE_COUNT, g.COMMENT_LIKE_COUNT, g.VISITOR_AREA}
	counterZSets   = []string{g.ARTICLE_VIEW_COUNT}
	counterStrings = []string{g.VIEW_COUNT}

	/*
		点赞关系与独立访客集合也要一起备份。

		只备份计数的话, Redis 丢过一次, 老用户在页面里看到「没点过赞」,
		再点一次 SAdd 又是新成员, 计数在恢复出来的 5 上再加到 6; 老访客同样
		会被当成新访客再算一次。下一次落库把虚高的值写成新快照, 错误就固化了。
		集合恢复之后, 同样的操作只会命中已有成员, 计数不再变。

		counterSetKeys 是固定名字的集合; counterSetPrefixes 是按用户 id 后缀动态命名的。
	*/
	counterSetKeys     = []string{g.KEY_UNIQUE_VISITOR_SET}
	counterSetPrefixes = []string{g.ARTICLE_USER_LIKE_SET, g.COMMENT_USER_LIKE_SET}
)

// FlushCounters 把 Redis 里的计数抄一份进数据库
func FlushCounters(ctx context.Context, rdb *redis.Client, db *gorm.DB) error {
	items := make([]model.CounterSnapshot, 0, 64)

	for _, key := range counterHashes {
		values, err := rdb.HGetAll(ctx, key).Result()
		if err != nil && err != redis.Nil {
			return err
		}
		for member, raw := range values {
			n, convErr := strconv.ParseInt(raw, 10, 64)
			if convErr != nil {
				// 单个成员坏掉不该让整次备份失败
				slog.Warn("计数不是数字, 跳过备份", "key", key, "member", member, "value", raw)
				continue
			}
			items = append(items, model.CounterSnapshot{Key: key, Member: member, Count: n})
		}
	}

	for _, key := range counterZSets {
		members, err := rdb.ZRangeWithScores(ctx, key, 0, -1).Result()
		if err != nil && err != redis.Nil {
			return err
		}
		for _, m := range members {
			member, ok := m.Member.(string)
			if !ok {
				continue
			}
			items = append(items, model.CounterSnapshot{Key: key, Member: member, Count: int64(m.Score)})
		}
	}

	for _, key := range counterStrings {
		n, err := rdb.Get(ctx, key).Int64()
		if err == redis.Nil {
			continue
		}
		if err != nil {
			return err
		}
		// 没有成员, Member 留空串
		items = append(items, model.CounterSnapshot{Key: key, Count: n})
	}

	if err := model.SaveCounterSnapshots(db, items); err != nil {
		return err
	}

	// 集合单独处理: 覆盖式替换而不是 upsert, 取消掉的点赞 / 已过期的访客
	// 不能永远留在备份里。替换在事务里完成, 读到的要么是旧集合要么是新集合
	setItems := make(map[string][]model.CounterSnapshot, len(counterSetKeys)+16)
	addSet := func(key string) error {
		members, err := rdb.SMembers(ctx, key).Result()
		if err != nil && err != redis.Nil {
			return err
		}
		rows := make([]model.CounterSnapshot, 0, len(members))
		for _, member := range members {
			rows = append(rows, model.CounterSnapshot{Key: key, Member: member, Count: 1})
		}
		setItems[key] = rows
		return nil
	}

	for _, key := range counterSetKeys {
		if err := addSet(key); err != nil {
			return err
		}
	}

	// 前缀命名的集合从 Redis 里扫出来; 同时记下还活着的 key,
	// 已经整个消失的 (最后一个成员被移除) 要把备份里的旧成员清掉
	live := make(map[string]struct{}, 16)
	for _, prefix := range counterSetPrefixes {
		var cursor uint64
		for {
			keys, next, err := rdb.Scan(ctx, cursor, prefix+"*", 500).Result()
			if err != nil {
				return err
			}
			for _, key := range keys {
				live[key] = struct{}{}
				if err := addSet(key); err != nil {
					return err
				}
			}
			cursor = next
			if cursor == 0 {
				break
			}
		}

		stored, err := model.GetCounterSnapshotKeysLike(db, prefix)
		if err != nil {
			return err
		}
		for _, key := range stored {
			if _, ok := live[key]; !ok {
				setItems[key] = nil
			}
		}
	}

	for key, rows := range setItems {
		if err := model.ReplaceCounterSnapshots(db, key, rows); err != nil {
			return err
		}
	}

	slog.Debug("Redis 计数已落库", "rows", len(items), "sets", len(setItems))
	return nil
}

/*
RestoreCounters 用数据库里的备份补回 Redis

**只补 Redis 里不存在的键**。Redis 还在的时候它的值一定比备份新(备份最多是上个周期的
快照), 覆盖回去等于把这段时间的点赞和浏览抹掉。所以判断的是"键在不在",
而不是逐个成员比大小 —— 键存在就说明这份数据是活的, 一个成员都不动。
*/
func RestoreCounters(ctx context.Context, rdb *redis.Client, db *gorm.DB) error {
	for _, key := range counterHashes {
		rows, err := missingKeyRows(ctx, rdb, db, key)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			continue
		}

		values := make(map[string]any, len(rows))
		for _, row := range rows {
			values[row.Member] = row.Count
		}
		if err := rdb.HSet(ctx, key, values).Err(); err != nil {
			return err
		}
		slog.Info("从备份恢复计数", "key", key, "members", len(values))
	}

	for _, key := range counterZSets {
		rows, err := missingKeyRows(ctx, rdb, db, key)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			continue
		}

		members := make([]redis.Z, 0, len(rows))
		for _, row := range rows {
			members = append(members, redis.Z{Member: row.Member, Score: float64(row.Count)})
		}
		if err := rdb.ZAdd(ctx, key, members...).Err(); err != nil {
			return err
		}
		slog.Info("从备份恢复计数", "key", key, "members", len(members))
	}

	for _, key := range counterStrings {
		rows, err := missingKeyRows(ctx, rdb, db, key)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			continue
		}
		if err := rdb.Set(ctx, key, rows[0].Count, 0).Err(); err != nil {
			return err
		}
		slog.Info("从备份恢复计数", "key", key, "count", rows[0].Count)
	}

	restoreSet := func(key string) error {
		rows, err := missingKeyRows(ctx, rdb, db, key)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		members := make([]any, 0, len(rows))
		for _, row := range rows {
			members = append(members, row.Member)
		}
		// 分批 SAdd: 独立访客集合可能很大, 一次塞进去会把命令包撑得太长
		for start := 0; start < len(members); start += 500 {
			end := min(start+500, len(members))
			if err := rdb.SAdd(ctx, key, members[start:end]...).Err(); err != nil {
				return err
			}
		}
		slog.Info("从备份恢复集合", "key", key, "members", len(members))
		return nil
	}

	for _, key := range counterSetKeys {
		if err := restoreSet(key); err != nil {
			return err
		}
	}
	for _, prefix := range counterSetPrefixes {
		keys, err := model.GetCounterSnapshotKeysLike(db, prefix)
		if err != nil {
			return err
		}
		for _, key := range keys {
			if err := restoreSet(key); err != nil {
				return err
			}
		}
	}

	return nil
}

// 键已经在 Redis 里就返回空: 活数据优先, 一律不覆盖
func missingKeyRows(ctx context.Context, rdb *redis.Client, db *gorm.DB, key string) ([]model.CounterSnapshot, error) {
	exists, err := rdb.Exists(ctx, key).Result()
	if err != nil {
		return nil, err
	}
	if exists > 0 {
		return nil, nil
	}
	return model.GetCounterSnapshots(db, key)
}
