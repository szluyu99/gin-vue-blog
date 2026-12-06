// 首屏主题初始化: 在样式加载前定好 dark 类和 data-style, 避免闪白、闪错配色。
// 做成外部文件而不是内联脚本, 才能使用严格的 script-src CSP。
// 风格清单要和 src/utils/theme.js 的 THEME_STYLES 保持一致。
(function () {
  var root = document.documentElement
  try {
    var saved = localStorage.getItem('blog-theme')
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
    root.classList.toggle('dark', dark)
    var style = localStorage.getItem('blog-style')
    root.setAttribute('data-style', /^(sky|aurora|sakura|forest|ink)$/.test(style || '') ? style : 'sky')
  }
  catch (e) {
    // localStorage 被禁用时保持默认浅色 + 晴空
    root.setAttribute('data-style', 'sky')
  }
})()
