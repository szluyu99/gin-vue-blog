package utils

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestIsHTTPURL(t *testing.T) {
	ok := []string{
		"https://example.com",
		"http://example.com/path?q=1",
		"  https://example.com  ",
		"https://例子.中国",
	}
	for _, raw := range ok {
		assert.True(t, IsHTTPURL(raw), raw)
	}

	bad := []string{
		"",
		"   ",
		"javascript:alert(1)",
		"JavaScript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"//example.com",
		"example.com",
		"ftp://example.com",
	}
	for _, raw := range bad {
		assert.False(t, IsHTTPURL(raw), raw)
	}
}
