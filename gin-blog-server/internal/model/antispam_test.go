package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestCountLinks(t *testing.T) {
	cases := map[string]int{
		"":                         0,
		"普通评论":                     0,
		"看这里 https://a.com":        1,
		"http://a.com 和 www.b.com": 2,
		"HTTPS://A.COM 大写也算":       1,
		"https://a.com https://b.com https://c.com": 3,
	}
	for content, want := range cases {
		assert.Equal(t, want, CountLinks(content), content)
	}
}

func TestTooManyLinks(t *testing.T) {
	assert.False(t, TooManyLinks("https://a.com https://b.com https://c.com"))
	assert.True(t, TooManyLinks("https://a.com https://b.com https://c.com https://d.com"))
}
