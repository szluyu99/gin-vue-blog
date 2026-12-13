import { content, interactions } from '@/data'

/*
页面统一从这里取数据。内部分两半:
- content: 只读的展示数据, 动态站走后端, 以后静态站换成构建期 JSON (见 src/data)
- interactions: 登录、评论、点赞等必须有后端的接口
页面不关心数据从哪来, 所以动态站和静态站可以共用全部页面与组件。
*/
export default { ...content, ...interactions }
