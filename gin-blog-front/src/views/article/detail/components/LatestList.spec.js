import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'

import LatestList from './LatestList.vue'

const articles = [
  { id: 1, title: '第一篇', img: 'a.png', created_at: '2026-09-01T00:00:00Z' },
  { id: 2, title: '第二篇', img: 'b.png', created_at: '2026-09-02T00:00:00Z' },
]

function mountList() {
  return mount(LatestList, {
    props: { articleList: articles },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('侧栏最新文章', () => {
  beforeEach(() => clearReadHistory())

  it('读过的标已读, 没读过的不标', () => {
    recordReadHistory({ id: 1, title: '第一篇' })
    const items = mountList().findAll('li')

    expect(items[0].text()).toContain('已读')
    expect(items[1].text()).not.toContain('已读')
  })
})
