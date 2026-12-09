package upload

import (
	"strings"
	"testing"
	"time"

	"gin-blog/internal/utils"

	"github.com/stretchr/testify/assert"
)

// 同一秒内上传两个同名文件不能生成同一个对象名: 七牛默认允许覆盖,
// 后一次会把前一次的图片顶掉, 前一个链接直接裂图 / 变成别人的图
func TestQiniuFileKeyUniqueForSameNameInSameSecond(t *testing.T) {
	base := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	first := qiniuFileKey("avatar.png", base)
	second := qiniuFileKey("avatar.png", base.Add(time.Nanosecond))
	assert.NotEqual(t, first, second, "同一秒的同名文件也要得到不同的 key")

	assert.Contains(t, first, utils.MD5("avatar.png"))
	assert.True(t, strings.HasSuffix(first, ".png"))

	// 不同文件名即使在同一个时间点也不能撞 key
	assert.NotEqual(t, first, qiniuFileKey("cover.png", base))
}
