package model

import (
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

/*
文章收藏 (稍后读)

(user_id, article_id) 唯一: 同一个人重复收藏只留一行, 并发点两次也不会多出来。
关系统表, 不做软删除 —— 取消收藏就是把行删掉, 再收藏时重新插一条,
收藏时间以最后这次为准。
*/
type ArticleFavorite struct {
	Model
	UserId    int `gorm:"not null;uniqueIndex:uk_favorite_user_article" json:"user_id"`
	ArticleId int `gorm:"not null;uniqueIndex:uk_favorite_user_article;index" json:"article_id"`
}

// 收藏: 已经收藏过就当成成功, 前端重复点击不会报错。
// 不能先 SELECT 再 INSERT: 两个并发请求都查不到时会一起插入,
// 唯一索引让其中一个报 Duplicate entry, 接口变成「数据库异常」。
// 用唯一键冲突忽略, 两个请求都返回成功。
func AddArticleFavorite(db *gorm.DB, userId, articleId int) error {
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "article_id"}},
		DoNothing: true,
	}).Create(&ArticleFavorite{UserId: userId, ArticleId: articleId}).Error
}

// 取消收藏: 没收藏过也算成功 (幂等)
func RemoveArticleFavorite(db *gorm.DB, userId, articleId int) error {
	return db.Where("user_id = ? AND article_id = ?", userId, articleId).
		Delete(&ArticleFavorite{}).Error
}

// 一篇文章被多少人收藏; 匿名访客也会展示, 属于公开信息
func CountArticleFavorites(db *gorm.DB, articleId int) (int64, error) {
	var count int64
	err := db.Model(&ArticleFavorite{}).
		Where("article_id = ?", articleId).
		Count(&count).Error
	return count, err
}

// 一页文章各自的收藏数: 一次分组查询, 避免后台列表每篇查一次
func CountFavoritesByArticleIDs(db *gorm.DB, ids []int) (map[int]int64, error) {
	counts := make(map[int]int64, len(ids))
	if len(ids) == 0 {
		return counts, nil
	}
	rows := make([]struct {
		ArticleId int
		Count     int64
	}, 0, len(ids))
	err := db.Model(&ArticleFavorite{}).
		Select("article_id, COUNT(*) AS count").
		Where("article_id IN ?", ids).
		Group("article_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		counts[row.ArticleId] = row.Count
	}
	return counts, nil
}

func IsArticleFavorite(db *gorm.DB, userId, articleId int) (bool, error) {
	var count int64
	err := db.Model(&ArticleFavorite{}).
		Where("user_id = ? AND article_id = ?", userId, articleId).
		Count(&count).Error
	return count > 0, err
}

/*
收藏列表里的一条: 文章本身 + 收藏时间。

前台列表要按「什么时候收藏的」展示, 不能拿文章发布时间冒充 ——
两年前的文章今天收藏, 显示成两年前的日期会让人以为列表乱了。
*/
type FavoriteArticleVO struct {
	Article
	FavoritedAt time.Time `json:"favorited_at"`
}

/*
某个用户收藏的文章, 按收藏时间倒序。

只返回公开的文章: 作者把文章转私密或删掉之后, 收藏列表里不该再出现它,
但收藏关系保留, 以后恢复公开还能看到。
*/
func GetFavoriteArticleList(db *gorm.DB, userId int, keyword string, pageNum, pageSize int) ([]FavoriteArticleVO, int64, error) {
	base := db.Model(&Article{}).
		Joins("JOIN article_favorite ON article_favorite.article_id = article.id").
		Where("article_favorite.user_id = ? AND article.status = ? AND article.is_delete = ?", userId, 1, 0)
	// 按标题 / 摘要搜自己的收藏
	if keyword != "" {
		like := containsLike(keyword)
		base = base.Where("(article.title LIKE ? ESCAPE '!' OR article.desc LIKE ? ESCAPE '!')", like, like)
	}

	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	// 和 Paginate 一致
	pageNum = NormalizePage(pageNum)
	pageSize = NormalizeSize(pageSize)

	list := make([]FavoriteArticleVO, 0)
	err := base.Select("article.*, article_favorite.created_at AS favorited_at").
		Order("article_favorite.created_at DESC, article_favorite.id DESC").
		Offset(PageOffset(pageNum, pageSize)).
		Limit(pageSize).
		Find(&list).Error

	return list, total, err
}
