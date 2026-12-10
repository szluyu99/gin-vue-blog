import { ref } from 'vue'

import { findZoomableImage } from '@/utils/article-content'

/*
正文图片点击 / 键盘放大的接线

图片的可聚焦属性由 enhanceContentImagesInHtml 在渲染前补好, 这里负责在正文容器
上做事件委托: 点图片或聚焦后按回车/空格时调 ContentImageZoom 的原图层。
两个页面(文章详情、关于我)共用, 避免各自写一遍 keydown 细节。

正文里通常不止一张图: 打开时把同一个正文容器里的图片一起交给放大层,
左右方向键 / 箭头按钮可以直接翻下一张, 不用关掉再点。
*/
export function useContentImageZoom() {
  const imageZoom = ref(null)

  // 取原图地址: data-original 是缩略图对应的原图; 外链图没有这个属性, 用实际地址
  function imageSource(img) {
    return img.dataset.original || img.currentSrc || img.getAttribute('src')
  }

  function openImage(img) {
    if (!img) {
      return
    }
    const root = img.closest('.article-content')
    const nodes = root ? [...root.querySelectorAll('img.content-img-zoom')] : [img]
    const index = Math.max(nodes.indexOf(img), 0)
    // preview 是正文里已经渲染 / 缓存过的缩略图, 放大层先显示它, 原图到了再替换
    const gallery = nodes.map(node => ({
      src: imageSource(node),
      alt: node.getAttribute('alt') ?? '',
      preview: node.currentSrc || node.getAttribute('src') || '',
    }))
    imageZoom.value?.show(gallery[index].src, gallery[index].alt, gallery, index)
  }

  function handleContentClick(event) {
    openImage(findZoomableImage(event.target))
  }

  function handleContentKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }
    const img = findZoomableImage(event.target)
    if (!img) {
      return
    }
    // 空格默认会滚动页面, 回车在部分浏览器里也会触发链接
    event.preventDefault()
    openImage(img)
  }

  return { imageZoom, handleContentClick, handleContentKeydown }
}
