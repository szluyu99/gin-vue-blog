import { afterEach, describe, expect, it } from 'vitest'

import { focusFirstWithin, trapTabKey } from './focus-trap'

function makeContainer(html) {
  const div = document.createElement('div')
  div.innerHTML = html
  document.body.appendChild(div)
  return div
}

function pressTab(shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
  document.dispatchEvent(event)
  return event
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('焦点圈定', () => {
  it('focusFirstWithin 聚焦容器里的第一个可聚焦元素', () => {
    const box = makeContainer('<button id="a">a</button><button id="b">b</button>')
    focusFirstWithin(box)
    expect(document.activeElement.id).toBe('a')
  })

  it('最后一个元素上按 Tab 回到第一个', () => {
    const box = makeContainer('<button id="a">a</button><button id="b">b</button>')
    document.getElementById('b').focus()

    const event = pressTab()
    trapTabKey(event, box)

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('a')
  })

  it('第一个元素上按 Shift+Tab 跳到最后一个', () => {
    const box = makeContainer('<button id="a">a</button><button id="b">b</button>')
    document.getElementById('a').focus()

    const event = pressTab(true)
    trapTabKey(event, box)

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('b')
  })

  it('焦点在容器外时, Tab 拉回容器', () => {
    const outside = makeContainer('<button id="outside">out</button>')
    const box = makeContainer('<button id="a">a</button><button id="b">b</button>')
    document.getElementById('outside').focus()

    const event = pressTab()
    trapTabKey(event, box)

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('a')
    expect(outside.contains(document.activeElement)).toBe(false)
  })

  it('容器里没有可聚焦元素时聚焦容器本身', () => {
    const box = makeContainer('<p>没有按钮</p>')
    box.tabIndex = -1

    const event = pressTab()
    trapTabKey(event, box)

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(box)
  })
})
