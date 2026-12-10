import { NButton, NImage, NPopconfirm, NSwitch, NTag } from 'naive-ui'
import { h } from 'vue'

import { articleTypeMap } from '@/assets/config'
import { formatDate, IMG_PLACEHOLDER, thumbUrl } from '@/utils'

// 文章状态: 和写文章页的「公开 / 私密」以及草稿箱保持一致
const articleStatusMap = {
  1: { name: '公开', tag: 'success' },
  2: { name: '私密', tag: 'warning' },
  3: { name: '草稿', tag: 'default' },
  4: { name: '定时', tag: 'info' },
}

/**
 * 文章列表的列定义
 *
 * 从页面里拆出来: 列渲染要用到路由跳转、删除确认文案和几个行操作,
 * 全部通过参数传进来, 页面只管组合。新增列时改这里, 不用在 900 行
 * 的页面里翻。
 *
 * @param {object} deps
 * @param {import('vue-router').Router} deps.router
 * @param {import('vue').ComputedRef<string>} deps.deleteConfirmText
 * @param {(row: object) => void} deps.updateTop 切换置顶
 * @param {(row: object) => void} deps.restore 从回收站恢复
 * @param {(row: object) => void} deps.remove 删除一篇
 */
export function createColumns({ router, deleteConfirmText, updateTop, restore, remove }) {
  return [
    { type: 'selection', width: 20, fixed: 'left' },
    {
      title: '文章封面',
      key: 'img',
      width: 55,
      align: 'center',
      render(row) {
        // 尺寸必须写死: 原来是 height/width 都给 100%, 而父容器高度又来自图片本身,
        // 循环依赖, 实测这一列渲染出来是 0x0, 封面永远看不见。
        // 同项目其他表格(留言/友链/用户)都是写死 40 / 30 的
        return h(NImage, {
          width: 40,
          height: 40,
          // object-fit 要走 NImage 自己的 prop: 写在 imgProps.style 里会被它
          // 追加在后面的 object-fit(默认 fill) 覆盖掉 —— 实测过
          objectFit: 'cover',
          imgProps: {
            alt: row.title,
            style: { 'border-radius': '2px', 'width': '40px', 'height': '40px' },
          },
          src: thumbUrl(row.img, 160),
          fallbackSrc: IMG_PLACEHOLDER,
          showToolbarTooltip: true,
        })
      },
    },
    {
      title: '文章标题',
      key: 'title',
      width: 120,
      align: 'center',
      ellipsis: { tooltip: true },
    },
    {
      title: '分类',
      key: 'category.name',
      width: 60,
      align: 'center',
      ellipsis: { tooltip: true },
      render(row) {
        // 导入的文章是草稿且不带分类, category 为 null, 不能直接取 name
        return h('div', row.category?.name || '无')
      },
    },
    {
      title: '专栏',
      key: 'series',
      width: 70,
      align: 'center',
      ellipsis: { tooltip: true },
      render(row) {
        return h('div', row.series || '无')
      },
    },
    {
      title: '标签',
      key: 'tags',
      width: 100,
      align: 'center',
      render(row) {
        const tags = row.tags ?? []
        const group = []
        for (let i = 0; i < tags.length; i++) {
          group.push(
            h(NTag, { type: 'info', style: { margin: '2px 3px' } }, { default: () => tags[i].name }),
          )
        }
        return h('div', group.length ? group : '无')
      },
    },
    {
      title: '浏览量',
      key: 'view_count',
      width: 40,
      align: 'center',
      ellipsis: { tooltip: true },
    },
    {
      title: '点赞量',
      key: 'like_count',
      width: 40,
      align: 'center',
      ellipsis: { tooltip: true },
    },
    {
      title: '收藏量',
      key: 'favorite_count',
      width: 40,
      align: 'center',
      ellipsis: { tooltip: true },
    },
    {
      title: '类型',
      key: 'type',
      width: 50,
      align: 'center',
      render(row) {
        return h(
          NTag,
          { type: articleTypeMap[row.type]?.tag },
          { default: () => articleTypeMap[row.type]?.name },
        )
      },
    },
    {
      // 「全部」标签页里分不出公开/私密/草稿, 原来只能靠切标签页或点进详情判断
      title: '状态',
      key: 'status',
      width: 50,
      align: 'center',
      render(row) {
        const status = articleStatusMap[row.status] ?? { name: '未知', tag: 'default' }
        // 定时文章把到点时间挂在提示里, 列表上看得出还有多久上线
        const title = row.status === 4 && row.publish_at
          ? `定时发布于 ${formatDate(row.publish_at, 'YYYY-MM-DD HH:mm')}`
          : undefined
        return h(NTag, { type: status.tag, size: 'small', title }, { default: () => status.name })
      },
    },
    {
      title: '创建时间',
      key: 'created_at',
      align: 'center',
      width: 80,
      render(row) {
        return h('span', formatDate(row.created_at))
      },
    },
    {
      // 这一列一直显示的是 updated_at, 标题却写成「发布时间」; 拆成创建/更新两列
      title: '更新时间',
      key: 'updated_at',
      align: 'center',
      width: 80,
      render(row) {
        return h(
          NButton,
          { size: 'small', type: 'text', ghost: true },
          {
            default: () => formatDate(row.updated_at),
            icon: () => h('i', { class: 'i-mdi:update' }),
          },
        )
      },
    },
    {
      title: '置顶',
      key: 'is_top',
      width: 50,
      align: 'center',
      fixed: 'left',
      render(row) {
        return h(NSwitch, {
          'size': 'small',
          'rubberBand': false,
          'value': row.is_top,
          'loading': !!row.publishing,
          // 表格里只有一个开关, 读屏要知道它是给哪篇文章用的
          'aria-label': `置顶《${row.title}》`,
          'onUpdateValue': () => updateTop(row),
        })
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      align: 'center',
      fixed: 'right',
      render(row) {
        return [
          row.is_delete
            ? h(
                NButton,
                {
                  size: 'small',
                  type: 'success',
                  secondary: true,
                  onClick: () => restore(row),
                },
                { default: () => '恢复', icon: () => h('i', { class: 'i-majesticons:eye-line' }) },
              )
            : h(
                NButton,
                {
                  size: 'small',
                  type: 'primary',
                  secondary: true,
                  onClick: () => router.push(`/article/write/${row.id}`), // 携带参数前往 写文章 页面
                },
                { default: () => '查看', icon: () => h('i', { class: 'i-majesticons:eye-line' }) },
              ),
          h(
            NPopconfirm,
            { onPositiveClick: () => remove(row) },
            {
              trigger: () =>
                h(
                  NButton,
                  { size: 'small', type: 'error', style: 'margin-left: 15px;' },
                  { default: () => '删除', icon: () => h('i', { class: 'i-material-symbols:delete-outline' }) },
                ),
              default: () => h('div', {}, deleteConfirmText.value),
            },
          ),
        ]
      },
    },
  ]
}

/**
 * 「定时」页签多一列发布时间: 这一页要看的就是各篇什么时候上线,
 * 只挂在状态标签的 hover 提示里太隐蔽。其他页签的 publish_at 全是空,
 * 加一列全是「—」反而占地方。列插在创建时间前面。
 */
export function withPublishAtColumn(columns) {
  const index = columns.findIndex(column => column.key === 'created_at')
  const publishAtColumn = {
    title: '发布时间',
    key: 'publish_at',
    align: 'center',
    width: 110,
    render(row) {
      return h('span', row.publish_at ? formatDate(row.publish_at, 'YYYY-MM-DD HH:mm') : '—')
    },
  }
  return [
    ...columns.slice(0, index),
    publishAtColumn,
    ...columns.slice(index),
  ]
}
