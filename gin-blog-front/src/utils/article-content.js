/**
 * 正文图片懒加载
 *
 * 文章正文是 v-html 渲染出来的, 里面有多少图、多大都由作者决定。
 * 浏览器默认会立刻加载所有 <img>, 长文里的图会把带宽和 LCP 都拖垮。
 * 这里在渲染后统一补上 loading="lazy" 与 decoding="async";
 * 作者显式写了 loading 的图保持原样, 尊重作者的选择。
 *
 * @param {ParentNode | null} root 正文容器, 传 null 直接返回 0
 * @returns {number} 这次标记的图片数量
 */
export function lazyLoadImages(root) {
  if (!root) {
    return 0
  }

  let count = 0
  root.querySelectorAll('img').forEach((img) => {
    if (!img.hasAttribute('loading')) {
      img.setAttribute('loading', 'lazy')
      count++
    }
    if (!img.hasAttribute('decoding')) {
      img.setAttribute('decoding', 'async')
    }
  })
  return count
}
