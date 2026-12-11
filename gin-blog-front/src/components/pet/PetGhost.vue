<script setup>
/*
小幽灵皮肤: 和看板娘 / 小猫同一套 mood(idle / happy / sleepy), 纯 SVG。
- idle: 轻轻上下浮, 会眨眼
- happy: 眯眼笑, 冒爱心和小星星
- sleepy: 闭眼打盹, 冒 Zz
颜色跟着皮肤自己走, 不依赖站点主题; 尾巴 / 呼吸的位移只改 transform。
*/
defineProps({
  mood: { type: String, default: 'idle' },
})

const BODY = 'url(#pet-ghost-body)'
const HAND = '#e4e0ff'
const INK = '#3b3663'
</script>

<template>
  <svg viewBox="0 0 160 200" class="pet-ghost" :data-mood="mood" aria-hidden="true">
    <defs>
      <linearGradient id="pet-ghost-body" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f7f5ff" />
        <stop offset="100%" stop-color="#cfc8ff" />
      </linearGradient>
    </defs>

    <ellipse cx="80" cy="194" rx="38" ry="5" fill="#000" opacity=".08" />

    <g class="pet-bob">
      <!-- 小短手 -->
      <ellipse cx="34" cy="132" rx="8" ry="10" :fill="HAND" />
      <ellipse cx="126" cy="132" rx="8" ry="10" :fill="HAND" />

      <!-- 身体: 圆顶 + 波浪下摆 -->
      <path
        d="M36 168 L36 92 Q36 30 80 30 Q124 30 124 92 L124 168
           Q116 158 108 168 Q100 158 92 168 Q84 158 76 168
           Q68 158 60 168 Q52 158 44 168 Q40 163 36 168 Z"
        :fill="BODY"
      />
      <!-- 头顶的一点柔光 -->
      <ellipse cx="62" cy="66" rx="16" ry="10" fill="#fff" opacity=".55" />

      <!-- 眼睛 -->
      <g v-if="mood === 'happy'" data-eyes="happy">
        <path d="M54 96 Q62 86 70 96" :stroke="INK" stroke-width="3.2" fill="none" stroke-linecap="round" />
        <path d="M90 96 Q98 86 106 96" :stroke="INK" stroke-width="3.2" fill="none" stroke-linecap="round" />
      </g>
      <g v-else-if="mood === 'sleepy'" data-eyes="sleepy">
        <path d="M55 94 Q62 99 69 94" :stroke="INK" stroke-width="3" fill="none" stroke-linecap="round" />
        <path d="M91 94 Q98 99 105 94" :stroke="INK" stroke-width="3" fill="none" stroke-linecap="round" />
      </g>
      <g v-else class="pet-blink" data-eyes="idle">
        <ellipse cx="62" cy="94" rx="6.5" ry="8.5" :fill="INK" />
        <circle cx="60" cy="91" r="2.4" fill="#fff" />
        <ellipse cx="98" cy="94" rx="6.5" ry="8.5" :fill="INK" />
        <circle cx="96" cy="91" r="2.4" fill="#fff" />
      </g>

      <!-- 腮红 + 嘴 -->
      <ellipse cx="50" cy="108" rx="6" ry="3.5" fill="#f59aa8" opacity=".35" />
      <ellipse cx="110" cy="108" rx="6" ry="3.5" fill="#f59aa8" opacity=".35" />
      <path v-if="mood === 'happy'" d="M74 108 Q80 118 86 108 Z" fill="#8b83c9" />
      <path
        v-else
        d="M80 108 Q76 113 72 110 M80 108 Q84 113 88 110"
        :stroke="INK" stroke-width="2" fill="none" stroke-linecap="round"
      />
    </g>

    <!-- 心情特效 -->
    <g v-if="mood === 'happy'" class="pet-float" fill="#f07a8c">
      <path d="M30 56 c-3-5 -10-2 -6 3 l6 6 6-6 c4-5 -3-8 -6-3z" />
      <path d="M126 50 c-2-3.5 -7-1.5 -4.2 2 l4.2 4.2 4.2-4.2 c2.8-3.5 -2.2-5.5 -4.2-2z" opacity=".8" />
      <path d="M118 34 l1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6-4 -4-1.6 4-1.6z" fill="#f7c9d0" opacity=".9" />
    </g>
    <!-- Z 用实心路径, 不用 SVG <text>: 读屏会把文字算进按钮可见文本 -->
    <g v-else-if="mood === 'sleepy'" class="pet-float" fill="#8b83c9">
      <path d="M116 40h10v2h-6.8l6.8 7v2h-10v-2h6.8l-6.8-7z" />
      <path d="M131 26h6v1.6h-4l4 4.4v1.6h-6v-1.6h4l-4-4.4z" />
    </g>
  </svg>
</template>

<style scoped>
.pet-ghost {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.pet-bob,
.pet-blink,
.pet-float {
  transform-box: fill-box;
}

.pet-bob {
  transform-origin: 50% 100%;
  animation: pet-ghost-bob 3.6s ease-in-out infinite;
}

.pet-blink {
  transform-origin: 50% 50%;
  animation: pet-blink 5.4s infinite;
}

.pet-float {
  animation: pet-float 1.7s ease-in-out infinite;
}

@keyframes pet-ghost-bob {
  0%,
  100% {
    transform: translateY(0);
  }

  50% {
    transform: translateY(-5px);
  }
}

@keyframes pet-blink {
  0%,
  93%,
  100% {
    transform: scaleY(1);
  }

  96% {
    transform: scaleY(0.1);
  }
}

@keyframes pet-float {
  0%,
  100% {
    transform: translateY(0);
    opacity: 1;
  }

  50% {
    transform: translateY(-4px);
    opacity: 0.75;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pet-bob,
  .pet-blink,
  .pet-float {
    animation: none;
  }
}
</style>
