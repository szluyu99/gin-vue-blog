import { ref } from 'vue'

import { findZoomableImage } from '@/utils/article-content'

/*
正文图片点击 / 键盘放大的接线

图片的可聚焦属性由 enhanceContentImagesInHtml 在渲染前补好, 这里负责在正文容器
上做事件委托: 点图片或聚焦后按回车/空格时调 ContentImageZoom 的原图层。
两个页面(文章详情、关于我)共用, 避免各自写一遍 keydown 细节。
*/
export function useContentImageZoom() {
  const imageZoom = ref(null)

  function openImage(img) {
    if (!img) {
      return
    }
    // data-original 是缩略图对应的原图; 外链图没有这个属性, 用实际地址
    imageZoom.value?.show(
      img.dataset.original || img.currentSrc || img.getAttribute('src'),
      img.getAttribute('alt') ?? '',
    )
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
