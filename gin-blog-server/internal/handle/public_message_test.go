package handle

import (
	"encoding/json"
	"gin-blog/internal/model"
	"net/http"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 前台弹幕墙: 只有审核通过的, 不带发送者 IP 和属地
func TestFrontMessagesDoNotExposeIP(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/message/list", (&Front{}).GetMessageList)

	assert.Nil(t, env.db.Create(&model.Message{Nickname: "访客", Avatar: "/a.png", Content: "你好", Speed: 9,
		IpAddress: "198.51.100.23", IpSource: "某地 某市", IsReview: true}).Error)
	assert.Nil(t, env.db.Create(&model.Message{Nickname: "未审核", Content: "待审", IsReview: false}).Error)

	resp := env.do(t, http.MethodGet, "/front/message/list", nil)
	assert.Equal(t, 0, resp.Code)
	raw, _ := json.Marshal(resp.Data)
	body := string(raw)
	for _, v := range []string{"198.51.100.23", "某地 某市", "ip_address", "ip_source", "is_review", "待审"} {
		assert.NotContains(t, body, v)
	}

	var list []map[string]any
	decodeData(t, resp.Data, &list)
	assert.Len(t, list, 1)
	assert.Equal(t, "访客", list[0]["nickname"])
	assert.Equal(t, "/a.png", list[0]["avatar"])
	assert.Equal(t, "你好", list[0]["content"])
	assert.Equal(t, float64(9), list[0]["speed"])
}

// 留言很多时只下发最近的 PublicMessageLimit 条
func TestFrontMessagesLimited(t *testing.T) {
	env := newTestEnv(t)
	env.engine.GET("/front/message/list", (&Front{}).GetMessageList)

	msgs := make([]model.Message, model.PublicMessageLimit+20)
	for i := range msgs {
		msgs[i] = model.Message{Nickname: "n", Content: "第" + strconv.Itoa(i) + "条", IsReview: true}
	}
	assert.Nil(t, env.db.CreateInBatches(msgs, 200).Error)

	var list []model.PublicMessage
	decodeData(t, env.do(t, http.MethodGet, "/front/message/list", nil).Data, &list)
	assert.Len(t, list, model.PublicMessageLimit)
	assert.Equal(t, "第"+strconv.Itoa(len(msgs)-1)+"条", list[0].Content, "最新的在前")
}
