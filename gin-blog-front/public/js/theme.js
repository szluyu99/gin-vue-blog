// 首屏主题初始化: 在样式加载前定好 dark 类, 避免深色模式闪白。
// 做成外部文件而不是内联脚本, 才能使用严格的 script-src CSP。
(function () {
  try {
    var saved = localStorage.getItem('blog-theme')
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.classList.toggle('dark', dark)
  }
  catch (e) {
    // localStorage 被禁用时保持默认浅色
  }
})()
