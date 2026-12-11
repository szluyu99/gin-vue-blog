package handle

import (
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	g "gin-blog/internal/global"

	"github.com/gin-gonic/gin"
	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

/*
本地图片缩略图

文章卡片只显示 200~400px 宽的封面, 却要下载原图(可能几 MB)。这个接口按需把
本地存储里的图片缩到指定宽度, 结果缓存在上传目录的 .thumbs/ 下, 第二次直接读缓存。

只处理本地存储的图片: 外链和七牛云本身有 CDN / 图片处理能力, 前端会原样用原地址。
name 必须是上传目录下的单个文件名(系统生成的 md5_时间戳), 不接受任何路径。
*/

const (
	thumbDefaultWidth = 480

	// 解码前先看尺寸, 防止压缩炸弹把内存打满。
	// 像素数只是第一道闸: 同样的像素数, 16 位 PNG 解码后是 8 字节/像素,
	// 40M 像素就是 320MB, 所以还要按像素格式估算字节数
	thumbMaxPixels = 40_000_000
	// 单张图解码后的内存上限; 同时最多两张在解, 最坏约 320MB
	thumbMaxDecodeBytes = 160 << 20

	// JPEG 编码器拒绝宽或高 >= 65536 的图; 超过就永远编码失败、缓存不下来,
	// 每次请求都重复解码 + 缩放。超长图按高度截到这个上限
	thumbMaxJPEGDimension = 65535
)

// 尺寸 / 解码内存是否超出限制; 用 int64 计算, 声明几万乘几万的尺寸时 int32 会溢出
func thumbTooLarge(cfg image.Config) bool {
	pixels := int64(cfg.Width) * int64(cfg.Height)
	if pixels > thumbMaxPixels {
		return true
	}
	return pixels*int64(thumbBytesPerPixel(cfg.ColorModel)) > thumbMaxDecodeBytes
}

// 解码后每像素大约占多少字节, 用于在 image.Decode 之前估算内存
func thumbBytesPerPixel(model color.Model) int {
	switch model {
	case color.GrayModel:
		return 1
	case color.Gray16Model:
		return 2
	case color.NRGBAModel, color.RGBAModel, color.CMYKModel:
		return 4
	case color.NRGBA64Model, color.RGBA64Model:
		return 8
	default:
		// YCbCr / 未知格式按最坏情况算
		return 8
	}
}

// 只输出这几档宽度, 请求的宽度向上取整到最近一档。
// 以前 64~1280 任意宽度都生成一份: 一张图能被刷出上千个缩略图文件, 每次都要整图解码。
var thumbWidths = []int{160, 320, 480, 640, 960, 1280}

func thumbBucket(w int) int {
	for _, b := range thumbWidths {
		if w <= b {
			return b
		}
	}
	return thumbWidths[len(thumbWidths)-1]
}

// 同一时间最多两张图在解码: 4000 万像素的图解码后要 160MB 内存,
// 冷启动时一批请求同时打进来不能一起解。拿到名额后再查一次缓存, 前一个请求可能已经生成好了
var thumbSlots = make(chan struct{}, 2)

// 每个 IP 每分钟最多现生成多少张缩略图
const thumbGenLimit = 120

// @Summary 本地图片缩略图
// @Description 按宽度缩放本地存储的上传图片, 结果缓存在上传目录 .thumbs/ 下; 非本地上传的地址请直接用原地址
// @Tags Upload
// @Produce image/jpeg
// @Param name query string true "上传目录下的文件名"
// @Param w query int false "目标宽度, 向上取整到 160/320/480/640/960/1280 之一(默认 480)"
// @Success 200 {file} file "缩略图"
// @Router /thumb [get]
func (*Upload) Thumbnail(c *gin.Context) {
	name := c.Query("name")
	// 只接受单层文件名: 目录穿越、绝对路径、子目录都挡掉
	if name == "" || name != filepath.Base(name) || name == "." || strings.ContainsAny(name, `/\`) {
		c.Status(400)
		return
	}
	if !allowedImageExt[strings.ToLower(filepath.Ext(name))] {
		c.Status(404)
		return
	}

	width := thumbDefaultWidth
	if w, err := strconv.Atoi(c.Query("w")); err == nil {
		width = thumbBucket(w)
	}

	storePath := g.GetConfig().Upload.StorePath
	srcPath := filepath.Join(storePath, name)
	if _, err := os.Stat(srcPath); err != nil {
		c.Status(404)
		return
	}

	thumbPath := filepath.Join(storePath, ".thumbs", thumbFileName(name, width))
	if _, err := os.Stat(thumbPath); err != nil {
		// 只限制「现生成」: 解码缩放吃 CPU, 要防有人拿各种宽度刷;
		// 已生成的缩略图只是发个小文件, 原来整条路由按 IP 每分钟 120 次,
		// 评论区头像一多、或同一出口 IP 的几个访客一起看, 就会超限裂图。
		// 超出配额也不报错, 先给原图 (no-cache 让浏览器下次再来拿缩略图)
		if !AllowRate(c, "thumb", thumbGenLimit, time.Minute) {
			c.Header("Cache-Control", "no-cache")
			c.File(srcPath)
			return
		}
		if err := makeThumbnailLimited(srcPath, thumbPath, width); err != nil {
			// 缩略图生成失败不能让文章卡片直接裂图, 退回原图
			slog.Warn("生成缩略图失败, 退回原图", "err", err, "name", name)
			c.Header("Cache-Control", "public, max-age=3600")
			c.File(srcPath)
			return
		}
	}

	// 文件名里带上传时的纳秒时间戳, 同一个地址的内容不会变; 一年 + immutable
	// 省掉回访时每个缩略图的协商请求 (列表页一屏就十几张)
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.File(thumbPath)
}

/*
删掉一张本地图片的所有缩略图缓存。

.thumbs/ 在上传目录里, 跟着静态目录一起对外提供: 以前删了原图, 缩略图还留着,
按 /public/uploaded/.thumbs/320_<文件名>.jpg 这种固定格式的地址照样能打开,
媒体库里删掉的图片并没有真的下线, 磁盘也一直不回收。
*/
func removeThumbnails(name string) {
	if name == "" || name != filepath.Base(name) {
		return
	}
	dir := filepath.Join(g.GetConfig().Upload.StorePath, ".thumbs")
	for _, w := range thumbWidths {
		p := filepath.Join(dir, thumbFileName(name, w))
		if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("删除缩略图失败", "err", err, "path", p)
		}
	}
}

func makeThumbnailLimited(srcPath, dstPath string, width int) error {
	thumbSlots <- struct{}{}
	defer func() { <-thumbSlots }()
	if _, err := os.Stat(dstPath); err == nil {
		return nil
	}
	return makeThumbnail(srcPath, dstPath, width)
}

// 缩略图文件名: 宽度_原文件名.扩展名; png 保留透明, 其余统一 jpeg
func thumbFileName(name string, width int) string {
	ext := strings.ToLower(filepath.Ext(name))
	outExt := ".jpg"
	if ext == ".png" {
		outExt = ".png"
	}
	return fmt.Sprintf("%d_%s%s", width, strings.TrimSuffix(name, filepath.Ext(name)), outExt)
}

func makeThumbnail(srcPath, dstPath string, width int) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()

	// 先读尺寸, 拒绝超大图
	cfg, _, err := image.DecodeConfig(src)
	if err != nil {
		return err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return errors.New("图片尺寸无效")
	}
	if thumbTooLarge(cfg) {
		return errors.New("图片尺寸过大")
	}
	if _, err := src.Seek(0, 0); err != nil {
		return err
	}

	img, _, err := image.Decode(src)
	if err != nil {
		return err
	}

	// 只缩不放: 原图比目标还窄时按原宽输出
	bounds := img.Bounds()
	targetWidth := min(width, bounds.Dx())
	targetHeight := bounds.Dy() * targetWidth / bounds.Dx()
	if targetHeight < 1 {
		targetHeight = 1
	}
	// JPEG 存不下高度 >= 65536 的图: 不截断的话编码必然失败, 缓存永远生成不出来,
	// 每次请求都重复解码 + 缩放。这种超长图缩略后本来也只剩一条线, 截断不影响阅读
	jpegOut := strings.EqualFold(filepath.Ext(dstPath), ".jpg")
	if jpegOut && targetHeight > thumbMaxJPEGDimension {
		targetHeight = thumbMaxJPEGDimension
	}

	dst := image.NewRGBA(image.Rect(0, 0, targetWidth, targetHeight))
	draw.CatmullRom.Scale(dst, dst.Bounds(), img, bounds, draw.Over, nil)

	if err := os.MkdirAll(filepath.Dir(dstPath), os.ModePerm); err != nil {
		return err
	}
	// 先写临时文件再改名: 并发请求不会读到写了一半的缩略图
	tmp, err := os.CreateTemp(filepath.Dir(dstPath), ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)

	if strings.EqualFold(filepath.Ext(dstPath), ".png") {
		err = png.Encode(tmp, dst)
	} else {
		err = jpeg.Encode(tmp, dst, &jpeg.Options{Quality: 82})
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmpName, dstPath)
}
