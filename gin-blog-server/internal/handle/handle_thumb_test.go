package handle

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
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

	w := serveThumb(t, env, "/thumb?name=cover.png&w=100")
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Contains(t, w.Header().Get("Content-Type"), "image/png")
	assert.Contains(t, w.Header().Get("Cache-Control"), "max-age=604800")

	cfg, err := png.DecodeConfig(bytes.NewReader(w.Body.Bytes()))
	assert.Nil(t, err)
	assert.Equal(t, 100, cfg.Width)
	assert.Equal(t, 50, cfg.Height)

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
