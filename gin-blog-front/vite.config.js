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
        '@': path.resolve(path.resolve(process.cwd()), 'src'),
        '~': path.resolve(process.cwd()),
        // v3-infinite-loading 的 browser 字段指向 UMD 产物, 里面 require('vue') 会
        // 解析到带编译器的完整版 Vue, 白白往首页 chunk 塞进 150KB 的 compiler-core。
        // 这里强制走它的 ESM 产物。
        'v3-infinite-loading': 'v3-infinite-loading/lib/v3-infinite-loading.es.js',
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
      port: 8888,
      open: false,
      proxy: {
        '/api': {
          target: env.VITE_BACKEND_URL,
          changeOrigin: true,
        },
        // 本地上传的图片由后端静态服务提供, 走代理才能从别的机器访问页面时正常加载
        '/public': {
          target: env.VITE_BACKEND_URL,
          changeOrigin: true,
        },
        // 站点地图 / RSS / robots.txt 由后端按数据库生成, 开发时也从后端取
        '/sitemap.xml': { target: env.VITE_BACKEND_URL, changeOrigin: true },
        '/rss.xml': { target: env.VITE_BACKEND_URL, changeOrigin: true },
        '/robots.txt': { target: env.VITE_BACKEND_URL, changeOrigin: true },
      },
    },
    // https://cn.vitejs.dev/guide/api-javascript.html#build
    build: {
      chunkSizeWarningLimit: 1024, // chunk 大小警告的限制 (单位 kb)
      rollupOptions: {
        output: {
          // 框架和工具库不随业务代码变化, 单独成 chunk: 发版后浏览器还能用缓存,
          // 只需要重新下载业务 chunk. 只列入口静态引用的包, pixi / live2d 等
          // 按需加载的依赖不能混进来, 否则它们会被提前下载.
          manualChunks(id) {
            // pnpm 的路径是 node_modules/.pnpm/<包>@<版本>/node_modules/<包>/...
            // 只取最后一段 node_modules 之后的包名, 否则所有依赖都会被当成 .pnpm
            const rest = id.split(/[\\/]node_modules[\\/]/).pop()
            if (!rest) {
              return
            }
            const segments = rest.split(/[\\/]/)
            const pkg = segments[0]?.startsWith('@') ? `${segments[0]}/${segments[1]}` : segments[0]
            if (['vue', 'vue-router', 'pinia', 'pinia-plugin-persistedstate', 'axios', 'dayjs', 'nprogress'].includes(pkg)
              || pkg.startsWith('@vue/') || pkg.startsWith('@vueuse/')) {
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
