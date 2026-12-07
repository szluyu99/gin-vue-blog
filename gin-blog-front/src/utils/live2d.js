/*
Live2D 皮肤的加载器。

授权: Cubism Core 是 Live2D 的专有软件, 不能随仓库分发; 模型也各有授权。
所以两样都由站长自己放到服务器上(默认 /live2d/ 目录, 见 deploy/README.md),
这里只负责按地址加载。都在同源下, 前台 CSP 不用放开别的域名;
Cubism Core 5.1 在现有 CSP(不含 'wasm-unsafe-eval')下实测能正常加载渲染。

渲染用 pixi-live2d-display(MIT) + pixi.js v6, 体积不小, 全部动态 import:
只有选了 Live2D 皮肤并且桌宠没被收起时才会下载。
*/

export const LIVE2D_CORE_URL = '/live2d/live2dcubismcore.min.js'

let corePromise = null

// 只加载一次; 失败后清掉缓存, 下次还能重试
export function loadCubismCore(url = LIVE2D_CORE_URL) {
  if (window.Live2DCubismCore)
    return Promise.resolve()
  if (!corePromise) {
    corePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = url
      script.async = true
      script.onload = () => window.Live2DCubismCore ? resolve() : reject(new Error('Cubism Core 加载后没有找到运行时'))
      script.onerror = () => reject(new Error(`Cubism Core 加载失败: ${url}`))
      document.head.appendChild(script)
    }).catch((err) => {
      corePromise = null
      throw err
    })
  }
  return corePromise
}

/*
在 canvas 上建一个透明背景的 PIXI 应用并放进模型, 返回控制器。
模型按容器大小等比缩放, 脚底贴着画布底边居中。
*/
export async function mountLive2D(canvas, modelUrl, { width, height, still = false } = {}) {
  await loadCubismCore()

  const PIXI = await import('pixi.js')
  // 前台 CSP 不允许 eval, PIXI v6 的着色器同步默认用 new Function, 这里换成不用 eval 的实现
  const { install } = await import('@pixi/unsafe-eval')
  install(PIXI)
  const { Live2DModel } = await import('pixi-live2d-display/cubism4')
  Live2DModel.registerTicker(PIXI.Ticker)

  const app = new PIXI.Application({
    view: canvas,
    width,
    height,
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
  })

  let model
  try {
    // autoInteract: 视线跟随鼠标, 点到身体会触发模型自带的点击动作
    model = await Live2DModel.from(modelUrl, { autoInteract: true })
  }
  catch (err) {
    app.destroy(false)
    throw err
  }

  // PIXI 的 width / height 是乘过 scale 的显示尺寸, 缩放之前先记下模型的原始尺寸,
  // 之后按它算比例; 否则第二次缩放会在第一次的基础上再乘一次
  const naturalW = model.width
  const naturalH = model.height
  const fitScale = (w, h) => Math.min(w / naturalW, h / naturalH)

  model.scale.set(fitScale(width, height))
  model.anchor.set(0.5, 1)
  model.position.set(width / 2, height)
  app.stage.addChild(model)

  // 减少动效: 只画第一帧, 不再随时间动
  if (still) {
    model.autoUpdate = false
    model.update(16)
    app.ticker.stop()
    app.render()
  }

  // 后台改了大小时画布尺寸会变: 重新设渲染器大小并按新尺寸缩放模型, 不然会被拉扁
  function resize(nextWidth, nextHeight) {
    app.renderer.resize(nextWidth, nextHeight)
    model.scale.set(fitScale(nextWidth, nextHeight))
    model.position.set(nextWidth / 2, nextHeight)
    app.render()
  }

  return {
    // 模型没有对应的动作组时 motion 返回 false, 不报错
    play(group) {
      if (!still)
        model.motion(group)
    },
    resize,
    destroy() {
      app.destroy(false, { children: true })
    },
  }
}
