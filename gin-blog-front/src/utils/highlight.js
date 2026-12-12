/*
代码高亮按需加载

大多文章只有一两段代码, 没代码的图文以前也要先下载 highlight.js 核心
和语言包。现在正文进 DOM 后先看有没有 <pre><code>,
有才动态 import; 加载失败保持纯文本, 代码仍然可读, 不影响正文。

只注册站内常用的八种语言: 注册得越多包越大, 未知语言会退回纯文本。

高亮之后顺手给每个代码块加语言标签和一键复制。复制按钮不依赖高亮结果,
highlight.js 加载失败时也照样挂上 (finally), 纯文本的代码一样能复制。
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
      import('highlight.js/lib/languages/python'),
      import('highlight.js/lib/languages/sql'),
      import('highlight.js/lib/languages/typescript'),
      import('highlight.js/lib/languages/yaml'),
    ]).then(([core, bash, go, javascript, json, python, sql, typescript, yaml]) => {
      const hljs = core.default
      hljs.registerLanguage('bash', bash.default)
      hljs.registerLanguage('go', go.default)
      hljs.registerLanguage('javascript', javascript.default)
      hljs.registerLanguage('json', json.default)
      hljs.registerLanguage('python', python.default)
      hljs.registerLanguage('sql', sql.default)
      hljs.registerLanguage('typescript', typescript.default)
      hljs.registerLanguage('yaml', yaml.default)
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

// 复制按钮的反馈文案停留时间
const COPY_FEEDBACK_MS = 1600

/**
 * 复制一段文本。
 * navigator.clipboard 只在 HTTPS / localhost 可用, 内网 http 部署时
 * 退回 textarea + execCommand。
 */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    }
    catch {
      // 权限被拒 / 页面失焦, 继续走兜底
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  }
  catch {
    ok = false
  }
  area.remove()
  return ok
}

/** 从 <code class="language-go hljs ..."> 里取语言名 */
function codeLanguage(code) {
  const match = /(?:^|\s)language-([\w+#-]+)/.exec(code.className)
  return match ? match[1] : ''
}

/**
 * 给每个代码块包一层定位容器, 挂上语言标签和复制按钮。
 * 重复调用 (比如文内跳转后重新高亮) 不会重复添加。
 */
export function decorateCodeBlocks(root) {
  if (!root?.querySelectorAll) {
    return
  }
  root.querySelectorAll('pre').forEach((pre) => {
    const code = pre.querySelector('code')
    // 没有 code 的 pre 是普通预排版文本, 复制按钮对它也有用,
    // 但语言标签没有意义; 这里统一处理, 语言为空就不显示标签
    if (pre.parentElement?.classList.contains('code-block')) {
      return
    }

    const wrapper = document.createElement('div')
    wrapper.className = 'code-block'
    pre.parentNode.insertBefore(wrapper, pre)
    wrapper.appendChild(pre)

    const language = code ? codeLanguage(code) : ''
    if (language) {
      const label = document.createElement('span')
      label.className = 'code-lang'
      label.setAttribute('aria-hidden', 'true')
      label.textContent = language
      wrapper.appendChild(label)
    }

    // 长行代码在手机上要横向拖才能看全; 换行开关按块生效, 点一下即时切换
    const wrap = document.createElement('button')
    wrap.type = 'button'
    wrap.className = 'code-wrap'
    wrap.textContent = '换行'
    wrap.setAttribute('aria-label', '切换代码自动换行')
    wrap.setAttribute('aria-pressed', 'false')
    wrap.addEventListener('click', () => {
      const wrapped = wrapper.classList.toggle('is-wrapped')
      wrap.setAttribute('aria-pressed', String(wrapped))
      wrap.textContent = wrapped ? '不换行' : '换行'
    })
    wrapper.appendChild(wrap)

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'code-copy'
    button.textContent = '复制'
    button.setAttribute('aria-label', '复制代码')
    let timer = null
    button.addEventListener('click', async () => {
      const ok = await copyText(pre.textContent ?? '')
      button.textContent = ok ? '已复制' : '复制失败'
      button.dataset.copied = ok ? 'true' : 'false'
      clearTimeout(timer)
      timer = setTimeout(() => {
        button.textContent = '复制'
        delete button.dataset.copied
      }, COPY_FEEDBACK_MS)
    })
    wrapper.appendChild(button)
  })
}

/**
 * 给正文里的代码块加高亮和复制按钮; 没有代码块时什么都不加载。
 * @param {ParentNode | null | undefined} root
 */
export function highlightCodeBlocks(root) {
  if (!hasCodeBlock(root)) {
    return Promise.resolve()
  }
  return loadHljs()
    .then((hljs) => {
      root.querySelectorAll('pre code').forEach(el => hljs.highlightElement(el))
    })
    .finally(() => decorateCodeBlocks(root))
}
