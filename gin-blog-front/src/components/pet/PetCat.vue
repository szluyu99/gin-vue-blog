<script setup>
/*
小猫皮肤: 和 PetGirl 同一套 mood(idle / happy / sleepy), 纯 SVG。
- idle: 睁眼, 会眨眼, 尾巴慢慢摇
- happy: 眯眼张嘴, 尾巴竖起来, 冒爱心
- sleepy: 闭眼, 冒 Zz
*/
defineProps({
  mood: { type: String, default: 'idle' },
})

const FUR = '#f2a65a'
const STRIPE = '#d9863a'
const BELLY = '#fff3e3'
const INNER = '#f7c9d0'
</script>

<template>
  <svg viewBox="0 0 160 200" class="pet-cat" :data-mood="mood" aria-hidden="true">
    <ellipse cx="80" cy="194" rx="44" ry="5" fill="#000" opacity=".08" />

    <!-- 尾巴: 开心时竖起, 其余时候垂着摇 -->
    <path
      v-if="mood === 'happy'"
      data-tail="up"
      d="M116 168 Q146 150 140 104"
      :stroke="FUR" stroke-width="10" fill="none" stroke-linecap="round"
    />
    <path
      v-else
      class="pet-tail"
      data-tail="down"
      d="M118 170 Q150 160 140 128"
      :stroke="FUR" stroke-width="10" fill="none" stroke-linecap="round"
    />

    <g class="pet-breathe">
      <!-- 身体 -->
      <ellipse cx="80" cy="160" rx="42" ry="32" :fill="FUR" />
      <ellipse cx="80" cy="168" rx="24" ry="20" :fill="BELLY" />
      <ellipse cx="62" cy="188" rx="10" ry="6" :fill="FUR" />
      <ellipse cx="98" cy="188" rx="10" ry="6" :fill="FUR" />

      <!-- 耳朵 + 头 -->
      <path d="M40 78 L44 36 L70 60 Z" :fill="FUR" />
      <path d="M46 68 L48 46 L62 60 Z" :fill="INNER" />
      <path d="M120 78 L116 36 L90 60 Z" :fill="FUR" />
      <path d="M114 68 L112 46 L98 60 Z" :fill="INNER" />
      <ellipse cx="80" cy="92" rx="46" ry="40" :fill="FUR" />
      <path d="M70 56 L74 70 M80 54 L80 70 M90 56 L86 70" :stroke="STRIPE" stroke-width="4" stroke-linecap="round" />
      <ellipse cx="80" cy="104" rx="26" ry="18" :fill="BELLY" />

      <!-- 眼睛 -->
      <g v-if="mood === 'happy'" data-eyes="happy">
        <path d="M54 92 Q62 82 70 92" stroke="#3a2f2a" stroke-width="3.2" fill="none" stroke-linecap="round" />
        <path d="M90 92 Q98 82 106 92" stroke="#3a2f2a" stroke-width="3.2" fill="none" stroke-linecap="round" />
      </g>
      <g v-else-if="mood === 'sleepy'" data-eyes="sleepy">
        <path d="M55 90 Q62 95 69 90" stroke="#3a2f2a" stroke-width="3" fill="none" stroke-linecap="round" />
        <path d="M91 90 Q98 95 105 90" stroke="#3a2f2a" stroke-width="3" fill="none" stroke-linecap="round" />
      </g>
      <g v-else class="pet-blink" data-eyes="idle">
        <ellipse cx="62" cy="90" rx="6.5" ry="8.5" fill="#3a2f2a" />
        <circle cx="60" cy="87" r="2.4" fill="#fff" />
        <ellipse cx="98" cy="90" rx="6.5" ry="8.5" fill="#3a2f2a" />
        <circle cx="96" cy="87" r="2.4" fill="#fff" />
      </g>

      <!-- 腮红 + 鼻子 + 嘴 -->
      <ellipse cx="50" cy="104" rx="6" ry="3.5" fill="#f59aa8" opacity=".4" />
      <ellipse cx="110" cy="104" rx="6" ry="3.5" fill="#f59aa8" opacity=".4" />
      <path d="M77 100 L83 100 L80 104 Z" fill="#e0707c" />
      <path v-if="mood === 'happy'" d="M74 106 Q80 116 86 106 Z" fill="#e0707c" />
      <path
        v-else
        d="M80 104 Q75 110 71 106 M80 104 Q85 110 89 106"
        stroke="#3a2f2a" stroke-width="2" fill="none" stroke-linecap="round"
      />

      <!-- 胡子 -->
      <path d="M40 100 L22 96 M40 106 L22 108 M120 100 L138 96 M120 106 L138 108" :stroke="STRIPE" stroke-width="2" stroke-linecap="round" />
    </g>

    <!-- 心情特效 -->
    <g v-if="mood === 'happy'" class="pet-float" fill="#f07a8c">
      <path d="M30 52 c-3-5 -10-2 -6 3 l6 6 6-6 c4-5 -3-8 -6-3z" />
      <path d="M126 46 c-2-3.5 -7-1.5 -4.2 2 l4.2 4.2 4.2-4.2 c2.8-3.5 -2.2-5.5 -4.2-2z" opacity=".8" />
    </g>
    <!-- 睡眠的 Z 画成实心路径而不是 <text>: 屏幕阅读器会把 SVG 里的文字
         算成按钮的可见文本, 和 aria-label 对不上 (axe 的 label-content-name-mismatch) -->
    <g v-else-if="mood === 'sleepy'" class="pet-float" fill="#c08a52">
      <path d="M116 37h10v2h-6.8l6.8 7v2h-10v-2h6.8l-6.8-7z" />
      <path d="M130.5 25h6v1.6h-4l4 4.4v1.6h-6v-1.6h4l-4-4.4z" />
    </g>
  </svg>
</template>

<style scoped>
.pet-cat {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.pet-breathe,
.pet-blink,
.pet-float,
.pet-tail {
  transform-box: fill-box;
}

.pet-breathe {
  transform-origin: 50% 100%;
  animation: pet-breathe 3.2s ease-in-out infinite;
}

.pet-blink {
  transform-origin: 50% 50%;
  animation: pet-blink 5s infinite;
}

.pet-float {
  animation: pet-float 1.6s ease-in-out infinite;
}

/* 尾巴绕根部来回摆 */
.pet-tail {
  transform-origin: 0% 100%;
  animation: pet-tail 2.4s ease-in-out infinite;
}

@keyframes pet-breathe {
  0%, 100% { transform: scaleY(1); }
  50% { transform: scaleY(0.985); }
}

@keyframes pet-blink {
  0%, 93%, 100% { transform: scaleY(1); }
  96% { transform: scaleY(0.1); }
}

@keyframes pet-float {
  0%, 100% { transform: translateY(0); opacity: 1; }
  50% { transform: translateY(-4px); opacity: 0.75; }
}

@keyframes pet-tail {
  0%, 100% { transform: rotate(0deg); }
  50% { transform: rotate(-10deg); }
}

@media (prefers-reduced-motion: reduce) {
  .pet-breathe,
  .pet-blink,
  .pet-float,
  .pet-tail {
    animation: none;
  }
}
</style>
