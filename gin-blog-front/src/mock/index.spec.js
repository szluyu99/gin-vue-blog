// mock 适配器的数据一致性: 演示站的铃铛和通知页都从这里取数,
// 字段对不上时点进去会落到不存在的内容上
import { describe, expect, it } from 'vitest'

import { notificationTarget } from '@/utils'
import { comments, commentUsers } from './data.js'
import { mockAdapter } from './index.js'

function get(path, params = {}) {
  return mockAdapter({ method: 'get', url: path, baseURL: '/api', params })
}

// 复用同一个 adapter 实例: 断言的几条通知来自同一份运行期数据
async function getNotifications() {
  const resp = await get('/front/notification/list')
  return resp.data.data.page_data
}

describe('mock 站内通知', () => {
  it('每条都指向真实存在的评论, 发起人 / 正文 / 文章 id 对得上', async () => {
    const list = await getNotifications()
    expect(list).toHaveLength(3)

    for (const item of list) {
      const comment = comments.find(c => c.id === item.comment_id)
      expect(comment, `通知 ${item.id} 引用了不存在的评论`).toBeTruthy()
      expect(item.from_user_id).toBe(comment.user_id)
      expect(item.content).toBe(comment.content)
      expect(item.from_nickname).toBe(commentUsers[comment.user_id].nickname)

      if (item.type === 2) {
        // 文章收到评论: article_id 就是评论的主题, 标题由文章表现查
        expect(item.article_id).toBe(comment.topic_id)
        expect(item.article_title).not.toBe('')
      }
      else {
        // 说说收到评论: article_id 是说说 id, 不能挂上同 id 的文章标题
        expect(item.article_title).toBe('')
      }
    }
  })

  it('跳转地址落在对应的文章 / 说说上', async () => {
    const list = await getNotifications()

    expect(notificationTarget(list[0])).toBe('/article/1?comment=1')
    expect(notificationTarget(list[1])).toBe('/talk/1?comment=5')
    expect(notificationTarget(list[2])).toBe('/article/3?comment=3')
  })
})
