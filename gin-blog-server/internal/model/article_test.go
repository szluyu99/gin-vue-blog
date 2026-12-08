package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"gorm.io/gorm"
)

func createRole(t *testing.T, db *gorm.DB, name, label string) *Role {
	role := Role{
		Name:  name,
		Label: label,
	}
	err := db.Create(&role).Error
	assert.Nil(t, err)
	return &role
}

func createUser(t *testing.T, db *gorm.DB, username, nickname string) *UserAuth {
	userAuth := UserAuth{
		Username: username,
		Password: "123456",
		UserInfo: &UserInfo{
			Nickname: nickname,
		},
	}
	db.Create(&userAuth)

	val, err := GetUserAuthInfoById(db, userAuth.ID)
	assert.Nil(t, err)
	assert.Equal(t, userAuth.ID, val.ID)
	assert.Equal(t, username, val.Username)
	assert.Equal(t, nickname, val.UserInfo.Nickname)
	return &userAuth
}

func TestArticlePreload(t *testing.T) {
	db, _ := gorm.Open(sqlite.Open("file::memory:"), &gorm.Config{})
	MakeMigrate(db)

	u1 := createUser(t, db, "u1", "n1")
	assert.NotNil(t, u1)

	article := Article{
		Title:   "title",
		Content: "content",
		UserId:  u1.ID,
		Category: &Category{
			Name: "category",
		},
		Tags: []*Tag{
			{Name: "tag1"},
			{Name: "tag2"},
		},
	}
	err := db.Create(&article).Error
	assert.Nil(t, err)

	var val Article
	err = db.Where("id = ?", article.ID).
		Preload("User").
		Preload("Category").
		Preload("Tags").
		First(&val).Error
	assert.Nil(t, err)

	assert.Equal(t, article.ID, val.ID)
	assert.Equal(t, article.Title, val.Title)
	assert.Equal(t, article.UserId, val.UserId)
	assert.Equal(t, article.Category.Name, val.Category.Name)
	assert.Equal(t, article.Tags[0].Name, val.Tags[0].Name)
	assert.Equal(t, article.Tags[1].Name, val.Tags[1].Name)
	assert.Equal(t, u1.ID, val.User.ID)
}

// 保存草稿时允许不选分类, 但不能因此建出一个空名字的分类
func TestSaveDraftWithoutCategory(t *testing.T) {
	db := newModelDB(t)

	article := Article{Title: "草稿", Status: STATUS_DRAFT}
	assert.Nil(t, SaveOrUpdateArticle(db, &article, "", nil))
	assert.NotZero(t, article.ID)
	assert.Zero(t, article.CategoryId)

	var count int64
	assert.Nil(t, db.Model(&Category{}).Count(&count).Error)
	assert.Zero(t, count, "不应该生成空分类")

	var got Article
	assert.Nil(t, db.First(&got, article.ID).Error)
	assert.Equal(t, STATUS_DRAFT, got.Status)
	assert.Equal(t, "草稿", got.Title)
}

// 管理员编辑别人的文章时 handler 会把自己的 id 放进 Article.UserId:
// 更新不能覆盖原作者, 否则评论通知和详情页的作者都会变成当前管理员
func TestSaveOrUpdateArticleKeepsAuthor(t *testing.T) {
	db, _ := gorm.Open(sqlite.Open("file::memory:"), &gorm.Config{})
	MakeMigrate(db)

	u1 := createUser(t, db, "author", "作者")
	u2 := createUser(t, db, "admin", "管理员")

	article := Article{Title: "标题", Content: "正文", UserId: u1.ID}
	err := SaveOrUpdateArticle(db, &article, "", nil)
	assert.Nil(t, err)

	article.UserId = u2.ID
	article.Title = "改过的标题"
	err = SaveOrUpdateArticle(db, &article, "", nil)
	assert.Nil(t, err)

	var got Article
	err = db.First(&got, article.ID).Error
	assert.Nil(t, err)
	assert.Equal(t, u1.ID, got.UserId)
	assert.Equal(t, "改过的标题", got.Title)
}
