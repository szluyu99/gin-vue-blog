package ginblog

import (
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// sitemap / rss / robots 由后端用请求里的绝对地址拼链接。Nginx 代理时不显式传
// Host 会默认用 $proxy_host (gvb-server:8765), 没配 SITE_URL 的默认部署就会
// 生成 http://gvb-server:8765/... 这种访客打不开的内网地址。
//
// 这里直接读部署用的 Nginx 模板做断言: 这类问题只在真实部署里出现, Go 单测
// 调 handler 时 Host 总是本地的, 覆盖不到。
func TestDeployNginxForwardsHostToSEOEndpoints(t *testing.T) {
	templates := []string{
		"../../deploy/build/web/default.conf.template",
		"../../deploy/build/web/default.conf.ssl.template",
	}

	required := []string{
		"proxy_set_header Host $http_host;",
		"proxy_set_header X-Real-IP $remote_addr;",
		"proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
		"proxy_set_header X-Forwarded-Proto $gvb_forwarded_proto;",
	}

	for _, path := range templates {
		path := path
		t.Run(strings.ReplaceAll(path, "/", "_"), func(t *testing.T) {
			raw, err := os.ReadFile(path)
			require.NoError(t, err)

			for _, endpoint := range []string{"/sitemap.xml", "/rss.xml", "/robots.txt"} {
				block, ok := nginxLocationBlock(string(raw), endpoint)
				require.Truef(t, ok, "%s: 找不到 location = %s 块", path, endpoint)
				for _, header := range required {
					assert.Containsf(t, block, header, "%s %s 缺少 %q", path, endpoint, header)
				}
			}
		})
	}
}

// 说说地址已经进了 sitemap, 爬虫 UA 访问 /talk/1 时必须内转到后端快照,
// 否则拿到的是没有正文的 SPA 空壳。这里直接读部署模板做断言。
func TestDeployNginxPrerendersTalkPages(t *testing.T) {
	templates := []string{
		"../../deploy/build/web/default.conf.template",
		"../../deploy/build/web/default.conf.ssl.template",
	}

	required := []string{
		`location ~ ^/(article|talk|categories|tags)/\d+$ {`,
		`rewrite ^/talk/(\d+)$ /prerender/talk/$1 break;`,
		// /talks 列表页同样要按 UA 分流到快照
		`location = /talks {`,
		`rewrite ^/talks$ /prerender/talks break;`,
		// 分类 / 标签索引页
		`location = /categories {`,
		`rewrite ^/categories$ /prerender/categories break;`,
		`location = /tags {`,
		`rewrite ^/tags$ /prerender/tags break;`,
		// 专栏: 索引和 ?name= 详情都走同一个快照
		`location = /series {`,
		`rewrite ^/series$ /prerender/series break;`,
		// 归档页
		`location = /archives {`,
		`rewrite ^/archives$ /prerender/archives break;`,
		// 首页
		`location = / {`,
		`rewrite ^/$ /prerender/home break;`,
		// 友链 / 关于
		`location = /links {`,
		`rewrite ^/links$ /prerender/links break;`,
		`location = /about {`,
		`rewrite ^/about$ /prerender/about break;`,
		// 留言页
		`location = /message {`,
		`rewrite ^/message$ /prerender/message break;`,
	}

	for _, path := range templates {
		raw, err := os.ReadFile(path)
		require.NoError(t, err)
		for _, line := range required {
			assert.Containsf(t, string(raw), line, "%s 缺少 %q", path, line)
		}
	}
}

// nginxLocationBlock 取出 `location = <endpoint> { ... }` 的整段文本。
// 模板里这些块都是最内层的一级块, 按缩进找同级的右花括号即可。
// 上传文件名带纳秒时间戳, 内容不会原地变化, 前端 / 后台四个模板都给上传目录
// 一年长缓存。这里锁住这个策略, 以后有人顺手改回 7d 会直接变红。
//
// 另外 location 里不要用 add_header: 一旦出现, server 级的 nosniff / CSP 等
// 安全响应头就不再继承, 上传的静态文件会少一层防护。expires 只设置缓存头,
// 不影响继承。
func TestDeployNginxLongCachesUploads(t *testing.T) {
	templates := []string{
		"../../deploy/build/web/default.conf.template",
		"../../deploy/build/web/default.conf.ssl.template",
		"../../deploy/build/web/admin.conf.template",
		"../../deploy/build/web/admin.conf.ssl.template",
	}

	for _, path := range templates {
		path := path
		t.Run(strings.ReplaceAll(path, "/", "_"), func(t *testing.T) {
			raw, err := os.ReadFile(path)
			require.NoError(t, err)

			for _, endpoint := range []string{"/public/uploaded", "/admin/public/uploaded"} {
				block, ok := nginxPrefixLocationBlock(string(raw), endpoint)
				require.Truef(t, ok, "%s: 找不到 location %s 块", path, endpoint)
				assert.Containsf(t, block, "expires 1y;", "%s %s 没有一年缓存", path, endpoint)
				// 注释里提到 add_header 没关系, 只挡真正的指令行
				assert.NotRegexpf(t, `(?m)^\s*add_header\s`, block, "%s %s 不要用 add_header, 会切断安全响应头继承", path, endpoint)
			}
		})
	}
}

func nginxPrefixLocationBlock(content, endpoint string) (string, bool) {
	lines := strings.Split(content, "\n")
	prefix := "location " + endpoint + " {"
	for i, line := range lines {
		if !strings.HasPrefix(strings.TrimSpace(line), prefix) {
			continue
		}
		indent := line[:len(line)-len(strings.TrimLeft(line, " \t"))]
		var b strings.Builder
		b.WriteString(line)
		b.WriteString("\n")
		for _, inner := range lines[i+1:] {
			b.WriteString(inner)
			b.WriteString("\n")
			if strings.TrimSpace(inner) == "}" && strings.HasPrefix(inner, indent) {
				return b.String(), true
			}
		}
		return b.String(), true
	}
	return "", false
}

func nginxLocationBlock(content, endpoint string) (string, bool) {
	lines := strings.Split(content, "\n")
	for i, line := range lines {
		if !strings.HasPrefix(strings.TrimSpace(line), "location = "+endpoint+" {") {
			continue
		}
		indent := line[:len(line)-len(strings.TrimLeft(line, " \t"))]
		var b strings.Builder
		b.WriteString(line)
		b.WriteString("\n")
		for _, inner := range lines[i+1:] {
			b.WriteString(inner)
			b.WriteString("\n")
			if strings.TrimSpace(inner) == "}" && strings.HasPrefix(inner, indent) {
				return b.String(), true
			}
		}
		return b.String(), true
	}
	return "", false
}
