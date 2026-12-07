package handle

import (
	"strconv"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/gin-gonic/gin"
)

// @Summary 热门文章
// @Description 按阅读量倒序返回公开文章; 阅读量只在 Redis 里, 新部署还没有数据时返回空列表
// @Tags Front
// @Produce json
// @Param limit query int false "数量, 默认 5, 最多 20"
// @Success 0 {object} Response[[]model.HotArticleVO]
// @Router /front/article/hot [get]
func (*Front) GetHotArticleList(c *gin.Context) {
	limit := 5
	if v, err := strconv.Atoi(c.Query("limit")); err == nil && v > 0 {
		limit = v
	}
	if limit > 20 {
		limit = 20
	}

	list, err := model.GetHotArticles(GetDB(c), GetRDB(c), limit)
	if err != nil {
		ReturnError(c, g.ErrRedisOp, err)
		return
	}
	ReturnSuccess(c, list)
}
