import { apiUrl, convertImgUrl } from './index'
import { IMAGE_TOO_LARGE_TEXT, imageTooLarge, uploadErrorText } from './upload-limit'

/**
 * md-editor-v3 的 onUploadImg: 选图 / 粘贴 / 拖入的图片逐个传到 /api/upload, 再插入站内地址
 *
 * 写文章和「关于我」共用。登录态在 HttpOnly cookie 里, 所以用 credentials: 'include'。
 * 任意一张失败就整体提示并插入空列表, 不留半截 markdown。
 */
export async function uploadEditorImages(files, callback) {
  if (files.some(imageTooLarge)) {
    window.$message?.error(IMAGE_TOO_LARGE_TEXT)
    callback([])
    return
  }
  try {
    const urls = await Promise.all(files.map(async (file) => {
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
    callback(urls)
  }
  catch (err) {
    console.error(err)
    window.$message?.error(err.message || '图片上传失败')
    callback([])
  }
}
