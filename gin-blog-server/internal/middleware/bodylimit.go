package middleware

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/handle"
	"net/http"

	"github.com/gin-gonic/gin"
)

// MaxBodyBytes 单个请求体的上限。
//
// 导入 WordPress 导出文件最大 20MB(见 handle.maxWordPressSize), 这里留出 multipart
// 其余字段的余量。没有上限时 ShouldBindJSON / FormFile 会把整个请求读进内存
// (或落到临时文件), 匿名接口上一个超大请求就能把内存或磁盘打满。
const MaxBodyBytes = 32 << 20

// MaxBodySize 限制请求体大小。
//
// 有 Content-Length 的请求直接拒绝; 分块传输没有长度提前量, 用 MaxBytesReader
// 包一层, 读到超限时由 handler 的绑定返回错误, 文案在 handle.ReturnError 里换成
// 用户能看懂的提示。
func MaxBodySize(limit int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.ContentLength > limit {
			handle.ReturnHttpResponse(c, http.StatusRequestEntityTooLarge, g.ErrRequest.Code(), "请求内容过大", nil)
			c.Abort()
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		c.Next()
	}
}
