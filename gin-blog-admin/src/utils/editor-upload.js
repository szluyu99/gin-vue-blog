import { apiUrl, convertImgUrl } from './index'
import { IMAGE_TOO_LARGE_TEXT, imageTooLarge, uploadErrorText } from './upload-limit'

/**
 * md-editor-v3 的 onUploadImg: 选图 / 粘贴 / 拖入的图片逐个传到 /api/upload, 再插入站内地址
 *
 * 写文章和「关于我」共用。登录态在 HttpOnly cookie 里, 所以用 credentials: 'include'。
 * 多张图用 allSettled 并发上传: 一张失败不能把已经传成功的几张一起丢掉,
 * 否则用户在编辑器里看不到任何图片, 而那几张其实已经存在服务器上了。
 */
export async function uploadEditorImages(files, callback) {
  // 演示站没有后端, 上传走原生 fetch 也拦不到; 直接说清楚, 别让用户看到失败提示
  if (import.meta.env.VITE_USE_MOCK === 'true') {
    window.$message?.info('演示站不支持上传图片')
    callback([])
    return
  }
  if (files.some(imageTooLarge)) {
    window.$message?.error(IMAGE_TOO_LARGE_TEXT)
    callback([])
    return
  }
  const results = await Promise.allSettled(files.map(async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const resp = await fetch(apiUrl('/upload'), {
      method: 'POST',
      body: formData,
      credentials: 'include',
    })
    // 413 等网关错误回来的是 HTML, resp.json() 会抛「Unexpected token <」, 别把它弹给用户
    const data = await resp.json().catch(() => null)
    const errText = uploadErrorText(resp.status, data)
    if (errText) {
      throw new Error(errText)
    }
    return convertImgUrl(data.data)
  }))

  const urls = []
  const errors = []
  for (const result of results) {
    if (result.status === 'fulfilled') {
      urls.push(result.value)
    }
    else {
      errors.push(result.reason)
    }
  }
  if (errors.length) {
    console.error(errors[0])
  }

  // 全部失败时沿用第一张的错误提示, 部分失败时说明成功了几张
  if (errors.length === results.length) {
    window.$message?.error(errors[0]?.message || '图片上传失败')
    callback([])
    return
  }
  if (errors.length) {
    const text = errors[0]?.message || '上传失败'
    window.$message?.error(`已插入 ${urls.length} 张图片，${errors.length} 张上传失败：${text}`)
  }
  callback(urls)
}
