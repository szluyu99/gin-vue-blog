package handle

import (
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

/*
sitemap 里的固定页面必须都有对应的爬虫分流。

seoStaticPages 决定 sitemap 收录哪些固定页, 两份 nginx 模板决定爬虫访问这些
页面时是否内转到 /prerender 快照。两边只能靠人工同步, 之前就出现过
sitemap 有 /archives 但 nginx 没配、爬虫拿到 SPA 空壳的情况; 这里直接断言
两者一致, 新增固定页却忘了改 nginx 时会立刻变红。
*/
func TestSitemapStaticPagesHaveNginxPrerender(t *testing.T) {
	templates := []string{
		"../../../deploy/build/web/default.conf.template",
		"../../../deploy/build/web/default.conf.ssl.template",
	}

	for _, path := range templates {
		path := path
		t.Run(path, func(t *testing.T) {
			raw, err := os.ReadFile(path)
			require.NoError(t, err)
			content := string(raw)

			for _, page := range seoStaticPages {
				location := "location = " + page.Path + " {"
				assert.Containsf(t, content, location, "%s 缺少爬虫分流的 %q", path, location)
				if page.Path == "/" {
					// 首页快照地址和前台路径不同, 单独断言
					assert.Containsf(t, content, "rewrite ^/$ /prerender/home break;", "%s 缺少首页内改写", path)
					continue
				}
				rewrite := "rewrite ^" + page.Path + "$ /prerender" + page.Path + " break;"
				assert.Containsf(t, content, rewrite, "%s 缺少内改写 %q", path, rewrite)
			}
		})
	}
}
