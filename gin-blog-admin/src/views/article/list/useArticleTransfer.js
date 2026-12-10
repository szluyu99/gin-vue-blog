import { ref } from 'vue'

import { useAuthStore } from '@/store'
import { apiUrl, downloadBlob, parseJson } from '@/utils'
import { sessionEpoch } from '@/utils/session'

// 和后端 maxImportSize / maxWordPressSize 一致
const MAX_MARKDOWN_MB = 5
const MAX_WXR_MB = 20
const IMPORT_TOO_LARGE_TEXT = `文件太大：Markdown 最大 ${MAX_MARKDOWN_MB}MB，WordPress 导出最大 ${MAX_WXR_MB}MB`

// 导出/导入走的是后端文件接口, mock 适配器只拦 axios, 演示站上点下去
// 会直接打到静态站返回 404。提前说清楚比让用户看到「导出失败」更好
const isDemoMode = () => import.meta.env.VITE_USE_MOCK === 'true'

/**
 * 文章导出 / 导入
 *
 * 两条路径都绕过了 axios 拦截器 (zip 是二进制、导入是 NUpload 直传), 所以
 * 登录过期、网关错误这些处理要在这里自己补。成功后统一 refresh 列表。
 *
 * @param {object} deps
 * @param {() => void} deps.refresh 重新拉当前页
 */
export function useArticleTransfer({ refresh }) {
  const authStore = useAuthStore()
  const exporting = ref(false)

  // 导出文章: 后端把选中的文章打成一个 zip, 避免一次触发几十个下载被浏览器拦截
  async function exportArticles(ids) {
    if (!ids?.length) {
      $message?.info('请选择要导出的数据')
      return
    }
    if (isDemoMode()) {
      $message?.info('演示站没有后端，导出功能不可用')
      return
    }
    if (exporting.value) {
      return
    }
    exporting.value = true
    // 和 axios 拦截器一样记下请求属于哪个会话: 旧账号的 1210 晚回来不能
    // 把已经重新登录的新会话踢下线
    const epoch = sessionEpoch.value
    try {
      // zip 是二进制响应, 不能走 axios 拦截器(它按 JSON 解析业务码), 这里直接用 fetch
      const resp = await fetch(apiUrl('/article/export'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ids),
      })
      // 后端业务错误也是 HTTP 200 + JSON(比如登录过期、选中的文章已被删光),
      // 只看 resp.ok 会把报错内容存成假的 zip, 用户点开才发现坏了
      const contentType = resp.headers.get('Content-Type') ?? ''
      if (!resp.ok || !contentType.includes('application/zip')) {
        const body = await resp.json().catch(() => null)
        // 导出走原生 fetch, 绕过了 http 拦截器: 登录过期这类业务码要在这里补上强制下线
        if (epoch === sessionEpoch.value
          && [1201, 1202, 1203, 1204, 1207, 1209, 1210].includes(body?.code)) {
          authStore.forceOffline()
        }
        throw new Error(body?.message || `导出失败 (${resp.status})`)
      }
      const disposition = resp.headers.get('Content-Disposition') ?? ''
      const fileName = disposition.match(/filename="?([^";]+)"?/)?.[1] || 'articles.zip'
      downloadBlob(await resp.blob(), fileName)
      // 选中的文章可能已经被别人删了: 用后端给的实际篇数, 别按选中数报成功
      const exported = Number(resp.headers.get('X-Exported-Count')) || ids.length
      if (exported < ids.length) {
        $message?.warning(`已导出 ${exported} 篇文章，${ids.length - exported} 篇已不存在`)
      }
      else {
        $message?.success(`已导出 ${exported} 篇文章`)
      }
    }
    catch (err) {
      console.error(err)
      $message?.error(err?.message || '导出失败, 请稍后重试')
    }
    finally {
      exporting.value = false
    }
  }

  // 文件上传前检查类型和大小
  function beforeUpload(data) {
    if (isDemoMode()) {
      $message.info('演示站没有后端，导入功能不可用')
      return false
    }
    // 后端同时接受 .md / .markdown / WordPress 导出的 .xml
    const name = data.file.name.toLowerCase()
    if (!name.endsWith('.md') && !name.endsWith('.markdown') && !name.endsWith('.xml')) {
      $message.error('只能上传 .md / .markdown / WordPress 导出的 .xml 文件')
      return false
    }
    const limitMB = name.endsWith('.xml') ? MAX_WXR_MB : MAX_MARKDOWN_MB
    if ((data.file.file?.size ?? 0) > limitMB * 1024 * 1024) {
      $message.error(IMPORT_TOO_LARGE_TEXT)
      return false
    }
    return true
  }

  // 文件上传后的操作
  function afterUpload({ event }) {
    // 网关拦截或鉴权失败时响应不是 JSON, 不能直接 JSON.parse
    const res = parseJson(event?.target?.response)
    if (res?.code === 0) {
      refresh()
      // WordPress 导出会返回 { imported, skipped, failed }, 单篇 Markdown 返回文章对象
      const data = res.data ?? {}
      if (typeof data.imported === 'number') {
        $message.success(`导入 ${data.imported} 篇，跳过 ${data.skipped} 篇${data.failed ? `，失败 ${data.failed} 篇` : ''}`)
      }
      else {
        $message.success('文章导入成功！')
      }
    }
    else {
      $message.error(res?.message || '文章导入失败！')
    }
  }

  // NUpload 对非 2xx / 网络错误只触发 error, 不触发 finish:
  // 原来没绑这个事件, 导入超时、413、502 都是静默失败, 文件直接丢了
  function afterUploadError({ event }) {
    const status = event?.target?.status
    if (status === 413) {
      // Nginx 挡下的超大文件, 响应是 HTML
      $message.error(IMPORT_TOO_LARGE_TEXT)
      return
    }
    const res = parseJson(event?.target?.response)
    $message.error(res?.message || '文章导入失败，请稍后重试')
  }

  return {
    exporting,
    exportArticles,
    beforeUpload,
    afterUpload,
    afterUploadError,
  }
}
