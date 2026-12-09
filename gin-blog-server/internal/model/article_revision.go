package model

import "gorm.io/gorm"

/*
文章修订历史

每次后台保存(新建后的首次保存也算一次更新, 见 handle 层)留一份标题+正文快照,
误覆盖时能找回。列表接口不带正文, 避免一次拉回几百 KB; 详情单独取。

只留最近 10 个版本, 防止历史把库撑大。和正文一致的快照不重复记 ——
用户连点两次保存不该多出一条。
*/
const maxArticleRevisions = 10

type ArticleRevision struct {
	Model
	ArticleId int    `gorm:"index" json:"article_id"`
	UserId    int    `json:"user_id"`
	Title     string `gorm:"type:varchar(255)" json:"title"`
	Content   string `gorm:"type:text" json:"-"`
}

// ArticleRevisionVO 列表项带触发者昵称, 不返回正文
type ArticleRevisionVO struct {
	ArticleRevision
	Nickname string `json:"nickname"`
}

// ArticleRevisionDetail 详情才带正文; 列表里正文有 json:"-" 不会序列化
type ArticleRevisionDetail struct {
	ArticleRevision
	Content string `json:"content"`
}

// AddArticleRevision 记一个版本并裁掉超出的旧版本; 内容与最新版本相同时跳过
func AddArticleRevision(db *gorm.DB, article *Article, userId int) error {
	if article == nil || article.ID == 0 {
		return nil
	}

	var latest ArticleRevision
	err := db.Where("article_id = ?", article.ID).Order("id DESC").First(&latest).Error
	if err == nil && latest.Title == article.Title && latest.Content == article.Content {
		return nil
	}
	if err != nil && err != gorm.ErrRecordNotFound {
		return err
	}

	if err := db.Create(&ArticleRevision{
		ArticleId: article.ID,
		UserId:    userId,
		Title:     article.Title,
		Content:   article.Content,
	}).Error; err != nil {
		return err
	}

	// 只留最近 maxArticleRevisions 个: 查出要删的 id 再删, 不依赖数据库方言
	var stale []int
	if err := db.Model(&ArticleRevision{}).
		Where("article_id = ?", article.ID).
		Order("id DESC").
		Offset(maxArticleRevisions).
		Pluck("id", &stale).Error; err != nil {
		return err
	}
	if len(stale) > 0 {
		return db.Delete(&ArticleRevision{}, stale).Error
	}
	return nil
}

func GetArticleRevisions(db *gorm.DB, articleId int) (list []ArticleRevisionVO, err error) {
	list = make([]ArticleRevisionVO, 0)
	err = db.Table("article_revision r").
		Joins("LEFT JOIN user_auth ua ON ua.id = r.user_id").
		Joins("LEFT JOIN user_info ui ON ui.id = ua.user_info_id").
		Where("r.article_id = ?", articleId).
		Select("r.*, ui.nickname AS nickname").
		Order("r.id DESC").
		Find(&list).Error
	return list, err
}

func GetArticleRevisionById(db *gorm.DB, id int) (*ArticleRevision, error) {
	var revision ArticleRevision
	if err := db.First(&revision, id).Error; err != nil {
		return nil, err
	}
	return &revision, nil
}

/*
RestoreArticleRevision 把文章标题与正文恢复成指定版本

被覆盖的当前内容要先记一条版本, 恢复错了还能再退回来。原实现是在更新
之后记「恢复后的内容」: 历史里会多出一条和目标版本一样的重复记录, 而被
覆盖的内容如果没经过保存接口(导入 / 直接改库)就不在任何版本里。
*/
func RestoreArticleRevision(db *gorm.DB, revision *ArticleRevision, userId int) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var current Article
		if err := tx.Select("id", "title", "content").First(&current, revision.ArticleId).Error; err != nil {
			return err
		}
		// 当前内容和最新版本一致时 AddArticleRevision 会自动跳过
		if err := AddArticleRevision(tx, &current, userId); err != nil {
			return err
		}
		return tx.Model(&Article{}).
			Where("id = ?", revision.ArticleId).
			Updates(map[string]any{"title": revision.Title, "content": revision.Content}).Error
	})
}
