package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 上传目录只应该对外提供文件, 不能把目录里的文件名列出来。
// gin 的 Static() 并不能真正关掉列表: 目录请求会返回一份列表 HTML,
// 所以这里用 noDirListingFS 在 Open 阶段拒绝目录。
func TestUploadStaticHidesDirectoryListing(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "a.txt"), []byte("hello"), 0o644))
	require.NoError(t, os.MkdirAll(filepath.Join(dir, ".thumbs"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".thumbs", "320_a.jpg"), []byte("thumb"), 0o644))

	r := gin.New()
	r.StaticFS("/public/uploaded", noDirListingFS{http.Dir(dir)})

	for _, path := range []string{"/public/uploaded/", "/public/uploaded/.thumbs/"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		assert.Equalf(t, http.StatusNotFound, w.Code, "%s 应返回 404", path)
		assert.NotContainsf(t, w.Body.String(), "a.txt", "%s 不能列出文件名", path)
	}

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/public/uploaded/a.txt", nil))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, "hello", w.Body.String())

	// 缩略图在 .thumbs 子目录里, 是正常的文件请求, 不能被一起挡掉
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/public/uploaded/.thumbs/320_a.jpg", nil))
	assert.Equal(t, http.StatusOK, w.Code)
}
