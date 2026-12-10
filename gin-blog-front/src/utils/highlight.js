/*
代码高亮按需加载

大多文章只有一两段代码, 没代码的图文以前也要先下载 highlight.js 核心
和四个语言包 (压缩前约 95KB)。现在正文进 DOM 后先看有没有 <pre><code>,
有才动态 import; 加载失败保持纯文本, 代码仍然可读, 不影响正文。

只注册站内常用的四种语言: 注册得越多包越大, 未知语言会退回纯文本。
*/
let loader = null

function loadHljs() {
  if (!loader) {
    loader = Promise.all([
      import('highlight.js/lib/core'),
      import('highlight.js/lib/languages/bash'),
      import('highlight.js/lib/languages/go'),
      import('highlight.js/lib/languages/javascript'),
      import('highlight.js/lib/languages/json'),
    ]).then(([core, bash, go, javascript, json]) => {
      const hljs = core.default
      hljs.registerLanguage('bash', bash.default)
      hljs.registerLanguage('go', go.default)
      hljs.registerLanguage('javascript', javascript.default)
      hljs.registerLanguage('json', json.default)
      return hljs
    }).catch((err) => {
      // 这次失败不缓存, 文内跳转回来还能再试
      loader = null
      throw err
    })
  }
  return loader
}

/** 正文里是否有代码块 */
export function hasCodeBlock(root) {
  return !!root?.querySelector('pre code')
}

/**
 * 给正文里的代码块加高亮; 没有代码块时什么都不加载。
 * @param {ParentNode | null | undefined} root
 */
export function highlightCodeBlocks(root) {
  if (!hasCodeBlock(root)) {
    return Promise.resolve()
  }
  return loadHljs().then((hljs) => {
    root.querySelectorAll('pre code').forEach(el => hljs.highlightElement(el))
  })
}
