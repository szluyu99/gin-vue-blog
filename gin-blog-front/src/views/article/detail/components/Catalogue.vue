<script setup>
import { useWindowScroll, watchThrottled } from '@vueuse/core'
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { copyText } from '@/utils/clipboard'
import { scrollBehavior } from '@/utils/motion'
import { keepChildVisible } from '@/utils/scroll-child'

const { previewRef } = defineProps({
  previewRef: { type: Object, required: true },
  // 放在手机端抽屉里时, 标题由抽屉自己给, 目录不再重复一个
  hideHeader: { type: Boolean, default: false },
})

// 点了某一节: 手机端抽屉需要据此关闭自己
const emit = defineEmits(['navigate'])

onMounted(() => {
  buildAnchors()
  scrollToHashOnMount()
})

const selectAnchor = ref('')
const anchors = ref([])
const cardRef = ref(null)

// 宽屏下目录最多 60vh、自己滚动: 正文滚到下一节时把高亮项拉回可视区,
// 否则读到后半篇, 目录里的当前项已经滚出卡片、看不见了
watch(selectAnchor, async (id) => {
  await nextTick()
  const card = cardRef.value
  if (!card || !id) {
    return
  }
  const link = Array.from(card.querySelectorAll('[data-anchor-id]'))
    .find(el => el.dataset.anchorId === id)
  keepChildVisible(card, link)
})

// 标题里的「#」锚点是我们自己加的, 算名字时要排除;
// 宽屏侧栏和手机抽屉会先后解析同一份正文, 第二次不能把 # 读进目录
function headingText(el) {
  const clone = el.cloneNode(true)
  clone.querySelectorAll('.heading-anchor').forEach(a => a.remove())
  return clone.textContent.trim()
}

// 正文还没渲染出来时 previewRef 可能是 null, 直接 querySelectorAll 会抛
// 空标题(markdown 里写了 ## 但没写文字)不进目录, 否则目录里会多出一行空白
const headings = previewRef
  ? Array.from(previewRef.querySelectorAll('h1,h2,h3,h4,h5,h6')).filter(t => !!headingText(t))
  : []

function buildAnchors() {
  // 用于确认层级
  const hTags = Array.from(new Set(headings.map(t => t.tagName))).sort()

  let count = 0 // 解决重名问题
  for (let i = 0; i < headings.length; i++) {
    const anchor = headingText(headings[i])
    // 手动构造 id, 在后面加上序号防止重名
    headings[i].id = `${anchor}-${count++}`
    anchors.value.push({
      id: headings[i].id,
      name: anchor,
      indent: hTags.indexOf(headings[i].tagName),
    })
    appendHeadingAnchor(headings[i], headings[i].id, anchor)
  }
}

// hash 路由(静态演示站)下地址栏本身就是路由, 不能再塞标题 hash 进去
const supportsHashLink = import.meta.env.VITE_USE_HASH_ROUTER !== 'true'

/*
给标题加一个悬停才出现的「#」: 右键复制链接 / 点击复制整节地址,
分享到某一小节时不用让读者自己去翻目录。hash 路由下地址栏就是路由,
再塞 # 会坏, 这种情况不加。
*/
function appendHeadingAnchor(heading, id, name) {
  if (!supportsHashLink || heading.querySelector('.heading-anchor')) {
    return
  }
  const link = document.createElement('a')
  link.className = 'heading-anchor'
  link.href = anchorHash(id)
  link.textContent = '#'
  link.title = '复制本节链接'
  link.setAttribute('aria-label', `复制「${name}」的链接`)
  link.addEventListener('click', async (event) => {
    event.preventDefault()
    try {
      await copyText(`${window.location.href.split('#')[0]}${anchorHash(id)}`)
      window.$message?.success('本节链接已复制')
    }
    catch {
      window.$message?.info('请从地址栏复制链接')
    }
  })
  heading.appendChild(link)
}

// 目录项的地址: 标题 id 里可能有空格 / 中文, 编码后再放进 # 后面
function anchorHash(id) {
  return `#${encodeURIComponent(id)}`
}

function updateLocationHash(id) {
  if (!supportsHashLink) {
    return
  }
  try {
    // 用 replaceState 而不是改 location.hash: 后者会先让浏览器自己跳一次
    window.history.replaceState(window.history.state, '', anchorHash(id))
  }
  catch {
    // 隐私模式等环境可能不允许改地址, 定位本身仍然生效
  }
}

function scrollToAnchor(element, behavior) {
  window.scrollTo({ behavior, top: element.offsetTop - 40 })
}

// 正文顶部的封面 / 字体加载完之前, 标题还会被往下推一段; 稍后再对齐一次。
// 用户已经自己滚动了就不再抢滚动, 组件卸载时也撤掉。
let stopHashFollow = null

function handleClickAnchor(id) {
  const anchorElement = document.getElementById(id)
  // 正文被重新渲染过时可能找不到对应元素
  if (!anchorElement) {
    return
  }
  // 页面是带 #标题 打开的: 600ms 后还有一次布局对齐, 不取消的话
  // 会把刚点到别处的页面又拽回原来那一节
  stopHashFollow?.()
  stopHashFollow = null
  // 系统开了「减少动态效果」就不要长距离平滑滚动, 直接跳过去
  scrollToAnchor(anchorElement, scrollBehavior())
  // 地址跟着走: 复制地址就能分享到这一节, 刷新也停在这里
  updateLocationHash(id)
  setTimeout(() => selectAnchor.value = id, 600)
  emit('navigate', id)
}

// 正文顶部的封面 / 字体加载完之前, 标题还会被往下推一段; 稍后再对齐一次。
// 用户已经自己滚动了就不再抢滚动, 组件卸载时也撤掉。
function followHashLayout(id) {
  let cancelled = false
  const cancel = () => {
    cancelled = true
  }
  const cleanup = () => {
    window.removeEventListener('wheel', cancel)
    window.removeEventListener('touchstart', cancel)
    window.removeEventListener('keydown', cancel)
  }
  window.addEventListener('wheel', cancel, { once: true, passive: true })
  window.addEventListener('touchstart', cancel, { once: true, passive: true })
  window.addEventListener('keydown', cancel, { once: true })
  const timer = setTimeout(() => {
    const element = document.getElementById(id)
    cleanup()
    stopHashFollow = null
    if (!cancelled && element) {
      scrollToAnchor(element, 'auto')
    }
  }, 600)
  return () => {
    cancelled = true
    clearTimeout(timer)
    cleanup()
  }
}

// 打开别人分享的 #标题 链接: 正文和标题 id 都是运行时才生成的, 浏览器自己跳不过来
function scrollToHashOnMount() {
  if (!supportsHashLink || !window.location.hash) {
    return
  }
  let id = ''
  try {
    id = decodeURIComponent(window.location.hash.slice(1))
  }
  catch {
    return
  }
  const element = document.getElementById(id)
  if (!element) {
    return
  }
  // 首次定位不要动画, 否则打开页面会先停在顶部再滑下去
  scrollToAnchor(element, 'auto')
  selectAnchor.value = id
  stopHashFollow = followHashLayout(id)
}

onBeforeUnmount(() => {
  stopHashFollow?.()
  stopHashFollow = null
})

// 实现目录高亮当前的位置的标题
// 思路: 循环的方式将标题距离顶部距离与滚动条当前位置对比, 来确定高亮的标题
const { y } = useWindowScroll()
watchThrottled(y, () => {
  anchors.value.forEach((e) => {
    const value = headings.find(ee => ee.id === e.id)
    if (value && y.value >= value.offsetTop - 50) { // 控制距离标题多远才算该标题
      selectAnchor.value = value.id
    }
  })
}, { throttle: 200 })
</script>

<template>
  <Transition name="slide-fade" appear>
    <div ref="cardRef" class="card-view space-y-2" :class="{ 'catalogue-scroll': !hideHeader }">
      <div v-if="!hideHeader" class="flex items-center">
        <span class="i-fa-solid:list-ul" />
        <span class="ml-2">目录</span>
      </div>
      <ul>
        <li v-for="anchor of anchors" :key="anchor.id">
          <!-- 用 <a href="#..."> 而不是按钮: 中键 / 右键可以新开或复制到这一节,
               地址栏也会跟着更新 -->
          <a
            :href="supportsHashLink ? anchorHash(anchor.id) : undefined"
            :role="supportsHashLink ? undefined : 'button'"
            :tabindex="supportsHashLink ? undefined : 0"
            class="block w-full cursor-pointer border-l-4 border-transparent rounded py-1 text-left text-sm color-muted hover:bg-primary hover:bg-opacity-30"
            :class="anchor.id === selectAnchor && 'bg-primary text-on-primary border-l-accent'"
            :style="{ paddingLeft: `${5 + anchor.indent * 15}px` }"
            :aria-current="anchor.id === selectAnchor ? 'location' : undefined"
            :data-anchor-id="anchor.id"
            @click.prevent="handleClickAnchor(anchor.id)"
            @keydown.enter.prevent="supportsHashLink || handleClickAnchor(anchor.id)"
            @keydown.space.prevent="supportsHashLink || handleClickAnchor(anchor.id)"
          >
            {{ anchor.name }}
          </a>
        </li>
      </ul>
    </div>
  </Transition>
</template>

<style scoped>
/*
宽屏侧边栏里的目录: 标题多时卡片会跟着变长, 整个侧栏比屏幕还高,
底部的小节永远点不到。限制高度、让目录自己滚, 高亮项由脚本拉回可视区。
手机抽屉里不加 (hideHeader 时没有这个 class), 抽屉本身会滚。
*/
@media (min-width: 1024px) {
  .catalogue-scroll {
    max-height: 60vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
}
</style>
