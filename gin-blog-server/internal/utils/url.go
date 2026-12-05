package utils

import (
	"net/url"
	"strings"
)

// IsHTTPURL 判断用户填写的外部链接是否是 http(s) 地址。
//
// 用户资料里的个人网站会被前台直接渲染成 <a href>, 只校验非空不够:
// javascript: 开头的地址点击就会执行脚本, data:text/html 同理。
// 空字符串交给调用方决定是否允许(表示没填)。
func IsHTTPURL(raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return false
	}
	return u.Scheme == "http" || u.Scheme == "https"
}
