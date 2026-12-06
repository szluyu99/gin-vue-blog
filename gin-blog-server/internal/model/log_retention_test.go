package model

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// 只删 cutoff 之前的操作日志和登录日志, 跨多个批次也能删干净
func TestPruneLogsBefore(t *testing.T) {
	db := newModelDB(t)
	now := time.Now()
	old := now.AddDate(0, 0, -200)

	oldOps := make([]OperationLog, logPruneBatch+5)
	for i := range oldOps {
		oldOps[i] = OperationLog{Model: Model{CreatedAt: old}, OptUrl: "/old"}
	}
	assert.Nil(t, db.CreateInBatches(oldOps, 200).Error)
	assert.Nil(t, db.Create(&OperationLog{Model: Model{CreatedAt: now}, OptUrl: "/new"}).Error)
	assert.Nil(t, db.Create(&LoginLog{Model: Model{CreatedAt: old}, Username: "old"}).Error)
	assert.Nil(t, db.Create(&LoginLog{Model: Model{CreatedAt: now}, Username: "new"}).Error)

	n, err := PruneLogsBefore(db, now.AddDate(0, 0, -180))
	assert.Nil(t, err)
	assert.Equal(t, int64(logPruneBatch+5+1), n)

	var ops []OperationLog
	assert.Nil(t, db.Find(&ops).Error)
	assert.Len(t, ops, 1)
	assert.Equal(t, "/new", ops[0].OptUrl)

	var logins []LoginLog
	assert.Nil(t, db.Find(&logins).Error)
	assert.Len(t, logins, 1)
	assert.Equal(t, "new", logins[0].Username)

	// 再跑一次没有可删的
	n, err = PruneLogsBefore(db, now.AddDate(0, 0, -180))
	assert.Nil(t, err)
	assert.Equal(t, int64(0), n)
}
