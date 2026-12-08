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

func GetTagList(db *gorm.DB, page, size int, keyword, orderBy, order string) (list []TagVO, total int64, err error) {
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

	// 文章数只统计已发布且未删除的文章, 和分类列表保持一致
	findDB := db.Table("tag t").
		Joins("LEFT JOIN article_tag at ON t.id = at.tag_id").
		Joins("LEFT JOIN article a ON a.id = at.article_id AND a.is_delete = 0 AND a.status = ?", STATUS_PUBLIC).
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
	if id > 0 {
		result = db.Updates(tag)
	} else {
		result = db.Create(&tag)
	}

	return &tag, result.Error
}
