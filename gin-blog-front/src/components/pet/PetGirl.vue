<script setup>
/*
自绘皮肤: Q 版二次元小人, 纯 SVG, 不加载任何外部资源(前台 CSP 不用放宽)。
皮肤只负责「按 mood 画出来」, 什么时候换表情由 DeskPet 决定。
以后加 Live2D 皮肤时, 只要实现同样的 mood 属性即可。
*/
defineProps({
  mood: { type: String, default: 'idle' },
})

const HAIR = '#6b5b95'
const HAIR_D = '#54467a'
const SKIN = '#ffe6d8'
const DRESS = '#8fd3c1'
const DRESS_D = '#6bbca7'
</script>

<template>
  <svg viewBox="0 0 160 200" class="pet-girl" :data-mood="mood" aria-hidden="true">
    <ellipse cx="80" cy="194" rx="42" ry="5" fill="#000" opacity=".08" />
    <g class="pet-breathe">
      <!-- 双马尾 + 后发 -->
      <path d="M36 70 Q8 100 18 150 Q24 120 40 100 Z" :fill="HAIR_D" />
      <path d="M124 70 Q152 100 142 150 Q136 120 120 100 Z" :fill="HAIR_D" />
      <path d="M30 80 Q30 30 80 30 Q130 30 130 80 L132 128 Q80 140 28 128 Z" :fill="HAIR" />
      <!-- 猫耳发卡 -->
      <path d="M44 46 L40 18 L64 36 Z" :fill="HAIR" />
      <path d="M47 40 L45 26 L57 35 Z" fill="#f4b6c2" />
      <path d="M116 46 L120 18 L96 36 Z" :fill="HAIR" />
      <path d="M113 40 L115 26 L103 35 Z" fill="#f4b6c2" />
      <!-- 手臂: 开心时举起来 -->
      <template v-if="mood === 'happy'">
        <path d="M50 140 Q36 122 40 110" :stroke="SKIN" stroke-width="9" fill="none" stroke-linecap="round" />
        <path d="M110 140 Q124 122 120 110" :stroke="SKIN" stroke-width="9" fill="none" stroke-linecap="round" />
      </template>
      <template v-else>
        <path d="M52 138 Q44 152 50 164" :stroke="SKIN" stroke-width="9" fill="none" stroke-linecap="round" />
        <path d="M108 138 Q116 152 110 164" :stroke="SKIN" stroke-width="9" fill="none" stroke-linecap="round" />
      </template>
      <!-- 裙子 -->
      <path d="M58 128 L102 128 L116 184 Q80 192 44 184 Z" :fill="DRESS" />
      <path d="M58 128 L102 128 L106 144 Q80 150 54 144 Z" :fill="DRESS_D" />
      <path d="M68 128 L80 140 L92 128 Z" fill="#fff" />
      <path d="M74 137 L80 141 L86 137 L84 146 L80 143 L76 146 Z" fill="#f07a8c" />
      <rect x="62" y="184" width="10" height="8" rx="3" fill="#5a4a7a" />
      <rect x="88" y="184" width="10" height="8" rx="3" fill="#5a4a7a" />
      <!-- 脸 + 刘海 -->
      <ellipse cx="80" cy="84" rx="44" ry="41" :fill="SKIN" />
      <path d="M36 82 Q34 40 80 38 Q126 40 124 82 L116 66 L108 78 L100 60 L90 74 L80 56 L70 74 L60 60 L52 78 L44 66 Z" :fill="HAIR" />
      <path d="M58 46 Q70 42 76 48" stroke="#9a8ac4" stroke-width="3" fill="none" stroke-linecap="round" opacity=".7" />

      <!-- 眼睛 -->
      <g v-if="mood === 'happy'" data-eyes="happy">
        <path d="M53 89 Q62 77 71 89" stroke="#4a3b78" stroke-width="3.2" fill="none" stroke-linecap="round" />
        <path d="M89 89 Q98 77 107 89" stroke="#4a3b78" stroke-width="3.2" fill="none" stroke-linecap="round" />
      </g>
      <g v-else-if="mood === 'sleepy'" data-eyes="sleepy">
        <path d="M54 88 Q62 93 70 88" stroke="#4a3b78" stroke-width="3" fill="none" stroke-linecap="round" />
        <path d="M90 88 Q98 93 106 88" stroke="#4a3b78" stroke-width="3" fill="none" stroke-linecap="round" />
      </g>
      <g v-else class="pet-blink" data-eyes="idle">
        <ellipse cx="62" cy="86" rx="8" ry="10" fill="#4a3b78" />
        <ellipse cx="62" cy="88" rx="5.5" ry="7" fill="#7d6bc4" />
        <circle cx="59.5" cy="82.5" r="3" fill="#fff" />
        <circle cx="64.5" cy="91" r="1.4" fill="#fff" />
        <ellipse cx="98" cy="86" rx="8" ry="10" fill="#4a3b78" />
        <ellipse cx="98" cy="88" rx="5.5" ry="7" fill="#7d6bc4" />
        <circle cx="95.5" cy="82.5" r="3" fill="#fff" />
        <circle cx="100.5" cy="91" r="1.4" fill="#fff" />
      </g>

      <!-- 腮红 + 嘴 -->
      <ellipse cx="54" cy="100" rx="7" ry="4" fill="#f59aa8" opacity=".45" />
      <ellipse cx="106" cy="100" rx="7" ry="4" fill="#f59aa8" opacity=".45" />
      <path v-if="mood === 'happy'" d="M74 102 Q80 112 86 102 Z" fill="#e0707c" />
      <ellipse v-else-if="mood === 'sleepy'" cx="80" cy="105" rx="2.6" ry="3.2" fill="#c0606a" />
      <path v-else d="M76 104 Q80 107 84 104" stroke="#c0606a" stroke-width="2" fill="none" stroke-linecap="round" />
    </g>

    <!-- 心情特效 -->
    <g v-if="mood === 'happy'" class="pet-float" fill="#f07a8c">
      <path d="M128 52 c-3-5 -10-2 -6 3 l6 6 6-6 c4-5 -3-8 -6-3z" />
      <path d="M30 60 c-2-3.5 -7-1.5 -4.2 2 l4.2 4.2 4.2-4.2 c2.8-3.5 -2.2-5.5 -4.2-2z" opacity=".8" />
    </g>
    <!-- 睡眠的 Z 画成实心路径而不是 <text>: 屏幕阅读器会把 SVG 里的文字
         算成按钮的可见文本, 和 aria-label 对不上 (axe 的 label-content-name-mismatch) -->
    <g v-else-if="mood === 'sleepy'" class="pet-float" fill="#8a7cc0">
      <path d="M118 39h10v2h-6.8l6.8 7v2h-10v-2h6.8l-6.8-7z" />
      <path d="M132.5 27h6v1.6h-4l4 4.4v1.6h-6v-1.6h4l-4-4.4z" />
    </g>
  </svg>
</template>

<style scoped>
.pet-girl {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.pet-breathe,
.pet-blink,
.pet-float {
  transform-box: fill-box;
}

.pet-breathe {
  transform-origin: 50% 100%;
  animation: pet-breathe 3.2s ease-in-out infinite;
}

.pet-blink {
  transform-origin: 50% 50%;
  animation: pet-blink 4.5s infinite;
}

.pet-float {
  animation: pet-float 1.6s ease-in-out infinite;
}

@keyframes pet-breathe {
  0%, 100% { transform: scaleY(1); }
  50% { transform: scaleY(0.985); }
}

@keyframes pet-blink {
  0%, 92%, 100% { transform: scaleY(1); }
  95% { transform: scaleY(0.1); }
}

@keyframes pet-float {
  0%, 100% { transform: translateY(0); opacity: 1; }
  50% { transform: translateY(-4px); opacity: 0.75; }
}

@media (prefers-reduced-motion: reduce) {
  .pet-breathe,
  .pet-blink,
  .pet-float {
    animation: none;
  }
}
</style>
