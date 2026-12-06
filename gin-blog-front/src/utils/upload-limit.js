// 和后端 handle_upload.go 的 maxUploadSize 一致; nginx 的 client_max_body_size 是 12M
export const MAX_IMAGE_MB = 10
export const MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024

export const IMAGE_TOO_LARGE_TEXT = `图片不能超过 ${MAX_IMAGE_MB}MB`

/**
 * 选完图先在浏览器里看大小: 以前几十 MB 的图要整个传完才被拒,
 * 超过 nginx 上限时回来的是 413 HTML 页, 只能提示一句笼统的「上传失败」
 * @param {{ size: number } | null | undefined} file
 */
export function imageTooLarge(file) {
  return (file?.size ?? 0) > MAX_IMAGE_BYTES
}

/**
 * 上传接口的响应转成提示文案: 413 是 nginx 挡下的, 响应体不是 JSON
 * @param {number} status HTTP 状态码
 * @param {any} json 解析出的响应体, 解析失败传 null
 * @returns {string} 出错时的提示, 成功返回空串
 */
export function uploadErrorText(status, json) {
  if (status === 413) {
    return IMAGE_TOO_LARGE_TEXT
  }
  if (json?.code === 0) {
    return ''
  }
  return json?.message || '图片上传失败'
}
