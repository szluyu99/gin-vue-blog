import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import { clearReadHistory, recordReadHistory } from '@/composables/useReadHistory'

import LastNext from './LastNext.vue'

function mountNav(lastArticle = { id: 1, title: '上一篇' }, nextArticle = { id: 2, title: '下一篇' }) {
  return mount(LastNext, {
    props: { lastArticle, nextArticle },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
}

describe('上一篇和下一篇', () => {
  beforeEach(() => clearReadHistory())

  it('读过的上一篇 / 下一篇标出已读', () => {
    recordReadHistory({ id: 1, title: '上一篇' })
    recordReadHistory({ id: 2, title: '下一篇' })

    const links = mountNav().findAll('a')
    expect(links[0].text()).toContain('已读')
    expect(links[1].text()).toContain('已读')
  })

  it('没读过的不标', () => {
    const links = mountNav().findAll('a')
    expect(links[0].text()).not.toContain('已读')
    expect(links[1].text()).not.toContain('已读')
  })
})
