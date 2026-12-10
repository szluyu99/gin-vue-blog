/*
图片加载淡入: 图片解码完成前先保持透明, 避免低带宽下先闪一块空白再“跳”出图片。

- 图片已在缓存里时直接标记完成, 不会有一瞬间的透明闪烁
- 加载失败也标记完成: 全局的图片兜底会把 src 换成占位图, 兜底图同样要显示
*/
export const vFadeImage = {
  mounted(el) {
    if (!el || el.tagName !== 'IMG') {
      return
    }
    el.classList.add('img-fade')
    if (el.complete && el.naturalWidth > 0) {
      el.classList.add('img-fade-loaded')
      return
    }
    const done = () => el.classList.add('img-fade-loaded')
    el.addEventListener('load', done, { once: true })
    el.addEventListener('error', done, { once: true })
  },
}
