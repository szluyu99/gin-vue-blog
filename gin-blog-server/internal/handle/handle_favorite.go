package handle

import (
	"strconv"

	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/gin-gonic/gin"
)

/*
文章收藏 (稍后读)

- POST   /api/front/article/:id/favorite   收藏
- DELETE /api/front/article/:id/favorite   取消收藏
- GET    /api/front/favorite/list          我收藏的文章

增删都是幂等的: 重复收藏 / 重复取消都返回成功, 前端不用先查状态再决定调用哪个。
只能操作公开存在的文章, 防止拿任意 id 往表里灌数据。
*/

func favoriteTarget(c *gin.Context) (userId, articleId int, ok bool) {
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return 0, 0, false
	}

	articleId, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return 0, 0, false
	}

	// 文章必须存在且公开
	if exists, err := model.IsArticlePublic(GetDB(c), articleId); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return 0, 0, false
	} else if !exists {
		ReturnError(c, g.ErrRequest, userErr("文章不存在"))
		return 0, 0, false
	}

	return auth.ID, articleId, true
}

// @Summary 收藏文章
// @Description 重复收藏不报错
// @Tags Front
// @Produce json
// @Param id path int true "文章 id"
// @Success 0 {object} Response[any]
// @Router /front/article/{id}/favorite [post]
func (*Front) FavoriteArticle(c *gin.Context) {
	userId, articleId, ok := favoriteTarget(c)
	if !ok {
		return
	}
	if err := model.AddArticleFavorite(GetDB(c), userId, articleId); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}

// @Summary 取消收藏
// @Description 没收藏过也返回成功
// @Tags Front
// @Produce json
// @Param id path int true "文章 id"
// @Success 0 {object} Response[any]
// @Router /front/article/{id}/favorite [delete]
func (*Front) UnfavoriteArticle(c *gin.Context) {
	userId, articleId, ok := favoriteTarget(c)
	if !ok {
		return
	}
	if err := model.RemoveArticleFavorite(GetDB(c), userId, articleId); err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	ReturnSuccess(c, nil)
}

// @Summary 我收藏的文章
// @Description 按收藏时间倒序, 只包含公开的文章
// @Tags Front
// @Produce json
// @Param keyword query string false "按文章标题或摘要搜索"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.FavoriteArticleVO]]
// @Router /front/favorite/list [get]
func (*Front) GetFavoriteList(c *gin.Context) {
	auth, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	var query struct {
		PageQuery
		Keyword string `form:"keyword"`
	}
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Keyword) {
		return
	}

	list, total, err := model.GetFavoriteArticleList(GetDB(c), auth.ID, query.Keyword, query.Page, query.Size)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PageResult[model.FavoriteArticleVO]{
		Page:  query.Page,
		Size:  query.Size,
		Total: total,
		List:  list,
	})
}
