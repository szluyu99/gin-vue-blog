/*
 * 首屏主题: 在 Vue 和样式加载之前套上深色类和主色, 深色用户打开后台不再先闪一下白屏
 *
 * 读的是 store 持久化的 gvb_admin_theme ({ mode, preset }), 没有时沿用旧版 useDark 的
 * vueuse-color-scheme。这里的色值必须和 src/utils/theme.js 的 THEME_PRESETS 一致,
 * src/utils/theme.spec.js 会对比两边。外置文件是因为后台 CSP 是 script-src 'self'。
 */
;(function () {
  var PRESETS = {
    teal: ['#316C72', '#5BB5BD'],
    sky: ['#1570D6', '#5AAEF7'],
    violet: ['#6A48F0', '#A08CFF'],
    rose: ['#C9306A', '#F27BB4'],
    forest: ['#137A57', '#3CC795'],
  }
  var mode = 'system'
  var preset = 'teal'
  try {
    var saved = JSON.parse(localStorage.getItem('gvb_admin_theme') || '{}')
    var legacy = localStorage.getItem('vueuse-color-scheme')
    if (saved.mode === 'light' || saved.mode === 'dark' || saved.mode === 'system')
      mode = saved.mode
    else if (legacy === 'light' || legacy === 'dark')
      mode = legacy
    if (PRESETS[saved.preset])
      preset = saved.preset
  }
  catch (e) {}

  var dark = mode === 'dark'
    || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  var color = PRESETS[preset][dark ? 1 : 0]
  var root = document.documentElement
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  root.style.setProperty('--primary-color', color)
  root.style.setProperty('--primary-rgb', [1, 3, 5].map(function (i) {
    return Number.parseInt(color.slice(i, i + 2), 16)
  }).join(' '))
})()
