import fs from 'node:fs'
import { createRequire } from 'node:module'
import {
  defineConfig,
  presetIcons,
  presetTypography,
  presetUno,
  transformerDirectives,
  transformerVariantGroup,
} from 'unocss'

const require = createRequire(import.meta.url)

// presetIcons 默认的自动加载在当前 pnpm 布局下解析不到 @iconify/json,
// 结果是所有 i-xxx:yyy 类名图标静默不生成, 故显式指定图标集的读取方式。
function loadCollection(name) {
  return () => JSON.parse(
    fs.readFileSync(require.resolve(`@iconify/json/json/${name}.json`), 'utf-8'),
  )
}

// 源码中实际用到的图标集
const iconCollections = Object.fromEntries([
  'akar-icons',
  'ant-design',
  'carbon',
  'ep',
  'fa',
  'fa-solid',
  'fluent-emoji-flat',
  'ic',
  'icon-park',
  'material-symbols',
  'mdi',
  'simple-icons',
  'uiw',
].map(name => [name, loadCollection(name)]))

export default defineConfig({
  shortcuts: [
    ['f-c-c', 'flex justify-center items-center'],
    // 主色按钮: 文字色跟着风格走(纸墨风格的主色是近黑, 文字要反成白)
    ['btn-primary', 'inline-flex items-center justify-center gap-1 rounded-full bg-primary px-4 py-1.5 text-on-primary font-medium shadow-sm transition-all duration-200 hover:bg-primary/90 hover:shadow-md active:scale-97 disabled:cursor-default disabled:opacity-50'],
    // 次要按钮: 取消回复这类不改变数据的动作。底色和描边都走主题 token, 不和主按钮抢视线。
    // 评论回复框的「取消」原来写的是 bg-bluegray —— 主题里没有这个颜色, 生成的按钮和主色
    // 一模一样, 和「提交」并排时分不出主次
    ['btn-secondary', 'inline-flex items-center justify-center gap-1 border border-line rounded-full bg-surface-soft px-4 py-1.5 text-main font-medium shadow-sm transition-all duration-200 hover:bg-line hover:shadow-md active:scale-97 disabled:cursor-default disabled:opacity-50'],
  ],
  // 语义色都指向 CSS 变量, 变量在 styles/themes.css 里按「风格 × 明暗」切换,
  // 这样切主题只改根元素的 data-style 和 class, 不用给每个类名都写一遍变体。
  // primary / accent 是 "R G B" 三元组, bg-primary/20 这类透明度写法才能生效
  theme: {
    colors: {
      'primary': 'rgb(var(--c-primary) / <alpha-value>)',
      // 强调色: 置顶标记、hover 高亮等处用, 原来散落在各处硬编码
      'accent': 'rgb(var(--c-accent) / <alpha-value>)',
      // 主色底上的文字色: 大多数风格是白, 纸墨风格主色是近黑/近白, 文字要反过来
      'on-primary': 'var(--c-on-primary)',
      // 强调色底上的文字色: 浅色橙 / 粉底用近黑, 纸墨 / 印刷的深红底用白
      'on-accent': 'var(--c-on-accent)',
      'surface': 'var(--c-surface)',
      'surface-soft': 'var(--c-surface-soft)',
      'main': 'var(--c-text)',
      'muted': 'var(--c-text-muted)',
      'line': 'var(--c-border)',
      'divider': 'var(--c-divider)',
    },
  },
  presets: [
    presetUno(),
    /*
      extraProperties 里的 display 不能省: presetIcons 生成的规则只有 width/height +
      mask, 没有 display。图标 span 落在非 flex 的父元素里时仍是 inline,
      inline 元素不吃 width/height, 盒子塌成 0x0 —— 元素还在 DOM 里、计算样式也是 24px,
      但既看不见也点不到。移动端顶栏的主题/搜索/菜单三个按钮就是这么消失的
      (按钮里只有一个图标 span, button 本身不是 flex, 于是整个按钮 0x0)。
    */
    presetIcons({
      warn: true,
      collections: iconCollections,
      extraProperties: { display: 'inline-block' },
    }),
    presetTypography(),
  ],
  transformers: [
    transformerDirectives(),
    transformerVariantGroup(),
  ],
})
