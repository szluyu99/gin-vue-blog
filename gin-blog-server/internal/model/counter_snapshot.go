package model

import (
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

/*
Redis 计数的落库备份

点赞数 / 浏览数 / 站点访问量 / 访客地域这些计数只在 Redis 里累加, 业务表里没有
对应字段 —— Redis 就是它们的唯一数据源。清一次 Redis、换台机器部署、Redis 被淘汰,
所有文章的点赞和阅读量就归零了, 而这两个数字还是前台列表展示和推荐排序的依据。

这张表只做备份, 不参与任何查询路径: 读写照旧走 Redis, 这里定期存一份、启动时回填。
故意不给 article 表加 like_count / view_count 列 —— 那样会出现两个数据源,
每个查询都得决定信哪一个; 而备份表只有 flush / restore 两个入口碰它。

一行 = 一个计数。Key 是 Redis 键名, Member 对 ZSet/Hash 是成员名, 对普通计数是空串。
*/
type CounterSnapshot struct {
	Key    string `gorm:"type:varchar(50);not null;uniqueIndex:idx_counter_key_member;comment:Redis 键名" json:"key"`
	Member string `gorm:"type:varchar(50);not null;uniqueIndex:idx_counter_key_member;comment:ZSet/Hash 的成员, 普通计数为空" json:"member"`
	Count  int64  `gorm:"not null;comment:计数值" json:"count"`
}

// SaveCounterSnapshots 覆盖式写入: 同一个 (key, member) 只保留最新值
func SaveCounterSnapshots(db *gorm.DB, items []CounterSnapshot) error {
	if len(items) == 0 {
		return nil
	}

	/*
		按 (key, member) upsert, 而不是先清表再插:
		清表 + 插入之间进程被杀就等于把备份弄丢了, 那正是这张表要防的事。
		分批是因为 SQLite 有 999 个绑定变量的上限, 一行三个字段。
	*/
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}, {Name: "member"}},
		DoUpdates: clause.AssignmentColumns([]string{"count"}),
	}).CreateInBatches(items, 200).Error
}

/*
ReplaceCounterSnapshots 覆盖一个 Set 键的全部成员

Set 快照按「删该 key 的旧行 + 插当前成员」整体替换, 两步在同一个事务里:
先删后插之间进程被杀也只会回到替换前的完整状态, 不会留下半份集合。
点赞关系会被取消, 只靠 upsert 加行的话, 已取消的成员会永远留在备份里,
Redis 丢过一次就又被补回去。
*/
func ReplaceCounterSnapshots(db *gorm.DB, key string, items []CounterSnapshot) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("`key` = ?", key).Delete(&CounterSnapshot{}).Error; err != nil {
			return err
		}
		if len(items) == 0 {
			return nil
		}
		return tx.CreateInBatches(items, 200).Error
	})
}

// GetCounterSnapshotKeysLike 取出某个前缀下的所有快照 key (Set 的 key 带用户 id, 是动态的)
func GetCounterSnapshotKeysLike(db *gorm.DB, prefix string) ([]string, error) {
	var keys []string
	err := db.Model(&CounterSnapshot{}).
		Distinct("`key`").
		Where("`key` LIKE ?", prefix+"%").
		Pluck("`key`", &keys).Error
	return keys, err
}

// DeleteCounterSnapshotSetMembers 从所有匹配前缀的 Set 快照里删掉指定成员
//
// 文章 / 评论删除后, 每个用户的点赞集合里都会移除这个 id。备份里的对应成员
// 不清掉, Redis 丢过一次就会把「赞了已删除文章」补回来; 稿件 id 被复用后
// 还会让新内容直接带上别人的点赞状态
func DeleteCounterSnapshotSetMembers(db *gorm.DB, keyPrefix string, members []string) error {
	// 分批: SQLite 有 999 个绑定变量的上限
	for start := 0; start < len(members); start += 500 {
		end := min(start+500, len(members))
		if err := db.
			Where("`key` LIKE ? AND member IN ?", keyPrefix+"%", members[start:end]).
			Delete(&CounterSnapshot{}).Error; err != nil {
			return err
		}
	}
	return nil
}

// GetCounterSnapshots 取出某个 key 下的所有计数
func GetCounterSnapshots(db *gorm.DB, key string) ([]CounterSnapshot, error) {
	var list []CounterSnapshot
	err := db.Where("`key` = ?", key).Find(&list).Error
	return list, err
}

/*
DeleteCounterSnapshots 删除被删内容在备份表里的行

文章 / 评论删除时 Redis 里的计数已经清了, 但备份表里还留着 (key, member) 行。
Redis 被清空或换机部署后 RestoreCounters 会把它们补回去, 已删除 id 的浏览量 /
点赞数就"复活"了, 之后 id 被复用 (SQLite 会复用) 还会直接继承这些数字。
*/
func DeleteCounterSnapshots(db *gorm.DB, key string, members []string) error {
	// 分批: SQLite 有 999 个绑定变量的上限, 批量删除文章时 ids 可能很长
	for start := 0; start < len(members); start += 500 {
		end := min(start+500, len(members))
		if err := db.
			Where("`key` = ? AND member IN ?", key, members[start:end]).
			Delete(&CounterSnapshot{}).Error; err != nil {
			return err
		}
	}
	return nil
}
