import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import USpin from './USpin.vue'

describe('加载圈', () => {
  // 轨道原来写死 border-gray-300, 深色主题下是一圈比背景亮很多的浅灰;
  // 动态拼的 `border-${thickness}` UnoCSS 也扫不到, 厚度全靠 inline style
  it('轨道跟随主题线色, 厚度按参数生效', () => {
    const wrapper = mount(USpin, { props: { thickness: 6 } })
    const ring = wrapper.find('[class*="animate-spin"]')

    expect(ring.classes()).toContain('border-line')
    expect(ring.classes()).not.toContain('border-gray-300')
    expect(ring.attributes('style')).toContain('border-width: 6px')
  })
})
