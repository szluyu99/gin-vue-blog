// 首屏主题初始化: 在样式加载前定好 dark 类和 data-style, 避免闪白、闪错配色。
// 做成外部文件而不是内联脚本, 才能使用严格的 script-src CSP。
// 风格清单和 THEME_COLORS 要和 src/utils/theme.js 的 THEME_STYLES 保持一致 (theme.spec.js 会校验)。
(function () {
  var root = document.documentElement
  // 手机浏览器地址栏颜色: 每套风格的 [浅色底, 深色底]
  var THEME_COLORS = {
    sky: ['#f4f8fd', '#171b21'],
    aurora: ['#f1edff', '#0e0c1a'],
    sakura: ['#fff4f8', '#1a1316'],
    forest: ['#f6f4ec', '#121814'],
    ink: ['#f8f6f1', '#141311'],
    press: ['#f7f2e8', '#141210'],
    neon: ['#f7f5ff', '#08070f'],
    seasalt: ['#f3fbf9', '#08110f'],
    dusk: ['#faf7fd', '#141019'],
    snow: ['#fbfdff', '#0d1620'],
    amber: ['#fdf8ef', '#171310'],
  }
  function setThemeColor(style, dark) {
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', THEME_COLORS[style][dark ? 1 : 0])
    }
  }
  try {
    var saved = localStorage.getItem('blog-theme')
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
    root.classList.toggle('dark', dark)
    var style = localStorage.getItem('blog-style')
    style = /^(sky|aurora|sakura|forest|ink|press|neon|seasalt|dusk|snow|amber)$/.test(style || '') ? style : 'sky'
    root.setAttribute('data-style', style)
    setThemeColor(style, dark)
  }
  catch (e) {
    // localStorage 被禁用时保持默认浅色 + 晴空
    root.setAttribute('data-style', 'sky')
  }
})()
