import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import FeaturedCard from './FeaturedCard.vue'

const article = {
  id: 2,
  title: '第二篇',
  content: '摘要内容',
  img: 'public/uploaded/b.png',
  created_at: '2026-09-02T00:00:00Z',
  category_id: 1,
  category: { id: 1, name: '后端' },
  tags: [{ id: 1, name: 'Go' }],
}

function mountCard(props = {}) {
  return mount(FeaturedCard, {
    props: { article, ...props },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('首页两栏封面卡', () => {
  it('渲染封面、标题、分类与标签, 链接指向详情页', () => {
    const wrapper = mountCard()

    expect(wrapper.text()).toContain('第二篇')
    expect(wrapper.text()).toContain('后端')
    expect(wrapper.text()).toContain('#Go')
    expect(wrapper.find('a').attributes('href')).toBe('/article/2')
  })

  it('封面不拉伸并懒加载, 摘要限制两行', () => {
    const wrapper = mountCard()
    const img = wrapper.find('img')

    expect(img.classes()).toContain('object-cover')
    expect(img.attributes('alt')).toBe('第二篇')
    expect(img.attributes('loading')).toBe('lazy')
    expect(wrapper.find('p').classes()).toContain('ell-2')
  })

  // 首页卡片按位置错峰入场, 新文章追加时不重播整页
  it('入场错峰使用传入的序号', () => {
    expect(mountCard({ idx: 2 }).find('article').attributes('style')).toContain('--i: 2')
  })
})
