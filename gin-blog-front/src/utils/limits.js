/**
 * 表单字段长度上限, 与后端 handle 层的校验一致 (见 gin-blog-server/internal/handle)
 *
 * 后端按列宽拒绝超长值, 但那时候用户已经点过保存 / 注册了。输入框上先拦住,
 * 至少不会出现「填了半天, 提交时才说太长」。
 */
export const FIELD_LIMITS = {
  username: 50, // 登录名 / 邮箱, user_auth.username varchar(50)
  password: 20, // 注册 / 改密都限制 4-20 位
  nickname: 30, // user_info.nickname varchar(30)
  intro: 255, // user_info.intro varchar(255)
  website: 255, // user_info.website varchar(255)
  searchKeyword: 100, // 搜索关键字, 与后端 handle_front.go 的 searchKeywordMaxRunes 一致
  commentContent: 500, // 评论内容, comment.content varchar(500) / commentContentMax
  messageContent: 255, // 留言内容, message.content varchar(255) / messageContentMax
}
