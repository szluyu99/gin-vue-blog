package model

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	TYPE_ARTICLE = iota + 1 // 文章
	TYPE_LINK               // 友链
	TYPE_TALK               // 说说
)

/*
如果评论类型是文章，那么 topic_id 就是文章的 id
如果评论类型是友链，不需要 topic_id
*/

type Comment struct {
	Model
	UserId      int    `gorm:"index:idx_comment_user" json:"user_id"`              // 评论者
	ReplyUserId int    `json:"reply_user_id"`                                      // 被回复者
	TopicId     int    `gorm:"index:idx_comment_topic,priority:2" json:"topic_id"` // 评论的文章
	ParentId    int    `gorm:"index:idx_comment_parent" json:"parent_id"`          // 父评论 被回复的评论
	Content     string `gorm:"type:varchar(500);not null" json:"content"`
	Type        int    `gorm:"type:tinyint(1);not null;index:idx_comment_topic,priority:1;comment:评论类型(1.文章 2.友链 3.说说)" json:"type"` // 评论类型 1.文章 2.友链 3.说说
	IsReview    bool   `json:"is_review"`

	// 是否博主(主题作者), 只在前台列表里计算, 不落库
	IsBlogger bool `gorm:"-" json:"is_blogger"`

	// Belongs To
	User      *UserAuth `gorm:"foreignKey:UserId" json:"user"`
	ReplyUser *UserAuth `gorm:"foreignKey:ReplyUserId" json:"reply_user"`
	Article   *Article  `gorm:"foreignKey:TopicId" json:"article"`
}

// 前台评论项: 必须用 NewCommentVO 构造, 才会填上脱敏后的 user / reply_user
type CommentVO struct {
	Comment
	LikeCount  int         `json:"like_count" gorm:"-"`
	ReplyCount int         `json:"reply_count" gorm:"-"`
	ReplyList  []CommentVO `json:"reply_list" gorm:"-"`

	// 同名 json 字段盖掉内嵌 Comment 里完整的 UserAuth, 见 PublicUser
	PublicUserView      *PublicUser `json:"user" gorm:"-"`
	PublicReplyUserView *PublicUser `json:"reply_user" gorm:"-"`
}

func NewCommentVO(c Comment) CommentVO {
	return CommentVO{
		Comment:             c,
		PublicUserView:      NewPublicUser(c.User),
		PublicReplyUserView: NewPublicUser(c.ReplyUser),
	}
}

// 评论是否存在: 点赞前校验, 避免拿任意 id 往 Redis 和备份表里写垃圾数据
func IsCommentExists(db *gorm.DB, id int) (bool, error) {
	var count int64
	err := db.Model(&Comment{}).Where("id = ?", id).Count(&count).Error
	return count > 0, err
}

// 主题作者: 文章页的博主就是文章作者, 说说页是发布者; 友链页没有主题作者
func GetTopicAuthorId(db *gorm.DB, typ, topicId int) int {
	var author int
	switch typ {
	case TYPE_ARTICLE:
		db.Model(&Article{}).Where("id = ?", topicId).Pluck("user_id", &author)
	case TYPE_TALK:
		db.Model(&Talk{}).Where("id = ?", topicId).Pluck("user_id", &author)
	}
	return author
}

// 评论的对象不存在、不公开, 或回复的人不在这条楼里
var ErrCommentTarget = errors.New("评论对象不存在或不可评论")

/*
主题是否开放评论 (发评论、看评论都要过这一关)

文章要未删除且公开, 说说要公开; 友链页没有主题, topic_id 固定为 0。
原来完全不校验: 能给草稿 / 私密 / 已删除的文章和不存在的 id 发评论,
猜到私密文章的 id 还能读到它下面的评论。
*/
func IsTopicOpen(db *gorm.DB, typ, topicId int) (bool, error) {
	switch typ {
	case TYPE_ARTICLE:
		if topicId <= 0 {
			return false, nil
		}
		return IsArticlePublic(db, topicId)
	case TYPE_TALK:
		if topicId <= 0 {
			return false, nil
		}
		var count int64
		err := db.Model(&Talk{}).Where("id = ? AND status = ?", topicId, STATUS_PUBLIC).Count(&count).Error
		return count > 0, err
	case TYPE_LINK:
		return topicId == 0, nil
	}
	return false, nil
}

/*
校验回复的目标, 不合法时返回 ErrCommentTarget

  - 父评论必须存在且是顶级评论 (前台楼中楼都挂在顶级评论下, 只有两层)
  - 父评论所在的主题必须开放评论
  - 被回复的人必须是父评论作者, 或在这条楼里回复过的人:
    原来 reply_user_id 随便填, 能给任意用户发一条「有人回复了你」的站内通知 / 邮件
*/
func CheckReplyTarget(db *gorm.DB, parentId, replyUserId int) error {
	var parent Comment
	if err := db.Select("id", "user_id", "parent_id", "topic_id", "type", "is_review").First(&parent, parentId).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrCommentTarget
		}
		return err
	}
	if parent.ParentId != 0 {
		return ErrCommentTarget
	}
	// 待审核的评论前台不可见, 和读回复 / 定位 / 点赞一样当作不存在:
	// 允许回复会存下一条永远打不开的楼, 过审时还会给父评论作者发一条点不开的通知
	if !parent.IsReview {
		return ErrCommentTarget
	}
	open, err := IsTopicOpen(db, parent.Type, parent.TopicId)
	if err != nil {
		return err
	}
	if !open {
		return ErrCommentTarget
	}
	if replyUserId == parent.UserId {
		return nil
	}
	var count int64
	if err := db.Model(&Comment{}).
		Where("parent_id = ? AND user_id = ?", parentId, replyUserId).
		Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return ErrCommentTarget
	}
	return nil
}

// 这条评论所在的主题是否开放评论: 读回复分页前校验, 私密文章下的回复同样不能被读到
func IsCommentTopicOpen(db *gorm.DB, commentId int) (bool, error) {
	var parent Comment
	if err := db.Select("id", "topic_id", "type").First(&parent, commentId).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil
		}
		return false, err
	}
	return IsTopicOpen(db, parent.Type, parent.TopicId)
}

/*
GetVisibleComment 取一条前台可以展示的评论

存在 + 已过审 + 所属主题开放; 回复还要求父评论已过审。评论列表是按父评论分页的,
审核过滤只在父评论那一层做, 但回复接口 / 通知定位接口 / 点赞接口都是拿单条评论 id
直接进来的 —— 不在这里统一兜住, 未过审的楼可以绕过父评论被读到、被点赞。
*/
func GetVisibleComment(db *gorm.DB, id int) (*Comment, error) {
	if id <= 0 {
		return nil, gorm.ErrRecordNotFound
	}

	var comment Comment
	if err := db.
		Select("id", "parent_id", "type", "topic_id", "is_review").
		First(&comment, id).Error; err != nil {
		return nil, err
	}
	if !comment.IsReview {
		return nil, gorm.ErrRecordNotFound
	}
	if open, err := IsTopicOpen(db, comment.Type, comment.TopicId); err != nil {
		return nil, err
	} else if !open {
		return nil, gorm.ErrRecordNotFound
	}

	// 回复: 父评论未过审 / 不存在时整条楼都不可见
	if comment.ParentId != 0 {
		var parent struct {
			IsReview bool
		}
		err := db.Model(&Comment{}).
			Select("is_review").
			Where("id = ?", comment.ParentId).
			Take(&parent).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, gorm.ErrRecordNotFound
		}
		if err != nil {
			return nil, err
		}
		if !parent.IsReview {
			return nil, gorm.ErrRecordNotFound
		}
	}
	return &comment, nil
}

// 新增评论
func AddComment(db *gorm.DB, userId, typ, topicId int, content string, isReview bool) (*Comment, error) {
	comment := Comment{
		UserId:   userId,
		TopicId:  topicId,
		Content:  content,
		Type:     typ,
		IsReview: isReview,
	}
	result := db.Create(&comment)
	return &comment, result.Error
}

// 行锁只在 MySQL 上加: SQLite 不支持 FOR UPDATE, 测试环境靠事务串行
func withRowLock(db *gorm.DB) *gorm.DB {
	if db.Dialector.Name() == "mysql" {
		return db.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	return db
}

// 回复评论
//
// 读父评论和写回复放在同一个事务里并锁住父评论: 后台删除这条评论的事务也在
// 删之前锁父评论, 两个事务按父评论串行。否则删除方查完「有没有回复」之后、
// 删除提交之前, 这里还能插入一条回复, 父评论没了而回复留下 —— 前台按父评论
// 读不到它, 后台列表和「我的评论」里却还在。
func ReplyComment(db *gorm.DB, userId, replyUserId, parentId int, content string, isReview bool) (*Comment, error) {
	var comment Comment
	err := db.Transaction(func(tx *gorm.DB) error {
		var parent Comment
		if err := withRowLock(tx.Where("id = ?", parentId)).First(&parent).Error; err != nil {
			return err
		}

		comment = Comment{
			UserId:      userId,
			Content:     content,
			ReplyUserId: replyUserId,
			ParentId:    parentId,
			IsReview:    isReview,
			TopicId:     parent.TopicId, // 主题和父评论一样
			Type:        parent.Type,    // 类型和父评论一样
		}
		return tx.Create(&comment).Error
	})
	if err != nil {
		return nil, err
	}
	return &comment, nil
}

/*
批量修改审核状态

返回本次「由待审核变为已审核」的评论, 交给调用方补发站内通知 ——
发评论时如果配置要求审核, 那条评论是不可见的, 当时不发通知(否则等于把没过审的
内容推给对方), 所以过审这一刻才是通知该发出去的时机。

只挑真正发生 false -> true 的: 对已经是已审核的评论再点一次"通过"不该重复通知。
通知本身不在这里发, model 层不该关心日志和降级策略。
*/
func ReviewComments(db *gorm.DB, ids []int, isReview bool) (rows int64, approved []Comment, err error) {
	approved = make([]Comment, 0)
	if len(ids) == 0 {
		return 0, approved, nil
	}

	// 整个审核过程放进事务: 先查出待审核、再逐条按旧状态做条件更新。
	// 以前两处分开、更新不带旧状态, 两个并发「通过」会各自查出同一条评论、
	// 各发一次通知; 条件更新保证同一条只有一次能真正从 false 翻成 true
	err = db.Transaction(func(tx *gorm.DB) error {
		if !isReview {
			// 撤下不需要通知, 批量更新即可
			result := tx.Model(Comment{}).Where("id IN ?", ids).Update("is_review", false)
			rows = result.RowsAffected
			return result.Error
		}

		// 按 id 顺序锁行: 两个管理员并发审核有交集的评论时, 固定加锁顺序不会互相等死
		var pending []Comment
		if err := tx.Where("id IN ? AND is_review = ?", ids, false).Order("id").Find(&pending).Error; err != nil {
			return err
		}
		for i := range pending {
			result := tx.Model(Comment{}).
				Where("id = ? AND is_review = ?", pending[i].ID, false).
				Update("is_review", true)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				// 并发请求已经先把它翻成通过了, 不能重复通知
				continue
			}
			// NotifyOnComment 会认这个字段
			pending[i].IsReview = true
			approved = append(approved, pending[i])
			rows += result.RowsAffected
		}
		return nil
	})
	if err != nil {
		return 0, nil, err
	}
	return rows, approved, nil
}

// 获取后台评论列表
func GetCommentList(db *gorm.DB, page, size, typ int, isReview *bool, nickname, articleTitle string, dateFrom, dateTo time.Time) (data []Comment, total int64, err error) {

	// 按昵称模糊查评论: 一个昵称可能对应多个账号, 必须用子查询
	// 原来 Pluck 到单个 int 只会留下最后一个 id, 同名用户只查到一个人的评论;
	// 而且 LIKE 没转义也没加 % , 搜「张」等于精确匹配, 搜「100%」反而命中所有用户
	if nickname != "" {
		uids := db.Model(&UserAuth{}).
			Joins("JOIN user_info ON user_info.id = user_auth.user_info_id").
			Where("user_info.nickname LIKE ? ESCAPE '!'", containsLike(nickname)).
			Select("user_auth.id")
		db = db.Where("user_id IN (?)", uids)
	}

	// 按文章标题找评论: topic_id 只有文章评论才对应 article.id,
	// 说说 / 友链的 topic_id 是别的表, 一并限定 type
	if articleTitle != "" {
		// 用独立的 session 建子查询: 直接复用 db 会把上面已加的条件带进来,
		// 还会把外层查询的 Model 改成 Article
		articleIDs := db.Session(&gorm.Session{NewDB: true}).Model(&Article{}).
			Where("title LIKE ? ESCAPE '!'", containsLike(articleTitle)).
			Select("id")
		db = db.Where("type = ? AND topic_id IN (?)", TYPE_ARTICLE, articleIDs)
	}

	if typ != 0 {
		db = db.Where("type = ?", typ)
	}
	if isReview != nil {
		db = db.Where("is_review = ?", *isReview)
	}
	// 留言时间范围, dateTo 是调用方算好的次日零点 (开区间)
	if !dateFrom.IsZero() {
		db = db.Where("created_at >= ?", dateFrom)
	}
	if !dateTo.IsZero() {
		db = db.Where("created_at < ?", dateTo)
	}

	result := db.Model(&Comment{}).
		Count(&total).
		Preload("User").Preload("User.UserInfo").
		Preload("ReplyUser").Preload("ReplyUser.UserInfo").
		// 后台列表只需要文章标题, 不要把每篇正文都查出来
		Preload("Article", func(db *gorm.DB) *gorm.DB { return db.Select("id", "title") }).
		Order("id DESC").
		Scopes(Paginate(page, size)).
		Find(&data)

	// topic_id 对说说评论存的是说说 id, 预加载会按同一个数去 article 表里找,
	// 给说说评论挂上一篇不相干的文章; 只有文章评论保留
	for i := range data {
		if data[i].Type != TYPE_ARTICLE {
			data[i].Article = nil
		}
	}

	return data, total, result.Error
}

// 评论列表里每条评论预带的回复条数, 其余的由前台点「查看更多」分页加载
const CommentReplyPreview = 3

// 获取博客评论列表: 顶级评论分页, 每条评论带上最新的 CommentReplyPreview 条回复和回复总数
// 只返回审核通过的, 未审核的不能出现在前台(GetArticleCommentCount 也是按 is_review 统计的)
func GetCommentVOList(db *gorm.DB, page, size, topic, typ int) (data []CommentVO, total int64, err error) {
	// 过滤条件写成 scope, Count 和 Find 各用一次全新的查询,
	// 之前把 Preload / Scopes(Paginate) 的返回值丢掉了(链式调用返回的是新对象),
	// 导致分页参数完全没生效, 每次都把所有顶级评论返回给前台
	filter := func(d *gorm.DB) *gorm.DB {
		d = d.Where("parent_id = 0 AND is_review = ?", true)
		if typ != 0 {
			d = d.Where("type = ?", typ)
		}
		if topic != 0 {
			d = d.Where("topic_id = ?", topic)
		}
		return d
	}

	if err := db.Model(&Comment{}).Scopes(filter).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var list []Comment
	if err := db.Model(&Comment{}).Scopes(filter).
		Preload("User").Preload("User.UserInfo").
		Order("id DESC").
		Scopes(Paginate(page, size)).
		Find(&list).Error; err != nil {
		return nil, 0, err
	}

	data = make([]CommentVO, 0, len(list))
	if len(list) == 0 {
		return data, total, nil
	}

	// 一次把本页所有顶级评论的回复查回来, 而不是每条评论查一次(N+1)
	ids := make([]int, 0, len(list))
	for _, v := range list {
		ids = append(ids, v.ID)
	}

	/*
		回复总数交给数据库聚合, 预览每条评论单独取最新 3 条, 用派生表拼成一条
		UNION ALL 查询。原来是把本页所有顶级评论的全部回复 id 都查回来、在
		Go 里数数和截断: 一条热门评论有几万条回复时, 每次打开评论区都要把这几万行
		传一遍。结果量现在只和页大小 × 3 有关。

		不用窗口函数 (ROW_NUMBER), 兼容还在用 MySQL 5.7 的部署。
	*/
	var counts []struct {
		ParentId int
		Total    int
	}
	if err := db.Model(&Comment{}).
		Select("parent_id, COUNT(*) AS total").
		Where("parent_id IN ? AND is_review = ?", ids, true).
		Group("parent_id").
		Scan(&counts).Error; err != nil {
		return nil, 0, err
	}
	replyCount := make(map[int]int, len(counts))
	for _, c := range counts {
		replyCount[c.ParentId] = c.Total
	}

	var previewSQL strings.Builder
	previewArgs := make([]any, 0, len(ids)*2)
	for i, id := range ids {
		if i > 0 {
			previewSQL.WriteString(" UNION ALL ")
		}
		fmt.Fprintf(&previewSQL,
			"SELECT * FROM (SELECT id, parent_id FROM comment WHERE parent_id = ? AND is_review = ? ORDER BY id DESC LIMIT %d) AS p%d",
			CommentReplyPreview, i)
		previewArgs = append(previewArgs, id, true)
	}
	var refs []struct {
		ID       int
		ParentId int
	}
	if err := db.Raw(previewSQL.String(), previewArgs...).Scan(&refs).Error; err != nil {
		return nil, 0, err
	}
	previewIDs := make([]int, 0, len(ids)*CommentReplyPreview)
	for _, r := range refs {
		previewIDs = append(previewIDs, r.ID)
	}

	// 回复要带上 ReplyUser: 前台那句 "@某人" 是被回复者的昵称,
	// 不 Preload 的话只能退化成显示回复者自己(看起来就是永远 @ 自己)
	var replies []Comment
	if len(previewIDs) > 0 {
		if err := db.Model(&Comment{}).
			Where("id IN ?", previewIDs).
			Preload("User").Preload("User.UserInfo").
			Preload("ReplyUser").Preload("ReplyUser.UserInfo").
			Order("id DESC").
			Find(&replies).Error; err != nil {
			return nil, 0, err
		}
	}

	grouped := make(map[int][]CommentVO, len(ids))
	for _, reply := range replies {
		grouped[reply.ParentId] = append(grouped[reply.ParentId], NewCommentVO(reply))
	}

	for _, v := range list {
		replyList := grouped[v.ID]
		if replyList == nil {
			replyList = make([]CommentVO, 0)
		}
		vo := NewCommentVO(v)
		vo.ReplyCount = replyCount[v.ID]
		vo.ReplyList = replyList
		data = append(data, vo)
	}

	// 标出博主: 前台没有账号体系之外的标识, 只能按「评论者是不是主题作者」判断
	commentType := typ
	if commentType == 0 {
		commentType = list[0].Type
	}
	if authorId := GetTopicAuthorId(db, commentType, topic); authorId > 0 {
		for i := range data {
			data[i].IsBlogger = data[i].UserId == authorId
			for j := range data[i].ReplyList {
				data[i].ReplyList[j].IsBlogger = data[i].ReplyList[j].UserId == authorId
			}
		}
	}

	return data, total, nil
}

// 个人中心「我的评论」: 只列文章评论, 带上文章标题, 点进去能定位到这条评论
type MyCommentVO struct {
	ID           int       `json:"id"`
	Content      string    `json:"content"`
	CreatedAt    time.Time `json:"created_at"`
	ParentId     int       `json:"parent_id"` // 非 0 表示是回复
	TopicId      int       `json:"topic_id"`
	ArticleTitle string    `json:"article_title"`
}

// GetMyArticleCommentList 取用户在公开文章下审核通过的评论和回复, 按 id 倒序。
// 文章转私密 / 删除后评论不再展示, 点进去也只会 404。
func GetMyArticleCommentList(db *gorm.DB, userId int, keyword string, page, size int) (list []MyCommentVO, total int64, err error) {
	list = make([]MyCommentVO, 0)
	filter := func(d *gorm.DB) *gorm.DB {
		d = d.Where("c.user_id = ? AND c.type = ? AND c.is_review = ? AND a.is_delete = 0 AND a.status = ?",
			userId, TYPE_ARTICLE, true, STATUS_PUBLIC)
		// 回复还要父评论可见: 父评论待审 (只过审了回复) 或被并发删除后留下的孤儿回复,
		// 在文章页和回复接口都读不到, 列在这里点进去也只会定位失败
		d = d.Where("(c.parent_id = 0 OR (p.id IS NOT NULL AND p.is_review = ?))", true)
		// 按文章标题或评论内容搜自己的评论
		if keyword != "" {
			like := containsLike(keyword)
			d = d.Where("(a.title LIKE ? ESCAPE '!' OR c.content LIKE ? ESCAPE '!')", like, like)
		}
		return d
	}
	const parentJoin = "LEFT JOIN comment p ON p.id = c.parent_id"
	if err = db.Table("comment c").
		Joins("JOIN article a ON a.id = c.topic_id").
		Joins(parentJoin).
		Scopes(filter).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err = db.Table("comment c").
		Joins("JOIN article a ON a.id = c.topic_id").
		Joins(parentJoin).
		Scopes(filter).
		Select("c.id, c.content, c.created_at, c.parent_id, c.topic_id, a.title AS article_title").
		Order("c.id DESC").
		Scopes(Paginate(page, size)).
		Find(&list).Error
	return list, total, err
}

// 站内通知定位用的最小信息: 目标所在的顶级评论页, 以及它挂在哪个顶级评论下、
// 在该评论的第几页回复里
type CommentLocateVO struct {
	// 顶级评论按 id 倒序分页后所在的页码, 从 1 开始; 前台据此直接拉那一页,
	// 不用从第二页一页页翻到通知里的评论
	TopPageNum int `json:"top_page_num"`
	ParentId   int `json:"parent_id"` // 0 表示本身就是顶级评论
	PageNum    int `json:"page_num"`  // 回复列表按 id 倒序分页后的页码, 从 1 开始
}

// 定位某条评论: 只认前台可见的评论, 私密主题 / 未审核的楼当作不存在
//
// 评论列表每条顶级评论只预带最新 3 条回复, 站内通知指向更早的回复时,
// 前台光翻顶级评论页永远找不到它; 有了 parent_id 和页码就能直接展开对应的一页。
// 目标评论本身也可能在很后面的顶级评论页, top_page_num 让前台能一次跳到那一页。
// 这里不能只查目标行自己的 is_review: 私密文章下的评论、父评论待审的回复
// 都在前台不可见, 返回定位结果等于告诉任何人这条评论存在、挂在哪个楼。
func LocateComment(db *gorm.DB, id, size, topSize int) (*CommentLocateVO, error) {
	current, err := GetVisibleComment(db, id)
	if err != nil {
		return nil, err
	}

	vo := &CommentLocateVO{}
	// 回复和它的楼在同一个主题下, type/topic_id 直接取目标行即可
	rootId := current.ID
	if current.ParentId != 0 {
		rootId = current.ParentId
	}

	// 顶级评论按 id 倒序分页, 比目标所在楼更新的评论越多, 页码越靠后
	if topSize <= 0 {
		topSize = 10
	}
	var newerRoots int64
	if err := db.Model(&Comment{}).
		Where("parent_id = 0 AND is_review = ? AND type = ? AND topic_id = ? AND id > ?",
			true, current.Type, current.TopicId, rootId).
		Count(&newerRoots).Error; err != nil {
		return nil, err
	}
	vo.TopPageNum = int(newerRoots)/topSize + 1

	if current.ParentId == 0 {
		return vo, nil
	}
	if size <= 0 {
		size = CommentReplyPreview
	}

	// 回复按 id 倒序分页, 比目标新的回复越多, 目标所在的页码越靠后
	var newer int64
	if err := db.Model(&Comment{}).
		Where("parent_id = ? AND is_review = ? AND id > ?", current.ParentId, true, id).
		Count(&newer).Error; err != nil {
		return nil, err
	}

	vo.ParentId = current.ParentId
	vo.PageNum = int(newer)/size + 1
	return vo, nil
}

// 根据 [评论id] 获取 [回复列表], 同样只返回审核通过的
func GetCommentReplyList(db *gorm.DB, id, page, size int) (data []Comment, err error) {
	// 父评论必须前台可见: 未过审 / 私密主题的楼不能靠回复接口单独读出来
	parent, err := GetVisibleComment(db, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return []Comment{}, nil
		}
		return data, err
	}
	// 只有顶级评论才有回复; 传一条回复的 id 进来返回空
	if parent.ParentId != 0 {
		return []Comment{}, nil
	}

	result := db.Model(&Comment{}).
		Where("parent_id = ? AND is_review = ?", id, true).
		Preload("User").Preload("User.UserInfo").
		Preload("ReplyUser").Preload("ReplyUser.UserInfo").
		Order("id DESC").
		Scopes(Paginate(page, size)).
		Find(&data)
	if result.Error != nil {
		return data, result.Error
	}

	// 回复的博主标记
	if authorId := GetTopicAuthorId(db, parent.Type, parent.TopicId); authorId > 0 {
		for i := range data {
			data[i].IsBlogger = data[i].UserId == authorId
		}
	}
	return data, nil
}

// 获取某篇文章的评论数
//
// 只算顶级评论, 和评论区的分页 total (GetCommentVOList 的 parent_id = 0) 同一口径:
// 之前把回复也算进来, 同一篇 1 条评论 + 1 条回复的文章, 页头显示「评论数: 2」、
// 评论区显示「1 评论」, 两个数字对不上。
func GetArticleCommentCount(db *gorm.DB, articleId int) (count int64, err error) {
	result := db.Model(&Comment{}).
		Where("topic_id = ? AND type = 1 AND parent_id = 0 AND is_review = 1", articleId).
		Count(&count)
	return count, result.Error
}

// 删除评论, 同时删掉挂在它们下面的回复, 返回实际删掉的所有评论 id
//
// 回复不一起删的话会变成孤儿数据: parent_id 指向已经不存在的评论,
// 但 GetCommentReplyList 仍然能把它们查出来。
// 返回的 id 交给调用方清理 Redis 里的点赞计数, 否则新评论复用 id 会继承旧的计数。
func DeleteComments(db *gorm.DB, ids []int) (rows int64, deletedIds []int, err error) {
	if len(ids) == 0 {
		return 0, []int{}, nil
	}

	err = db.Transaction(func(tx *gorm.DB) error {
		// 先锁住要删的父评论, 和 ReplyComment 的锁读串行: 回复要么在查子回复
		// 之前已经提交 (这次一起删掉), 要么等删除提交后发现父评论没了而失败,
		// 不会留下指向已删除评论的孤儿回复。按 id 排序, 并发删除同一批时不互相死锁
		var locked []Comment
		if err := withRowLock(tx.Select("id").Where("id IN ?", ids).Order("id")).
			Find(&locked).Error; err != nil {
			return err
		}

		var replyIds []int
		if err := tx.Model(&Comment{}).
			Where("parent_id IN ?", ids).
			Order("id").
			Pluck("id", &replyIds).Error; err != nil {
			return err
		}

		all := make([]int, 0, len(ids)+len(replyIds))
		all = append(all, ids...)
		all = append(all, replyIds...)

		result := tx.Where("id IN ?", all).Delete(&Comment{})
		if result.Error != nil {
			return result.Error
		}
		rows = result.RowsAffected
		deletedIds = all
		return nil
	})
	if err != nil {
		return 0, nil, err
	}
	return rows, deletedIds, nil
}
