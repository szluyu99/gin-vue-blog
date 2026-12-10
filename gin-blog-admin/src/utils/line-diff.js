/**
 * 按行比较两段文本, 返回最小的增删序列
 *
 * 用 Myers 差分算法: 版本历史里正文可能上万行, 逐行 LCS 的 O(n*m) 空间
 * 在浏览器里直接就不够用, Myers 的时间是 O((n+m)*D), 编辑距离小的时候很快。
 *
 * @param {string} oldText 旧文本
 * @param {string} newText 新文本
 * @returns {Array<{ type: 'same' | 'add' | 'del', text: string }>} 顺序与原文本一致, 可直接渲染
 */
export function diffLines(oldText, newText) {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  const n = a.length
  const m = b.length

  // 公共前后缀先剥掉: 文章保存之间通常只改几段, 剥完剩下的部分很小
  let start = 0
  while (start < n && start < m && a[start] === b[start]) {
    start++
  }
  let endA = n
  let endB = m
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const prefix = a.slice(0, start).map(text => ({ type: 'same', text }))
  const suffix = a.slice(endA).map(text => ({ type: 'same', text }))
  const middle = myers(a.slice(start, endA), b.slice(start, endB))
  return [...prefix, ...middle, ...suffix]
}

// 空文本是 0 行; 一段只有一个空行时 split 出来是 [''] , 两者含义不同
function splitLines(text) {
  if (!text) {
    return []
  }
  return text.replace(/\r\n/g, '\n').split('\n')
}

function myers(a, b) {
  const n = a.length
  const m = b.length
  if (!n && !m) {
    return []
  }
  if (!n) {
    return b.map(text => ({ type: 'add', text }))
  }
  if (!m) {
    return a.map(text => ({ type: 'del', text }))
  }

  const max = n + m
  const offset = max
  // v[k] = 走到对角 k 时最远的 x; 用 Int32Array 避免 Map 的开销
  const v = new Int32Array(2 * max + 2)
  const trace = []
  let found = false
  for (let d = 0; d <= max && !found; d++) {
    // 保存进入本轮前的 v, 回溯时按 d 一层层还原
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x
      const down = v[offset + k + 1]
      const right = v[offset + k - 1]
      if (k === -d || (k !== d && right < down)) {
        x = down
      }
      else {
        x = right + 1
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        found = true
        break
      }
    }
  }

  // 回溯: 每层比较来自上/左的分支, 还原出 same / del / add
  const ops = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d >= 0; d--) {
    const prev = trace[d]
    const k = x - y
    let prevK
    if (k === -d || (k !== d && prev[offset + k - 1] < prev[offset + k + 1])) {
      prevK = k + 1
    }
    else {
      prevK = k - 1
    }
    const prevX = d === 0 ? 0 : prev[offset + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push({ type: 'same', text: a[x - 1] })
      x--
      y--
    }
    if (d > 0) {
      if (x === prevX) {
        ops.push({ type: 'add', text: b[y - 1] })
        y--
      }
      else {
        ops.push({ type: 'del', text: a[x - 1] })
        x--
      }
    }
  }
  return ops.reverse()
}
