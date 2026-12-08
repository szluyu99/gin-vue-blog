import { describe, expect, it, vi } from 'vitest'

import { useCRUD } from './useCRUD'

function createCRUD() {
  const doCreate = vi.fn()
  const doUpdate = vi.fn()
  const refresh = vi.fn()
  const crud = useCRUD({
    name: '分类',
    initForm: { name: '' },
    doCreate,
    doUpdate,
    doDelete: vi.fn(),
    refresh,
  })
  return { crud, doCreate, doUpdate, refresh }
}

// 表单校验是异步的: 连点「保存」/ 回车两次会一起走到发请求, 后端收到两个新增
describe('useCRUD 保存防重复提交', () => {
  it('保存请求在途时再次点击不会重复提交', async () => {
    const { crud, doCreate } = createCRUD()
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }

    let resolveRequest
    doCreate.mockImplementation(() => new Promise((resolve) => {
      resolveRequest = resolve
    }))

    crud.handleAdd()
    const first = crud.handleSave()
    const second = crud.handleSave()

    expect(doCreate).toHaveBeenCalledTimes(0)
    await vi.waitFor(() => expect(doCreate).toHaveBeenCalledTimes(1))
    expect(crud.modalLoading.value).toBe(true)

    resolveRequest({ code: 0 })
    await Promise.all([first, second])

    expect(crud.modalLoading.value).toBe(false)
    expect(crud.modalVisible.value).toBe(false)
    expect(window.$message.success).toHaveBeenCalledTimes(1)
  })

  it('上一次保存结束后可以继续保存', async () => {
    const { crud, doCreate } = createCRUD()
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    doCreate.mockResolvedValue({ code: 0 })

    crud.handleAdd()
    await crud.handleSave()
    crud.handleAdd()
    await crud.handleSave()

    expect(doCreate).toHaveBeenCalledTimes(2)
  })

  it('请求失败后恢复, 不会卡在 loading', async () => {
    const { crud, doCreate } = createCRUD()
    window.$message = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
    doCreate.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ code: 0 })

    crud.handleAdd()
    await crud.handleSave()
    expect(crud.modalLoading.value).toBe(false)

    await crud.handleSave()
    expect(doCreate).toHaveBeenCalledTimes(2)
    expect(window.$message.success).toHaveBeenCalledTimes(1)
  })
})
