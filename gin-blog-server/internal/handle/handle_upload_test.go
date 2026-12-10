package handle

import (
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// 一个内容合法的最小 PNG: http.DetectContentType 只认前 8 个字节的签名
const pngContent = "\x89PNG\r\n\x1a\n" + "fake-image-body"

// 指向临时目录的上传配置, 用例结束自动还原
func withUploadConf(t *testing.T, ossType string) string {
	t.Helper()
	dir := t.TempDir()
	old := g.Conf
	g.Conf = &g.Config{}
	g.Conf.Upload.OssType = ossType
	g.Conf.Upload.Path = "/public/uploaded"
	g.Conf.Upload.StorePath = dir
	t.Cleanup(func() { g.Conf = old })
	return dir
}

// 挂上上传接口, 并模拟已登录
func newUploadEnv(t *testing.T) *testEnv {
	t.Helper()
	env := newTestEnv(t)
	env.loginAs(7, "tester")
	env.engine.POST("/upload", (&Upload{}).UploadFile)
	return env
}

// 上传到本地: 返回展示路径, 文件真的落盘
func TestUploadFileLocal(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newUploadEnv(t)

	resp := env.upload(t, "/upload", "封面.png", pngContent)
	assert.Equal(t, g.SUCCESS, resp.Code)

	filePath, ok := resp.Data.(string)
	assert.True(t, ok)
	assert.Contains(t, filePath, "/public/uploaded/")
	assert.Contains(t, filePath, ".png")
	// 文件名被 MD5 处理过, 不会泄露原始中文名
	assert.NotContains(t, filePath, "封面")

	entries, err := os.ReadDir(dir)
	assert.Nil(t, err)
	assert.Len(t, entries, 1)
	content, err := os.ReadFile(filepath.Join(dir, entries[0].Name()))
	assert.Nil(t, err)
	assert.Equal(t, pngContent, string(content))

	// 上传成功后要落一条媒体记录, 后台媒体库靠它
	var records []model.Upload
	assert.Nil(t, env.db.Find(&records).Error)
	assert.Len(t, records, 1)
	assert.Equal(t, filePath, records[0].Url)
	assert.Equal(t, int64(len(pngContent)), records[0].Size)
	assert.Equal(t, "封面.png", records[0].Name)
	assert.NotEmpty(t, records[0].Key)
}

// 媒体库: 列表支持关键字, 删除记录时把文件一起删掉
func TestUploadListAndDelete(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newUploadEnv(t)
	env.engine.GET("/upload/list", (&Upload{}).GetList)
	env.engine.DELETE("/upload", (&Upload{}).Delete)

	assert.Equal(t, g.SUCCESS, env.upload(t, "/upload", "first.png", pngContent).Code)
	assert.Equal(t, g.SUCCESS, env.upload(t, "/upload", "second.png", pngContent+"2").Code)

	var page PageResult[model.Upload]
	decodeData(t, env.do(t, http.MethodGet, "/upload/list", nil).Data, &page)
	assert.Equal(t, int64(2), page.Total)
	assert.Len(t, page.List, 2)

	// 关键字过滤文件名
	decodeData(t, env.do(t, http.MethodGet, "/upload/list?keyword=first", nil).Data, &page)
	assert.Equal(t, int64(1), page.Total)
	assert.Equal(t, "first.png", page.List[0].Name)

	// 删除一条: 数据库与磁盘文件都要少一个
	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodDelete, "/upload", []int{page.List[0].ID}).Code)
	entries, err := os.ReadDir(dir)
	assert.Nil(t, err)
	assert.Len(t, entries, 1)

	var remain int64
	assert.Nil(t, env.db.Model(&model.Upload{}).Count(&remain).Error)
	assert.Equal(t, int64(1), remain)

	// 空列表 / 不存在的 id
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodDelete, "/upload", []int{}).Code)
	assert.Equal(t, g.ErrRequest.Code(), env.do(t, http.MethodDelete, "/upload", []int{99999}).Code)
}

// 未登录不能上传: /front/upload 走 JWTAuth(false), 中间件不会拦, handler 必须自己拦
func TestUploadFileWithoutLogin(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newTestEnv(t) // 不调用 loginAs
	env.engine.POST("/upload", (&Upload{}).UploadFile)

	resp := env.upload(t, "/upload", "a.png", pngContent)
	assert.Equal(t, g.ErrTokenNotExist.Code(), resp.Code)

	// 没有产生任何文件
	entries, err := os.ReadDir(dir)
	assert.Nil(t, err)
	assert.Empty(t, entries)
}

// 非图片后缀被拒绝
func TestUploadFileRejectNonImageExt(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newUploadEnv(t)

	for _, name := range []string{"evil.html", "shell.php", "note.txt", "icon.svg"} {
		resp := env.upload(t, "/upload", name, pngContent)
		assert.Equal(t, g.ErrFileType.Code(), resp.Code, name)
	}

	entries, err := os.ReadDir(dir)
	assert.Nil(t, err)
	assert.Empty(t, entries)
}

// 后缀伪装成图片, 但内容不是图片
func TestUploadFileRejectFakeImage(t *testing.T) {
	withUploadConf(t, "local")
	env := newUploadEnv(t)

	resp := env.upload(t, "/upload", "evil.png", "<html><script>alert(1)</script></html>")
	assert.Equal(t, g.ErrFileType.Code(), resp.Code)
}

// 超过 10MB 的文件被拒绝
func TestUploadFileTooLarge(t *testing.T) {
	withUploadConf(t, "local")
	env := newUploadEnv(t)

	big := pngContent + strings.Repeat("x", maxUploadSize)
	resp := env.upload(t, "/upload", "big.png", big)
	assert.Equal(t, g.ErrFileSize.Code(), resp.Code)

	// 刚好在上限内的可以上传
	resp = env.upload(t, "/upload", "ok.png", pngContent+strings.Repeat("x", 1024))
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 没有带文件的请求
func TestUploadFileWithoutFile(t *testing.T) {
	withUploadConf(t, "local")
	env := newUploadEnv(t)

	resp := env.do(t, http.MethodPost, "/upload", map[string]any{"file": "not-a-file"})
	assert.Equal(t, g.ErrFileReceive.Code(), resp.Code)
}

// 存储目录不可写时返回上传失败, 而不是 500
func TestUploadFileStoreFailed(t *testing.T) {
	dir := withUploadConf(t, "local")
	// 用一个已存在的文件当目录, MkdirAll 会失败
	blocker := filepath.Join(dir, "blocker")
	assert.Nil(t, os.WriteFile(blocker, []byte("x"), 0o600))
	g.Conf.Upload.StorePath = filepath.Join(blocker, "sub")

	env := newUploadEnv(t)

	resp := env.upload(t, "/upload", "a.png", pngContent)
	assert.Equal(t, g.ErrFileUpload.Code(), resp.Code)
}

// 上传接口不依赖数据库, 但登录用户信息要能取到
func TestUploadFileUsesLoginUser(t *testing.T) {
	withUploadConf(t, "local")
	env := newTestEnv(t)
	env.user = &model.UserAuth{Model: model.Model{ID: 9}, Username: "tester"}
	env.engine.POST("/upload", (&Upload{}).UploadFile)

	resp := env.upload(t, "/upload", "a.png", pngContent)
	assert.Equal(t, g.SUCCESS, resp.Code)
}

// 前台上传按账号每天限次数 (换 IP 绕不过去); 后台上传不受影响, 别的账号也不受影响
func TestFrontUploadDailyQuotaPerUser(t *testing.T) {
	withUploadConf(t, "local")
	env := newTestEnv(t)
	env.loginAs(7, "tester")
	env.engine.POST("/api/front/upload", (&Upload{}).UploadFile)
	env.engine.POST("/api/upload", (&Upload{}).UploadFile)

	for i := 0; i < frontUploadDailyLimit; i++ {
		if !assert.Equal(t, g.SUCCESS, env.upload(t, "/api/front/upload", "a.png", pngContent).Code, "第 %d 次", i+1) {
			return
		}
	}
	resp := env.upload(t, "/api/front/upload", "a.png", pngContent)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code)
	assert.Contains(t, resp.Message, "明天再试")

	assert.Equal(t, g.SUCCESS, env.upload(t, "/api/upload", "a.png", pngContent).Code, "后台上传不受限")

	env.loginAs(8, "other")
	assert.Equal(t, g.SUCCESS, env.upload(t, "/api/front/upload", "a.png", pngContent).Code, "别的账号不受影响")
}

// 删除媒体文件时连同缩略图一起删: .thumbs/ 也在静态目录里, 留着就还能按固定地址打开
func TestUploadDeleteRemovesThumbnails(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newUploadEnv(t)
	env.engine.GET("/upload/list", (&Upload{}).GetList)
	env.engine.DELETE("/upload", (&Upload{}).Delete)

	assert.Equal(t, g.SUCCESS, env.upload(t, "/upload", "a.png", pngContent).Code)
	assert.Equal(t, g.SUCCESS, env.upload(t, "/upload", "b.png", pngContent+"b").Code)

	var uploads []model.Upload
	assert.Nil(t, env.db.Order("id").Find(&uploads).Error)
	assert.Len(t, uploads, 2)

	thumbs := filepath.Join(dir, ".thumbs")
	assert.Nil(t, os.MkdirAll(thumbs, 0o755))
	write := func(name string) string {
		p := filepath.Join(thumbs, name)
		assert.Nil(t, os.WriteFile(p, []byte("x"), 0o644))
		return p
	}
	var deleted []string
	for _, w := range []int{160, 320, 1280} {
		deleted = append(deleted, write(thumbFileName(uploads[0].Key, w)))
	}
	kept := write(thumbFileName(uploads[1].Key, 320))

	assert.Equal(t, g.SUCCESS, env.do(t, http.MethodDelete, "/upload", []int{uploads[0].ID}).Code)

	for _, p := range deleted {
		_, err := os.Stat(p)
		assert.True(t, os.IsNotExist(err), "缩略图没删: "+p)
	}
	_, err := os.Stat(kept)
	assert.Nil(t, err, "别的图片的缩略图不能被删")
}

// 前台账号配额能被批量注册绕过: 同一 IP 还要有日上限
func TestFrontUploadIPDailyQuota(t *testing.T) {
	withUploadConf(t, "local")
	env := newTestEnv(t)
	env.engine.POST("/api/front/upload", (&Upload{}).UploadFile)

	// 每个账号只传一次, 账号配额不会成为瓶颈
	for i := 1; i <= frontUploadDailyIPLimit; i++ {
		env.loginAs(i, "user"+itoa(i))
		resp := env.upload(t, "/api/front/upload", "avatar.png", pngContent)
		assert.Equal(t, g.SUCCESS, resp.Code, "第 %d 个账号", i)
	}

	env.loginAs(frontUploadDailyIPLimit+1, "one-more")
	resp := env.upload(t, "/api/front/upload", "avatar.png", pngContent)
	assert.Equal(t, g.ErrRequest.Code(), resp.Code, "同一 IP 超过日上限")
}

// 媒体库用量: 条数与总字节数
func TestUploadUsage(t *testing.T) {
	env := newUploadEnv(t)
	env.engine.GET("/upload/usage", (&Upload{}).GetUsage)

	for _, u := range []model.Upload{
		{Name: "a.png", Key: "k-a", Url: "public/uploaded/a.png", Size: 1024},
		{Name: "b.png", Key: "k-b", Url: "public/uploaded/b.png", Size: 2048},
	} {
		assert.Nil(t, env.db.Create(&u).Error)
	}

	var usage model.UploadUsageVO
	resp := env.do(t, http.MethodGet, "/upload/usage", nil)
	assert.Equal(t, g.SUCCESS, resp.Code)
	decodeData(t, resp.Data, &usage)
	assert.Equal(t, int64(2), usage.Count)
	assert.Equal(t, int64(3072), usage.TotalSize)
}
