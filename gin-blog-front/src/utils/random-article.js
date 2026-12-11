import api from '@/api'

/*
「随便逛逛」: 后端只返回一篇随机公开文章的 id, 前台走正常详情页。
侧边工具条和首页底部的入口共用这段逻辑, 空站时给一句提示而不是跳到 404。
*/
export async function openRandomArticle(router) {
  try {
    const resp = await api.getRandomArticle()
    const id = resp?.data?.id
    if (!id) {
      window.$message?.info('还没有公开文章')
      return false
    }
    router.push(`/article/${id}`)
    return true
  }
  catch (err) {
    // 请求错误拦截器已经提示过, 这里只避免未捕获的 rejection
    console.error(err)
    return false
  }
}
