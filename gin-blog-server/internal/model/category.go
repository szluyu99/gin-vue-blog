package model

import (
	"strings"

	"gorm.io/gorm"
)

// hasMany: 一个分类下可以有多篇文章
type Category struct {
	Model
	Name     string    `gorm:"unique;type:varchar(20);not null" json:"name"`
	Articles []Article `gorm:"foreignKey:CategoryId"`
}

type CategoryVO struct {
	Category
	ArticleCount int `json:"article_count"`
}

// 后台表格允许排序的列, 同样只接受白名单
var categorySortColumns = map[string]string{
	"name":          "c.name",
	"article_count": "article_count",
	"created_at":    "c.created_at",
	"updated_at":    "c.updated_at",
}

func GetCategoryList(db *gorm.DB, num, size int, keyword, orderBy, order string) ([]CategoryVO, int64, error) {
	var list = make([]CategoryVO, 0)
	var total int64

	column, ok := categorySortColumns[orderBy]
	if !ok {
		column = "c.updated_at"
	}
	direction := "DESC"
	if strings.EqualFold(order, "asc") {
		direction = "ASC"
	}

	// 总数按分类去重: 一个分类下多篇文章会让 join 出多行
	countDB := db.Table("category c").
		Joins("LEFT JOIN article a ON c.id = a.category_id AND a.is_delete = 0 AND a.status = ?", STATUS_PUBLIC)
	if keyword != "" {
		countDB = countDB.Where("c.name LIKE ? ESCAPE '!'", containsLike(keyword))
	}
	if err := countDB.Distinct("c.id").Count(&total).Error; err != nil {
		return nil, 0, err
	}

	findDB := db.Table("category c").
		Select("c.id", "c.name", "COUNT(a.id) AS article_count", "c.created_at", "c.updated_at").
		Joins("LEFT JOIN article a ON c.id = a.category_id AND a.is_delete = 0 AND a.status = ?", STATUS_PUBLIC)
	if keyword != "" {
		findDB = findDB.Where("c.name LIKE ? ESCAPE '!'", containsLike(keyword))
	}

	// 文章数相同的分类很多, 只按 article_count 排的话翻页顺序由数据库决定, 可能重复 / 漏项;
	// id 兜底保证同分时顺序固定
	result := findDB.Group("c.id").
		Order(column + " " + direction + ", c.id DESC").
		Scopes(Paginate(num, size)).
		Find(&list)

	return list, total, result.Error
}

func GetCategoryOption(db *gorm.DB) ([]OptionVO, error) {
	var list = make([]OptionVO, 0)
	result := db.Model(&Category{}).Select("id", "name").Find(&list)
	return list, result.Error
}

func GetCategoryById(db *gorm.DB, id int) (*Category, error) {
	var category Category
	result := db.Where("id", id).First(&category)
	return &category, result.Error
}

func GetCategoryByName(db *gorm.DB, name string) (*Category, error) {
	var category Category
	result := db.Where("name", name).First(&category)
	return &category, result.Error
}

func DeleteCategory(db *gorm.DB, ids []int) (int64, error) {
	result := db.Where("id IN ?", ids).Delete(Category{})
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

func SaveOrUpdateCategory(db *gorm.DB, id int, name string) (*Category, error) {
	category := Category{
		Model: Model{ID: id},
		Name:  name,
	}

	var result *gorm.DB
	if id > 0 {
		result = db.Updates(category)
	} else {
		result = db.Create(&category)
	}

	return &category, result.Error
}
