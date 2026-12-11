package handle

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"golang.org/x/image/bmp"
)

func serveThumb(t *testing.T, env *testEnv, path string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	w := httptest.NewRecorder()
	env.engine.ServeHTTP(w, req)
	return w
}

// 缩略图按宽度缩放并缓存到 .thumbs/ 下; png 保持 png
func TestThumbnail(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newTestEnv(t)
	env.engine.GET("/thumb", (&Upload{}).Thumbnail)

	// 造一张 200x100 的 png
	src := image.NewRGBA(image.Rect(0, 0, 200, 100))
	for x := 0; x < 200; x++ {
		for y := 0; y < 100; y++ {
			src.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: 128, A: 255})
		}
	}
	var buf bytes.Buffer
	assert.Nil(t, png.Encode(&buf, src))
	assert.Nil(t, os.WriteFile(filepath.Join(dir, "cover.png"), buf.Bytes(), 0o600))

	// 宽度向上取整到 160 档
	w := serveThumb(t, env, "/thumb?name=cover.png&w=100")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "image/png")
	assert.Contains(t, w.Header().Get("Cache-Control"), "max-age=31536000")
	assert.Contains(t, w.Header().Get("Cache-Control"), "immutable")

	cfg, err := png.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
	assert.Nil(t, err)
	assert.Equal(t, 160, cfg.Width)
	assert.Equal(t, 80, cfg.Height)

	// 缓存文件已落盘, 第二次请求不再解码
	cached, err := os.ReadDir(filepath.Join(dir, ".thumbs"))
	assert.Nil(t, err)
	assert.Len(t, cached, 1)

	// 原图比目标窄时不放大
	w = serveThumb(t, env, "/thumb?name=cover.png&w=1280")
	assert.Equal(t, http.StatusOK, w.Code)
	cfg, err = png.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
	assert.Nil(t, err)
	assert.Equal(t, 200, cfg.Width)
}

// 任意宽度都落到固定几档, 刷不出成百上千个缓存文件
func TestThumbBucket(t *testing.T) {
	cases := map[int]int{1: 160, 160: 160, 161: 320, 500: 640, 641: 960, 1280: 1280, 99999: 1280, -5: 160}
	for in, want := range cases {
		assert.Equal(t, want, thumbBucket(in), in)
	}

	dir := withUploadConf(t, "local")
	env := newTestEnv(t)
	env.engine.GET("/thumb", (&Upload{}).Thumbnail)
	src := image.NewRGBA(image.Rect(0, 0, 2000, 10))
	var buf bytes.Buffer
	assert.Nil(t, png.Encode(&buf, src))
	assert.Nil(t, os.WriteFile(filepath.Join(dir, "wide.png"), buf.Bytes(), 0o600))
	for w := 600; w <= 640; w++ {
		assert.Equal(t, http.StatusOK, serveThumb(t, env, fmt.Sprintf("/thumb?name=wide.png&w=%d", w)).Code)
	}
	cached, err := os.ReadDir(filepath.Join(dir, ".thumbs"))
	assert.Nil(t, err)
	assert.Len(t, cached, 1)
}

// 只接受上传目录下的单个文件名, 且必须是图片
func TestThumbnailRejectsBadNames(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newTestEnv(t)
	env.engine.GET("/thumb", (&Upload{}).Thumbnail)
	assert.Nil(t, os.WriteFile(filepath.Join(dir, "a.png"), []byte("x"), 0o600))

	cases := map[string]int{
		"/thumb?name=../a.png":    400,
		"/thumb?name=/etc/passwd": 400,
		"/thumb?name=shell.php":   404,
		"/thumb?name=missing.png": 404,
	}
	for path, want := range cases {
		assert.Equal(t, want, serveThumb(t, env, path).Code, path)
	}
}

func writeTestPNG(t *testing.T, path string, w, h int) {
	t.Helper()
	var buf bytes.Buffer
	assert.Nil(t, png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, w, h))))
	assert.Nil(t, os.WriteFile(path, buf.Bytes(), 0o600))
}

// 已生成的缩略图不计入限流: 评论区几十个头像、同一出口 IP 的多个访客都不能被挡成裂图
func TestThumbnailCacheHitsAreNotRateLimited(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newTestEnv(t)
	env.engine.GET("/thumb", (&Upload{}).Thumbnail)
	writeTestPNG(t, filepath.Join(dir, "avatar.png"), 400, 400)

	for i := 0; i < thumbGenLimit*2; i++ {
		w := serveThumb(t, env, "/thumb?name=avatar.png&w=160")
		assert.Equal(t, http.StatusOK, w.Code)
		if !assert.Contains(t, w.Header().Get("Content-Type"), "image/png", "第 %d 次请求", i+1) {
			return
		}
	}
}

// 现生成的配额用完时退回原图而不是返回 JSON 错误, 且不让浏览器长缓存这张原图
func TestThumbnailGenerationQuotaFallsBackToOriginal(t *testing.T) {
	dir := withUploadConf(t, "local")
	env := newTestEnv(t)
	env.engine.GET("/thumb", (&Upload{}).Thumbnail)
	writeTestPNG(t, filepath.Join(dir, "big.png"), 400, 400)

	// 把本 IP 这一分钟的生成配额用完 (httptest 的来源 IP 是 192.0.2.1)
	key := fmt.Sprintf("%sthumb:%s:%d", rateLimitKeyPrefix, "192.0.2.1", time.Now().Unix()/60)
	assert.Nil(t, env.mr.Set(key, strconv.Itoa(thumbGenLimit)))

	w := serveThumb(t, env, "/thumb?name=big.png&w=160")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "image/png")
	assert.Equal(t, "no-cache", w.Header().Get("Cache-Control"))
	cfg, err := png.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
	assert.Nil(t, err)
	assert.Equal(t, 400, cfg.Width, "给的是原图")
	_, err = os.Stat(filepath.Join(dir, ".thumbs"))
	assert.True(t, os.IsNotExist(err), "超配额时不生成缩略图")

	// 下个窗口配额恢复, 正常生成
	env.mr.FlushAll()
	w = serveThumb(t, env, "/thumb?name=big.png&w=160")
	cfg, err = png.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
	assert.Nil(t, err)
	assert.Equal(t, 160, cfg.Width)
}

// 解码内存要按像素格式估算: 16 位 RGBA(8 字节/像素) 在 4000 万像素上限内就能吃掉 320MB
func TestThumbTooLarge(t *testing.T) {
	cases := []struct {
		name string
		cfg  image.Config
		want bool
	}{
		{"4000 万像素灰度图", image.Config{Width: 8000, Height: 5000, ColorModel: color.GrayModel}, false},
		{"像素数超上限", image.Config{Width: 8000, Height: 5001, ColorModel: color.GrayModel}, true},
		{"像素数没超但 16 位 RGBA 解码后超预算", image.Config{Width: 1, Height: 40_000_000, ColorModel: color.NRGBA64Model}, true},
		{"16 位 RGBA 在预算以内", image.Config{Width: 1, Height: 20_000_000, ColorModel: color.NRGBA64Model}, false},
	}
	for _, c := range cases {
		assert.Equal(t, c.want, thumbTooLarge(c.cfg), c.name)
	}
}

// 高度 >= 65536 的图 JPEG 编码器直接拒绝, 不截断的话每次请求都解码一遍且缓存永远生成不出来
func TestMakeThumbnailClampsTallJPEG(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "tall.bmp")
	var buf bytes.Buffer
	assert.Nil(t, bmp.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 1, 70_000))))
	assert.Nil(t, os.WriteFile(src, buf.Bytes(), 0o600))

	dst := filepath.Join(dir, "thumb.jpg")
	if !assert.Nil(t, makeThumbnail(src, dst, 160)) {
		return
	}

	f, err := os.Open(dst)
	if !assert.Nil(t, err) {
		return
	}
	defer f.Close()
	cfg, err := jpeg.DecodeConfig(f)
	assert.Nil(t, err)
	assert.Equal(t, thumbMaxJPEGDimension, cfg.Height)
}
