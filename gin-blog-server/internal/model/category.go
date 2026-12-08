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

// GetCategoryList 分类列表。
// includeUnpublished 为 true 时文章数统计所有未删除的文章(含草稿 / 私密), 后台管理页用它:
// 删除守卫数的也是这些文章, 只统计公开文章会出现「列表显示 0 篇, 却删不掉」。
// 前台分类页传 false, 只统计公开文章, 和访客看到的数量一致。
func GetCategoryList(db *gorm.DB, num, size int, keyword, orderBy, order string, includeUnpublished bool) ([]CategoryVO, int64, error) {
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

	join := "LEFT JOIN article a ON c.id = a.category_id AND a.is_delete = 0"
	var args []any
	if !includeUnpublished {
		join += " AND a.status = ?"
		args = append(args, STATUS_PUBLIC)
	}

	// 总数按分类去重: 一个分类下多篇文章会让 join 出多行
	countDB := db.Table("category c").Joins(join, args...)
	if keyword != "" {
		countDB = countDB.Where("c.name LIKE ? ESCAPE '!'", containsLike(keyword))
	}
	if err := countDB.Distinct("c.id").Count(&total).Error; err != nil {
		return nil, 0, err
	}

	findDB := db.Table("category c").
		Select("c.id", "c.name", "COUNT(a.id) AS article_count", "c.created_at", "c.updated_at").
		Joins(join, args...)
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

// DeleteCategory 删除分类, 并把引用它的文章移到未分类(含回收站里的文章)。
// 回收站里的文章之后恢复时, 不会指向一个已经不存在的分类
func DeleteCategory(db *gorm.DB, ids []int) (rows int64, err error) {
	if len(ids) == 0 {
		return 0, nil
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Article{}).Where("category_id IN ?", ids).Update("category_id", 0).Error; err != nil {
			return err
		}
		result := tx.Where("id IN ?", ids).Delete(Category{})
		rows = result.RowsAffected
		return result.Error
	})
	return rows, err
}

func SaveOrUpdateCategory(db *gorm.DB, id int, name string) (*Category, error) {
	category := Category{
		Model: Model{ID: id},
		Name:  name,
	}

	var result *gorm.DB
	if id != 0 {
		// 分类可能已经被别的后台删了: 不先确认就会返回成功和一份不存在的数据
		if err := EnsureExists(db, &Category{}, id); err != nil {
			return nil, err
		}
		result = db.Updates(category)
	} else {
		result = db.Create(&category)
	}

	return &category, result.Error
}
