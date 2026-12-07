package model

import (
	"time"

	"gorm.io/gorm"
)

// 每批删除的行数: 一条 DELETE 删几十万行会长时间锁表, 分批删
const logPruneBatch = 1000

/*
删除 cutoff 之前的操作日志、登录日志和前端错误日志, 返回删除的总行数

这几张表每次写操作 / 每次登录 / 每次前端报错都加一行, 原来没有任何清理,
长期运行会一直涨。错误上报接口匿名可访问, 不吃保留策略的话一个刷接口的人
就能把表撑大。按 id 分批: 先取出一批过期行的 id 再按 id 删, MySQL 和 SQLite
都能用, 不依赖 DELETE ... LIMIT (SQLite 默认编译不支持)。
*/
func PruneLogsBefore(db *gorm.DB, cutoff time.Time) (int64, error) {
	var total int64
	for _, m := range []any{&OperationLog{}, &LoginLog{}, &ErrorLog{}} {
		for {
			var ids []int
			if err := db.Model(m).Where("created_at < ?", cutoff).
				Order("id").Limit(logPruneBatch).Pluck("id", &ids).Error; err != nil {
				return total, err
			}
			if len(ids) == 0 {
				break
			}
			result := db.Where("id IN ?", ids).Delete(m)
			if result.Error != nil {
				return total, result.Error
			}
			total += result.RowsAffected
			if len(ids) < logPruneBatch {
				break
			}
		}
	}
	return total, nil
}
