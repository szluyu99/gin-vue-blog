package utils

import "strings"

// MaxSearchTerms 一次搜索最多拆出多少个词。
// 词太多时 SQL 里 OR / LIKE 的条件数会线性增长, 前台输入框的 100 字上限也拦不住空白,
// 所以按数量截断, 多出来的词直接忽略 (不影响结果正确性, 只是少一个筛选条件)。
const MaxSearchTerms = 5

/*
把搜索关键字拆成多个词。

用户习惯用空格分隔多个关键字 ("gin 路由 中间件"), 以前整串进 LIKE,
只有正文里刚好出现 "gin 路由 中间件" 这连续一串才能命中, 搜不到是常态。
拆分后每个词都要在标题或正文里出现 (AND), 顺序不限。

按空白拆 (含全角空格), 不区分大小写去重, 保留原来的写法给高亮用。
*/
func SplitSearchTerms(keyword string) []string {
	fields := strings.Fields(keyword)
	terms := make([]string, 0, len(fields))
	seen := make(map[string]struct{}, len(fields))
	for _, field := range fields {
		key := strings.ToLower(field)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		terms = append(terms, field)
		if len(terms) == MaxSearchTerms {
			break
		}
	}
	return terms
}
