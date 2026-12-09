package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"log/slog"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

type Page struct{}

// 页面各字段的列宽, 超长时 MySQL 报「数据库错误」
const (
	pageNameMax  = 20
	pageLabelMax = 30
	pageCoverMax = 255
)

// @Summary 获取页面列表
// @Description 获取页面列表, 优先读 Redis 缓存
// @Tags Page
// @Produce json
// @Success 0 {object} Response[[]model.Page]
// @Router /page/list [get]
// @Router /front/page [get]
func (*Page) GetList(c *gin.Context) {
	db := GetDB(c)
	rdb := GetRDB(c)

	// get from cache
	gen := cacheGen(rdb, g.PAGE)
	cache, err := getPageCache(rdb, gen)
	if cache != nil && err == nil {
		slog.Debug("[handle-page-GetList] get page list from cache")
		ReturnSuccess(c, cache)
		return
	}

	// 缓存回源失败(Redis 故障)或内容损坏都按未命中处理: 数据库才是真源,
	// 不该因为缓存不可用让列表接口跟着 500。损坏的 key 继续留着会一直
	// 解析失败到 TTL, 顺手删掉; 上一代写入的旧值(next 个请求会覆盖)不删
	if err != nil && err != redis.Nil && err != errCacheStale {
		slog.Warn("读取页面缓存失败, 回源数据库", "err", err)
		_ = deletePageCache(rdb)
	}

	// get from db
	data, _, err := model.GetPageList(db)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// add to cache: 回填失败只影响下次能否命中, 本次数据已经有了
	if err := addPageCache(rdb, gen, data); err != nil {
		slog.Warn("缓存页面列表失败", "err", err)
	}

	ReturnSuccess(c, data)
}

// @Summary 新增或编辑页面
// @Description 新增或编辑页面, 同时清除 Redis 缓存
// @Tags Page
// @Accept json
// @Produce json
// @Param form body model.Page true "新增或编辑页面"
// @Success 0 {object} Response[model.Page]
// @Security ApiKeyAuth
// @Router /page [post]
func (*Page) SaveOrUpdate(c *gin.Context) {
	var req model.Page
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if err := requireTrimmed("页面名", &req.Name); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if err := requireTrimmed("显示名", &req.Label); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 页面名 / 标签 / 封面都有列宽, 超长时 MySQL 报「数据库错误」
	if msg := tooLong(map[string]fieldLimit{
		"页面名": {req.Name, pageNameMax},
		"显示名": {req.Label, pageLabelMax},
		"封面":  {req.Cover, pageCoverMax},
	}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}

	// 页面名、显示名都有唯一索引: 重复时以前只看到「数据库操作异常」
	var dup int64
	if err := GetDB(c).Model(&model.Page{}).
		Where("(name = ? OR label = ?) AND id <> ?", req.Name, req.Label, req.ID).
		Count(&dup).Error; err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if dup > 0 {
		ReturnError(c, g.ErrRequest, userErr("页面名或显示名已存在"))
		return
	}

	db := GetDB(c)
	rdb := GetRDB(c)

	page, err := model.SaveOrUpdatePage(db, req.ID, req.Name, req.Label, req.Cover)
	if err != nil {
		returnSaveError(c, err, "页面")
		return
	}

	// 页面已经写库, 缓存失效失败不能把请求判成失败: 管理员会以为没保存而重试,
	// 读端还可能继续拿到旧页面。记日志后按成功返回, 旧缓存最多 10 分钟 TTL 过期;
	// 和配置更新 (BlogInfo.UpdateConfig) 同一口径
	if err := removePageCache(rdb); err != nil {
		slog.Warn("页面已保存, 但清理页面缓存失败", "err", err)
	}

	ReturnSuccess(c, page)
}

// @Summary 删除页面（批量）
// @Description 根据 ID 数组删除页面, 同时清除 Redis 缓存
// @Tags Page
// @Accept json
// @Produce json
// @Param ids body []int true "页面 ID 数组"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /page [delete]
func (*Page) Delete(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(ids)) {
		return
	}

	result := GetDB(c).Delete(model.Page{}, "id in ?", ids)
	if result.Error != nil {
		ReturnError(c, g.ErrDbOp, result.Error)
		return
	}

	// 删除已经生效, 缓存清理失败同样按成功返回: 不能让管理员以为没删掉,
	// 也不能让读端因为一次失败一直看到已删除的页面
	if err := removePageCache(GetRDB(c)); err != nil {
		slog.Warn("页面已删除, 但清理页面缓存失败", "err", err)
	}

	ReturnSuccess(c, result.RowsAffected)
}
