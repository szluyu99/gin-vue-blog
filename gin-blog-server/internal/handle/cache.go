package handle

import (
	"context"
	"encoding/json"
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"gin-blog/internal/utils"
	"log/slog"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
)

// redis context
var rctx = context.Background()

/*
读穿缓存的过期时间

只给「数据库是真源、Redis 只是副本」的键用 —— 目前是 page 和 config。
写操作会主动删缓存, TTL 是给绕过接口的改动兜底: 直接 UPDATE 数据库、跑
generate-data 灌种子、或者换一个后端进程写库, 这些路径都不会触发主动失效,
以前只能手动 redis-cli del 再重启。

注意不要给点赞数/浏览数/访客地域那几个键加 TTL: 它们只在 Redis 里累加,
数据库没有对应字段, Redis 就是唯一数据源, 过期等于丢数据。
*/
const cacheTTL = 10 * time.Minute

/*
按 id 批量取计数

列表接口以前用 HGetAll / ZRange(0, -1) 把整个计数集合拉回来, 只为给当页十几条
数据填数, 开销随文章/评论总量线性增长。这里只取当页需要的字段。
计数属于展示信息, 取不到就当 0, 不让 Redis 抖动影响列表本身。
*/
func hashCounts(rdb *redis.Client, key string, ids []int) map[int]int {
	counts := make(map[int]int, len(ids))
	if len(ids) == 0 {
		return counts
	}

	fields := make([]string, 0, len(ids))
	for _, id := range ids {
		fields = append(fields, strconv.Itoa(id))
	}

	vals, err := rdb.HMGet(rctx, key, fields...).Result()
	if err != nil {
		slog.Warn("批量读取计数失败", "key", key, "err", err)
		return counts
	}
	for i, val := range vals {
		s, ok := val.(string)
		if !ok { // 字段不存在时是 nil
			continue
		}
		if n, err := strconv.Atoi(s); err == nil {
			counts[ids[i]] = n
		}
	}
	return counts
}

// hashCounts 的 ZSet 版本
func zsetCounts(rdb *redis.Client, key string, ids []int) map[int]int {
	counts := make(map[int]int, len(ids))
	if len(ids) == 0 {
		return counts
	}

	members := make([]string, 0, len(ids))
	for _, id := range ids {
		members = append(members, strconv.Itoa(id))
	}

	scores, err := rdb.ZMScore(rctx, key, members...).Result()
	if err != nil {
		slog.Warn("批量读取计数失败", "key", key, "err", err)
		return counts
	}
	for i, score := range scores {
		counts[ids[i]] = int(score) // 成员不存在时 score 为 0
	}
	return counts
}

// Page

/*
读穿缓存的「代数」: 写操作 INCR 这个键, 读请求把读到的代数一并存进缓存

只靠 DEL 的话有一个经典竞态: 读请求发现缓存为空、查完库，写请求此时更新
数据库并删掉缓存，然后读请求把刚才查到的旧数据写回去 —— 缓存又变成旧值，
只能等 TTL 才恢复。带上代数后，慢读请求写入的是上一代，读取时代数对不上
仍按未命中处理，新数据会被下一个请求回填。
*/
const cacheGenSuffix = ":gen"

// cacheGen 读取当前代数; 键不存在或 Redis 异常时返回 0
func cacheGen(rdb *redis.Client, key string) int64 {
	gen, err := rdb.Get(rctx, key+cacheGenSuffix).Int64()
	if err != nil {
		if err != redis.Nil {
			slog.Warn("读取缓存代数失败", "key", key, "err", err)
		}
		return 0
	}
	return gen
}

// errCacheStale 表示缓存内容是上一代写入的, 按未命中处理即可
var errCacheStale = errors.New("cache stale")

// pageCachePayload 是页面列表缓存的存储格式
type pageCachePayload struct {
	Gen   int64        `json:"gen"`
	Pages []model.Page `json:"pages"`
}

// 将页面列表缓存到 Redis 中, 带 TTL
func addPageCache(rdb *redis.Client, gen int64, pages []model.Page) error {
	data, err := json.Marshal(pageCachePayload{Gen: gen, Pages: pages})
	if err != nil {
		return err
	}
	return rdb.Set(rctx, g.PAGE, string(data), cacheTTL).Err()
}

// deletePageCache 只删 key, 不动代数: 用于缓存内容损坏的清理
func deletePageCache(rdb *redis.Client) error {
	return rdb.Del(rctx, g.PAGE).Err()
}

// 写操作后失效页面缓存: 代数 +1 让在途读请求的回填作废, 同时删掉旧值
func removePageCache(rdb *redis.Client) error {
	_, err := rdb.TxPipelined(rctx, func(pipe redis.Pipeliner) error {
		pipe.Incr(rctx, g.PAGE+cacheGenSuffix)
		pipe.Del(rctx, g.PAGE)
		return nil
	})
	return err
}

// 从 Redis 中获取页面列表缓存
// rdb.Get 如果不存在 key, 会返回 redis.Nil 错误
func getPageCache(rdb *redis.Client, gen int64) (cache []model.Page, err error) {
	s, err := rdb.Get(rctx, g.PAGE).Result()
	if err != nil {
		return nil, err
	}

	var payload pageCachePayload
	if err := json.Unmarshal([]byte(s), &payload); err != nil {
		return nil, err
	}
	if payload.Gen != gen {
		return nil, errCacheStale
	}

	return payload.Pages, nil
}

// Config

// configGenField 保存配置缓存的代数, 和配置项一起存在 hash 里
const configGenField = "__gen"

// 将博客配置缓存到 Redis 中, 带 TTL
//
// config 是 Hash, HMSet 不像 Set 那样能顺手带过期时间, 要单独 Expire 一次。
// 两条命令放进 pipeline: 分开发的话中间失败会留下一个永不过期的 key,
// 又退回到「只能手动 del」的状态
func addConfigCache(rdb *redis.Client, gen int64, config map[string]string) error {
	// HMSET 不接受空的 field-value 列表, 配置表为空时直接跳过
	if len(config) == 0 {
		return nil
	}

	payload := make(map[string]string, len(config)+1)
	for k, v := range config {
		payload[k] = v
	}
	payload[configGenField] = strconv.FormatInt(gen, 10)

	_, err := rdb.TxPipelined(rctx, func(pipe redis.Pipeliner) error {
		pipe.HMSet(rctx, g.CONFIG, payload)
		pipe.Expire(rctx, g.CONFIG, cacheTTL)
		return nil
	})
	return err
}

// 写操作后失效配置缓存: 代数 +1, 同时删掉旧 hash
func removeConfigCache(rdb *redis.Client) error {
	_, err := rdb.TxPipelined(rctx, func(pipe redis.Pipeliner) error {
		pipe.Incr(rctx, g.CONFIG+cacheGenSuffix)
		pipe.Del(rctx, g.CONFIG)
		return nil
	})
	return err
}

// 从 Redis 中获取博客配置缓存
// rdb.HGetAll 如果不存在 key, 不会返回 redis.Nil 错误, 而是返回空 map
// 内容不是当前代数时返回 errCacheStale, 调用方按未命中处理
func getConfigCache(rdb *redis.Client, gen int64) (cache map[string]string, err error) {
	cache, err = rdb.HGetAll(rctx, g.CONFIG).Result()
	if err != nil {
		return nil, err
	}
	if len(cache) == 0 {
		return cache, nil
	}

	cachedGen, convErr := strconv.ParseInt(cache[configGenField], 10, 64)
	if convErr != nil || cachedGen != gen {
		return nil, errCacheStale
	}
	delete(cache, configGenField)
	return cache, nil
}

// Home

// 首页统计的缓存时间: 文章 / 留言刚发出来晚 1 分钟反映到首页数字上可以接受,
// 换掉的是一次请求 5 个 COUNT(*) 的数据库开销
const frontStatsTTL = time.Minute

func addFrontStatsCache(rdb *redis.Client, data model.FrontHomeVO) error {
	// 配置单独缓存, 不跟计数一起过期: 后台改完配置只要清了 config 缓存就立即生效
	data.Config = nil
	raw, err := json.Marshal(data)
	if err != nil {
		return err
	}
	return rdb.Set(rctx, g.FRONT_STATS, raw, frontStatsTTL).Err()
}

func getFrontStatsCache(rdb *redis.Client) (data model.FrontHomeVO, err error) {
	raw, err := rdb.Get(rctx, g.FRONT_STATS).Bytes()
	if err != nil {
		return data, err
	}
	err = json.Unmarshal(raw, &data)
	return data, err
}

// email
/*
待验证的注册信息。

以前链接里的 info 是 base64("邮箱|明文密码|随机串"), Redis 的 key 也是它:
明文密码躺在用户的邮箱里、反向代理的访问日志 (GET 参数) 和浏览器历史里,
base64 一解就是。密码里带 "|" 时还会被拆错, 永远注册不上。
现在链接只带随机 token, Redis 里存邮箱和 bcrypt 哈希。
*/
type pendingRegistration struct {
	Username string `json:"u"`
	Hash     string `json:"h"`
}

func savePendingRegistration(rdb *redis.Client, username, hash string, expire time.Duration) (string, error) {
	token := utils.GetCode()
	val, err := json.Marshal(pendingRegistration{Username: username, Hash: hash})
	if err != nil {
		return "", err
	}
	if err := rdb.Set(rctx, g.REGISTER_VERIFY+token, val, expire).Err(); err != nil {
		return "", err
	}
	return token, nil
}

// token 不存在 / 已过期时返回 nil, nil
func loadPendingRegistration(rdb *redis.Client, token string) (*pendingRegistration, error) {
	val, err := rdb.Get(rctx, g.REGISTER_VERIFY+token).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var p pendingRegistration
	if err := json.Unmarshal(val, &p); err != nil || p.Username == "" || p.Hash == "" {
		return nil, nil
	}
	return &p, nil
}

func deletePendingRegistration(rdb *redis.Client, token string) error {
	return rdb.Del(rctx, g.REGISTER_VERIFY+token).Err()
}
