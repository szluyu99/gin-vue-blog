import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
PIXI 的 Container.width / height 返回的是「原始尺寸 × scale」。
这里用一个假模型复现这一点: resize 时如果拿缩放后的 width 去算, 比例会在上一次的基础上再乘一次。
*/
function fakeModel(naturalW, naturalH) {
  const scale = {
    x: 1,
    y: 1,
    set(v) {
      this.x = v
      this.y = v
    },
  }
  return {
    scale,
    anchor: { set: vi.fn() },
    position: {
      x: 0,
      y: 0,
      set(x, y) {
        this.x = x
        this.y = y
      },
    },
    get width() { return naturalW * scale.x },
    get height() { return naturalH * scale.y },
    motion: vi.fn(),
    update: vi.fn(),
  }
}

let model
vi.mock('pixi.js', () => ({
  Ticker: {},
  Application: class {
    constructor() {
      this.stage = { addChild: vi.fn() }
      this.renderer = { resize: vi.fn() }
      this.ticker = { stop: vi.fn() }
      this.render = vi.fn()
      this.destroy = vi.fn()
    }
  },
}))
vi.mock('@pixi/unsafe-eval', () => ({ install: vi.fn() }))
vi.mock('pixi-live2d-display/cubism4', () => ({
  Live2DModel: {
    registerTicker: vi.fn(),
    from: vi.fn(async () => model),
  },
}))

describe('模型缩放（Live2D）', () => {
  beforeEach(() => {
    window.Live2DCubismCore = {}
    model = fakeModel(1000, 2000)
  })
  afterEach(() => {
    delete window.Live2DCubismCore
  })

  it('按画布等比缩放, 改尺寸后按原始尺寸重新算, 不会越缩越大', async () => {
    const { mountLive2D } = await import('./live2d')
    const ctrl = await mountLive2D(document.createElement('canvas'), '/m.model3.json', { width: 160, height: 220 })

    // 160/1000 = 0.16, 220/2000 = 0.11, 取小的
    expect(model.scale.x).toBeCloseTo(0.11)
    expect(model.position).toMatchObject({ x: 80, y: 220 })

    ctrl.resize(200, 275)
    // 原始尺寸算: min(0.2, 0.1375) = 0.1375; 拿缩放后的宽高算会变成 ≈1.25
    expect(model.scale.x).toBeCloseTo(0.1375)
    expect(model.position).toMatchObject({ x: 100, y: 275 })

    ctrl.resize(160, 220)
    expect(model.scale.x).toBeCloseTo(0.11)
  })
})
