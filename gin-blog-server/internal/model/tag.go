package model

import (
	"strings"
	"time"

	"gorm.io/gorm"
)

type Tag struct {
	Model
	Name string `gorm:"unique;type:varchar(20);not null" json:"name"`

	Articles []*Article `gorm:"many2many:article_tag;" json:"articles,omitempty"`
}

type TagVO struct {
	ID        uint      `json:"id"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`

	Name         string `json:"name"`
	ArticleCount int    `json:"article_count"`
}

// 后台表格允许排序的列: 只接受白名单里的键, 不能把请求参数直接拼进 ORDER BY
var tagSortColumns = map[string]string{
	"name":          "t.name",
	"article_count": "article_count",
	"created_at":    "t.created_at",
	"updated_at":    "t.updated_at",
}

// GetTagList 标签列表。
// includeUnpublished 为 true 时文章数统计所有未删除的文章(含草稿 / 私密), 后台管理页用它:
// 删除守卫数的也是这些文章, 只统计公开文章会出现「列表显示 0 篇, 却删不掉」。
// 前台标签页传 false, 只统计公开文章。
func GetTagList(db *gorm.DB, page, size int, keyword, orderBy, order string, includeUnpublished bool) (list []TagVO, total int64, err error) {
	column, ok := tagSortColumns[orderBy]
	if !ok {
		column = "t.updated_at"
	}
	direction := "DESC"
	if strings.EqualFold(order, "asc") {
		direction = "ASC"
	}

	// Count 和 Find 各用一份查询: Count 会把 Select 换成 count(*), 排序里的
	// article_count 别名在 COUNT 查询里不存在, 放在一起会报 no such column
	countDB := db.Table("tag t").Joins("LEFT JOIN article_tag at ON t.id = at.tag_id")
	if keyword != "" {
		countDB = countDB.Where("t.name LIKE ? ESCAPE '!'", containsLike(keyword))
	}
	// 一个标签下多篇文章会让 join 出多行, 必须按标签去重, 否则总数被放大
	if err = countDB.Distinct("t.id").Count(&total).Error; err != nil {
		return nil, 0, err
	}

	join := "LEFT JOIN article a ON a.id = at.article_id AND a.is_delete = 0"
	var args []any
	if !includeUnpublished {
		join += " AND a.status = ?"
		args = append(args, STATUS_PUBLIC)
	}

	findDB := db.Table("tag t").
		Joins("LEFT JOIN article_tag at ON t.id = at.tag_id").
		Joins(join, args...).
		Select("t.id", "t.name", "COUNT(a.id) AS article_count", "t.created_at", "t.updated_at")
	if keyword != "" {
		findDB = findDB.Where("t.name LIKE ? ESCAPE '!'", containsLike(keyword))
	}
	// 同分标签: 用 id 兜底, 保证翻页顺序稳定
	err = findDB.
		Group("t.id").Order(column + " " + direction + ", t.id DESC").
		Scopes(Paginate(page, size)).
		Find(&list).Error

	return list, total, err
}

func GetTagOption(db *gorm.DB) ([]OptionVO, error) {
	list := make([]OptionVO, 0)
	result := db.Model(&Tag{}).Select("id", "name").Find(&list)
	return list, result.Error
}

// 统计给定 id 里真实存在的标签数, 批量加标签前校验用
func CountTagsByIDs(db *gorm.DB, ids []int) (int64, error) {
	var count int64
	err := db.Model(&Tag{}).Where("id IN ?", ids).Count(&count).Error
	return count, err
}

// 按 id 查标签, 不存在时返回 gorm.ErrRecordNotFound
func GetTagById(db *gorm.DB, id int) (*Tag, error) {
	tag := &Tag{}
	err := db.First(tag, id).Error
	return tag, err
}

// 根据 [文章id] 获取 [标签名称列表]
func GetTagNamesByArticleId(db *gorm.DB, id int) ([]string, error) {
	list := make([]string, 0)
	result := db.Table("tag").
		Joins("LEFT JOIN article_tag ON tag.id = article_tag.tag_id").
		Where("article_id", id).
		Pluck("name", &list)
	return list, result.Error
}

func SaveOrUpdateTag(db *gorm.DB, id int, name string) (*Tag, error) {
	tag := Tag{
		Model: Model{ID: id},
		Name:  name,
	}

	var result *gorm.DB
	if id != 0 {
		// 标签可能已经被别的后台删了: 不先确认就会返回成功和一份不存在的数据
		if err := EnsureExists(db, &Tag{}, id); err != nil {
			return nil, err
		}
		result = db.Updates(tag)
	} else {
		result = db.Create(&tag)
	}

	return &tag, result.Error
}

// CountLiveArticlesByTags 标签下还有多少篇未删除的文章。
// 回收站(is_delete=1)里的文章不挡删除, 前台的标签数也从来不统计它们
func CountLiveArticlesByTags(db *gorm.DB, tagIds []int) (int64, error) {
	if len(tagIds) == 0 {
		return 0, nil
	}
	var count int64
	err := db.Table("article_tag at").
		Joins("JOIN article a ON a.id = at.article_id").
		Where("at.tag_id IN ? AND a.is_delete = ?", tagIds, false).
		Count(&count).Error
	return count, err
}

// DeleteTags 删除标签和它们的文章关联(含回收站里的文章), 让恢复后的文章不再指向不存在的标签
func DeleteTags(db *gorm.DB, ids []int) (rows int64, err error) {
	if len(ids) == 0 {
		return 0, nil
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("tag_id IN ?", ids).Delete(&ArticleTag{}).Error; err != nil {
			return err
		}
		result := tx.Where("id IN ?", ids).Delete(&Tag{})
		rows = result.RowsAffected
		return result.Error
	})
	return rows, err
}
