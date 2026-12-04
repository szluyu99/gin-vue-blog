package utils

import (
	"os"
	"path/filepath"
	"sync"
)

/*
assets 目录定位

ip2region.xdb 和邮件模板放在 assets/ 下。原来路径写死成 "../assets" ——
这只在 "工作目录是 cmd/" 的本地开发布局下成立:
  - 本地: cd gin-blog-server/cmd && go run .    → ../assets ✅
  - 容器: WORKDIR /gvb, 二进制也在 /gvb          → ../assets 变成 /assets ❌

容器里找不到文件不会报错退出, 而是 IP 归属全部变成空、邮件模板解析失败, 很难发现。
这里按顺序找: 环境变量 > 可执行文件同级 > 常见工作目录。
*/
var (
	assetsDirOnce sync.Once
	assetsDirPath string
)

// AssetsDir 返回 assets 目录路径, 找不到时退回 "../assets"(本地开发布局)
func AssetsDir() string {
	assetsDirOnce.Do(func() {
		if dir := os.Getenv("GVB_ASSETS_DIR"); dir != "" {
			assetsDirPath = dir
			return
		}

		candidates := make([]string, 0, 4)
		// 容器: /gvb/server + /gvb/assets
		if exe, err := os.Executable(); err == nil {
			candidates = append(candidates, filepath.Join(filepath.Dir(exe), "assets"))
		}
		// 本地: cmd/ 下运行(../assets) 或在仓库根目录运行(./assets)
		candidates = append(candidates, "../assets", "./assets", "assets")

		for _, dir := range candidates {
			if info, err := os.Stat(dir); err == nil && info.IsDir() {
				assetsDirPath = dir
				return
			}
		}
		assetsDirPath = "../assets"
	})
	return assetsDirPath
}

// AssetsPath 拼接 assets 下的文件路径
func AssetsPath(name string) string {
	return filepath.Join(AssetsDir(), name)
}
