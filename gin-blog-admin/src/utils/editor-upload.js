import { convertImgUrl } from './index'

/**
 * md-editor-v3 的 onUploadImg: 选图 / 粘贴 / 拖入的图片逐个传到 /api/upload, 再插入站内地址
 *
 * 写文章和「关于我」共用。登录态在 HttpOnly cookie 里, 所以用 credentials: 'include'。
 * 任意一张失败就整体提示并插入空列表, 不留半截 markdown。
 */
export async function uploadEditorImages(files, callback) {
  try {
    const urls = await Promise.all(files.map(async (file) => {
      const formData = new FormData()
      formData.append('file', file)
      const resp = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
        credentials: 'include',
      })
      const data = await resp.json()
      if (data?.code !== 0) {
        throw new Error(data?.message || '图片上传失败')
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
