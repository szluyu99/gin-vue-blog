package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"log/slog"

	"github.com/gin-gonic/gin"
)

type CommentQuery struct {
	PageQuery
	Nickname string `form:"nickname"`
	IsReview *bool  `form:"is_review"`
	Type     int    `form:"type"`
	// 按所属文章标题找评论, 只匹配文章评论
	ArticleTitle string `form:"article_title"`
	// 评论时间范围, 格式 2006-01-02, 起止都含当天
	DateFrom string `form:"date_from"`
	DateTo   string `form:"date_to"`
}

type Comment struct{}

// @Summary 删除评论（批量）
// @Description 根据 ID 数组删除评论
// @Tags Comment
// @Accept json
// @Produce json
// @Param ids body []int true "评论 ID 数组"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /comment [delete]
func (*Comment) Delete(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(ids)) {
		return
	}

	rows, deletedIds, err := model.DeleteComments(GetDB(c), ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 与文章删除保持一致: 清掉点赞计数, 否则新评论复用 id 会继承旧数据
	cleanCommentCounters(GetRDB(c), deletedIds)
	// 备份表里的行也要删, 否则 Redis 清空后已删除评论的点赞数会被恢复回来
	deleteCounterSnapshots(GetDB(c), g.COMMENT_LIKE_COUNT, deletedIds)
	deleteCounterSnapshotSetMembers(GetDB(c), g.COMMENT_USER_LIKE_SET, deletedIds)

	ReturnSuccess(c, rows)
}

// @Summary 修改评论审核（批量）
// @Description 根据 ID 数组修改审核状态
// @Tags Comment
// @Accept json
// @Produce json
// @Param form body UpdateReviewReq true "修改审核状态"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /comment/review [put]
func (*Comment) UpdateReview(c *gin.Context) {
	var req UpdateReviewReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(req.Ids)) {
		return
	}
	db := GetDB(c)
	rows, approved, err := model.ReviewComments(db, req.Ids, req.IsReview)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 过审这一刻才补发通知: 评论待审核期间是不可见的, 当时没发
	// 通知写失败不影响审核结果, 只记日志; 邮件同样是可选补充
	for i := range approved {
		// 只过审回复时父评论可能还在待审, 或文章在待审期间被改成私密: 这时评论
		// 前台依然不可见, 不能把「有人回复了你」推出去 —— 点进去定位不到,
		// 邮件也撤不回。和前台读评论用同一套可见性判断
		if _, err := model.GetVisibleComment(db, approved[i].ID); err != nil {
			continue
		}
		notification, err := model.NotifyOnComment(db, &approved[i])
		if err != nil {
			slog.Warn("审核通过后写站内通知失败", "err", err, "comment_id", approved[i].ID)
			continue
		}
		notifyCommentEmail(c, notification)
	}

	ReturnSuccess(c, rows)
}

// @Summary 条件查询评论列表
// @Description 支持按昵称/所属文章标题/审核状态/类型过滤
// @Tags Comment
// @Produce json
// @Param nickname query string false "昵称"
// @Param article_title query string false "所属文章标题关键字, 只匹配文章评论"
// @Param date_from query string false "评论起始日期, 格式 2006-01-02, 含当天"
// @Param date_to query string false "评论截止日期, 格式 2006-01-02, 含当天"
// @Param is_review query bool false "审核状态"
// @Param type query int false "评论类型(1-文章 2-友链 3-说说)"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.Comment]]
// @Security ApiKeyAuth
// @Router /comment/list [get]
func (*Comment) GetList(c *gin.Context) {
	var query CommentQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Nickname) || !checkFilterKeyword(c, query.ArticleTitle) {
		return
	}
	dateFrom, dateTo, err := parseDateRange(query.DateFrom, query.DateTo)
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	list, total, err := model.GetCommentList(GetDB(c), query.Page, query.Size, query.Type, query.IsReview, query.Nickname, query.ArticleTitle, dateFrom, dateTo)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, PageResult[model.Comment]{
		Total: total,
		List:  list,
		Size:  query.Size,
		Page:  query.Page,
	})

}
