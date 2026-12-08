import { ref } from 'vue'

/*
登录代际

登录 / 退出 / 换账号时自增。请求发出时记下当前代际, 响应回来时对不上就丢弃:
退出后晚到的资料不能写回 store, 旧会话的鉴权错误也不能把刚重新登录的新会话
踢下线。

用独立的 ref 而不是某个 store 的 state: resetLoginState 会 $reset, 把 state
里的值清回 0, 反而可能和在途请求发出去时的代际撞上, 失去区分作用。
*/
export const sessionEpoch = ref(0)

export function bumpSessionEpoch() {
  sessionEpoch.value += 1
}
