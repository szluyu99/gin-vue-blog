import path from 'node:path'
import vue from '@vitejs/plugin-vue'
import { visualizer } from 'rollup-plugin-visualizer'
import unocss from 'unocss/vite'
import { defineConfig, loadEnv } from 'vite'
import viteCompression from 'vite-plugin-compression'

export default defineConfig((configEnv) => {
  const env = loadEnv(configEnv.mode, process.cwd())

  return {
    base: env.VITE_PUBLIC_PATH || '/',
    resolve: {
      alias: {
        '@': path.resolve(process.cwd(), 'src'),
        '~': path.resolve(process.cwd()),
      },
    },
    plugins: [
      vue(),
      unocss(),
      viteCompression({ algorithm: 'gzip' }),
      visualizer({ open: false, gzipSize: true, brotliSize: true }),
    ],
    server: {
      host: '0.0.0.0',
      port: 8889,
      open: false,
      proxy: {
        '/api': {
          target: env.VITE_SERVER_URL,
          changeOrigin: true,
        },
        // 本地上传的图片由后端静态服务提供, 走代理才能从别的机器访问页面时正常加载
        '/public': {
          target: env.VITE_SERVER_URL,
          changeOrigin: true,
        },
      },
    },
    // https://cn.vitejs.dev/guide/api-javascript.html#build
    build: {
      chunkSizeWarningLimit: 1024, // chunk 大小警告的限制（单位kb）
      rollupOptions: {
        output: {
          // 框架和 UI 库不随业务代码变化, 单独成 chunk: 发版后浏览器还能用缓存,
          // 只重新下载业务 chunk. exceljs 等按需加载的依赖不混进来.
          manualChunks(id) {
            const match = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id)
            if (!match) {
              return
            }
            const pkg = match[1].replace(/\\/g, '/')
            if (['vue', 'vue-router', 'pinia', 'axios', 'dayjs', 'naive-ui', 'vueuc', 'css-render', 'treemate', 'vdirs', 'vooks', 'evtd', 'seemly', 'nprogress'].includes(pkg)
              || pkg.startsWith('@vue/') || pkg.startsWith('@vueuse/') || pkg.startsWith('@css-render/') || pkg.startsWith('@juggle/')) {
              return 'vendor-core'
            }
          },
        },
      },
    },
    esbuild: {
      drop: ['debugger'], // console
    },
  }
})
