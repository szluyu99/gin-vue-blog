package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// 老库里的 article.user_id 存的是 user_info.id, 要能识别并改成 user_auth.id
func TestReconcileArticleAuthorIds(t *testing.T) {
	db := newModelDB(t)

	// 故意让两套 ID 错开: user_info.id = 10, 对应的 user_auth.id = 3
	info := UserInfo{Model: Model{ID: 10}, Nickname: "作者"}
	assert.Nil(t, db.Create(&info).Error)
	auth := UserAuth{Model: Model{ID: 3}, Username: "author", UserInfoId: info.ID}
	assert.Nil(t, db.Create(&auth).Error)

	broken := seedArticle(t, db, Article{Title: "旧数据", Status: STATUS_PUBLIC, UserId: info.ID})
	normal := seedArticle(t, db, Article{Title: "正常数据", Status: STATUS_PUBLIC, UserId: auth.ID})

	n, err := ReconcileArticleAuthorIds(db)
	assert.Nil(t, err)
	assert.Equal(t, int64(1), n)

	var got Article
	assert.Nil(t, db.First(&got, broken.ID).Error)
	assert.Equal(t, auth.ID, got.UserId)

	// 换一个新的接收对象: GORM 会把上一次查询带出来的主键也拼进条件
	got = Article{}
	assert.Nil(t, db.First(&got, normal.ID).Error)
	assert.Equal(t, auth.ID, got.UserId)

	// 幂等: 再跑一次没有任何行被改
	n, err = ReconcileArticleAuthorIds(db)
	assert.Nil(t, err)
	assert.Zero(t, n)
}

// 找不到对应账号的行不动(可能是被删掉的作者, 不能改成 0)
func TestReconcileArticleAuthorIdsSkipsUnknown(t *testing.T) {
	db := newModelDB(t)

	orphan := seedArticle(t, db, Article{Title: "孤儿文章", Status: STATUS_PUBLIC, UserId: 999})

	n, err := ReconcileArticleAuthorIds(db)
	assert.Nil(t, err)
	assert.Zero(t, n)

	var got Article
	assert.Nil(t, db.First(&got, orphan.ID).Error)
	assert.Equal(t, 999, got.UserId)
}
