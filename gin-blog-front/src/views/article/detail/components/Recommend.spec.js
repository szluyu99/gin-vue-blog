import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'

import Recommend from './Recommend.vue'

const articles = [
  { id: 1, title: '推荐一', img: 'a.png', created_at: '2026-09-01T00:00:00Z' },
  { id: 2, title: '推荐二', img: 'b.png', created_at: '2026-09-02T00:00:00Z' },
]

function mountList() {
  return mount(Recommend, {
    props: { recommendList: articles },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('相关推荐', () => {
  beforeEach(() => clearReadHistory())

  it('读过的推荐标已读', () => {
    recordReadHistory({ id: 2, title: '推荐二' })
    const cards = mountList().findAll('[data-read-badge], .col-span-12')

    // 两张卡片都有标, 只有读过的那张出现「已读」
    expect(cards[0].text()).not.toContain('已读')
    expect(cards[1].text()).toContain('已读')
  })
})
