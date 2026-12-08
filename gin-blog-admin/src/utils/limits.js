/**
 * 表单字段长度上限, 与后端 handle 层的校验一致 (见 gin-blog-server/internal/handle)
 *
 * 后端按列宽拒绝超长值, 但那时候用户已经点过保存了。输入框上先拦住,
 * 至少不会出现「填了半天, 保存时才说太长」。
 */
export const FIELD_LIMITS = {
  username: 50, // 管理员登录名 / 邮箱, user_auth.username varchar(50)
  categoryName: 20, // category.name varchar(20)
  tagName: 20, // tag.name varchar(20)
  articleTitle: 100, // article.title varchar(100)
  nickname: 30, // user_info.nickname varchar(30)
  intro: 255, // user_info.intro varchar(255)
  website: 255, // user_info.website varchar(255)
  password: 20, // 注册 / 改密都限制 4-20 位
  linkName: 50, // friend_link.name varchar(50)
  linkText: 255, // friend_link 的头像 / 地址 / 简介 varchar(255)
  pageName: 20, // page.name varchar(20)
  pageLabel: 30, // page.label varchar(30)
  pageCover: 255, // page.cover varchar(255)
  menuName: 20, // menu.name varchar(20)
  menuText: 50, // menu 的路径 / 组件 / 图标 / 重定向 varchar(50)
  resourceName: 50, // resource.name varchar(50)
  resourceUrl: 255, // resource.url varchar(255)
}
