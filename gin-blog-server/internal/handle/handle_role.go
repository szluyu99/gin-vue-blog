package handle

import (
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"

	"github.com/gin-gonic/gin"
)

type Role struct{}

// 新增/编辑 角色, 关联维护 role_resource, role_menu
type AddOrEditRoleReq struct {
	ID          int    `json:"id"`
	Name        string `json:"name" binding:"required"`
	Label       string `json:"label" binding:"required"`
	IsDisable   bool   `json:"is_disable"`
	ResourceIds []int  `json:"resource_ids"` // 资源 id 列表
	MenuIds     []int  `json:"menu_ids"`     // 菜单 id 列表
}

// @Summary 获取角色选项
// @Description 用于给用户分配角色
// @Tags Role
// @Produce json
// @Success 0 {object} Response[[]model.OptionVO]
// @Security ApiKeyAuth
// @Router /role/option [get]
func (*Role) GetOption(c *gin.Context) {
	list, err := model.GetRoleOption(GetDB(c))
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, list)
}

// @Summary 条件查询角色列表
// @Description 角色列表, 附带其资源和菜单 ID
// @Tags Role
// @Produce json
// @Param keyword query string false "关键字"
// @Param page_num query int false "页码"
// @Param page_size query int false "每页数量"
// @Success 0 {object} Response[PageResult[model.RoleVO]]
// @Security ApiKeyAuth
// @Router /role/list [get]
func (*Role) GetTreeList(c *gin.Context) {
	var query PageQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	query.Normalize()
	if !checkFilterKeyword(c, query.Keyword) {
		return
	}

	db := GetDB(c)

	list, total, err := model.GetRoleList(db, query.Page, query.Size, query.Keyword)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	result := list
	if result == nil {
		result = make([]model.RoleVO, 0)
	}

	// 标出当前登录账号在用的角色, 前端把自己的角色置灰
	// (超管不靠角色鉴权, 禁用 / 删除自己的角色不会锁死, 不需要标)
	if current, err := CurrentUserAuth(c); err == nil && !current.IsSuper {
		ids, err := model.GetRoleIdsByUserId(db, current.ID)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		for i := range result {
			for _, id := range ids {
				if result[i].ID == id {
					result[i].IsSelfRole = true
					break
				}
			}
		}
	}

	ReturnSuccess(c, PageResult[model.RoleVO]{
		Size:  query.Size,
		Page:  query.Page,
		Total: total,
		List:  result,
	})
}

// @Summary 新增或编辑角色
// @Description 新增或编辑角色, 同时维护角色的资源与菜单关联
// @Tags Role
// @Accept json
// @Produce json
// @Param form body AddOrEditRoleReq true "新增或编辑角色"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /role [post]
func (*Role) SaveOrUpdate(c *gin.Context) {
	var req AddOrEditRoleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if err := requireTrimmed("角色名称", &req.Name); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if err := requireTrimmed("角色标识", &req.Label); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	db := GetDB(c)
	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}

	// 内置角色不接受修改: user 是注册流程依赖的前台角色, 给它加资源等于让
	// 所有注册用户都拿到后台权限; admin 是持有全部资源的内置角色, 只允许超管改
	if req.ID != 0 {
		var existing model.Role
		if err := db.First(&existing, req.ID).Error; err != nil {
			returnSaveError(c, err, "角色")
			return
		}
		if existing.Name == model.FrontUserRoleName {
			ReturnError(c, g.ErrRequest, userErr("普通用户角色是系统内置的，不能修改"))
			return
		}
		if existing.Name == model.AdminRoleName && !current.IsSuper {
			ReturnError(c, g.ErrPermission, nil)
			return
		}
		// 切换启用状态等于给角色发 / 收权限, 非超管只能动权限不超过自己的角色:
		// 启用的效果是把权限重新发出去, 禁用的效果是让持有者瞬间失去后台入口
		// (而且非超管此后无法再启用)。两头都和删除同一口径
		if existing.IsDisable != req.IsDisable && !current.IsSuper {
			within, err := rolesWithinCaller(db, current, []int{req.ID})
			if err != nil {
				ReturnError(c, g.ErrDbOp, err)
				return
			}
			if !within {
				ReturnError(c, g.ErrPermission, nil)
				return
			}
		}
	}

	// 不能禁用自己正在用的角色: 停用后该角色不参与鉴权, 自己的后台权限会一起消失,
	// 而且再也进不了这个页面把它打开。超管不靠角色鉴权, 不受影响
	if req.ID != 0 && req.IsDisable {
		if !current.IsSuper {
			ids, err := model.GetRoleIdsByUserId(db, current.ID)
			if err != nil {
				ReturnError(c, g.ErrDbOp, err)
				return
			}
			for _, id := range ids {
				if id == req.ID {
					ReturnError(c, g.ErrRoleSelfUse, nil)
					return
				}
			}
		}
	}

	// 名称、标识都有唯一索引: 重复时以前只看到「数据库操作异常」
	var dup int64
	if err := db.Model(&model.Role{}).
		Where("(name = ? OR label = ?) AND id <> ?", req.Name, req.Label, req.ID).
		Count(&dup).Error; err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if dup > 0 {
		ReturnError(c, g.ErrRequest, userErr("角色名称或标识已存在"))
		return
	}

	if tooManyBatchIds(c, len(req.ResourceIds), len(req.MenuIds)) {
		return
	}

	// 只能授予 / 收回自己拥有的资源与菜单, 否则拿到「角色管理」一项权限
	// 就能新建一个全权角色再挂到自己账号上
	allowed, err := canChangeRoleGrants(db, current, req.ID, req.ResourceIds, req.MenuIds)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if !allowed {
		ReturnError(c, g.ErrPermission, nil)
		return
	}

	if req.ID == 0 {
		err := model.SaveRole(db, req.Name, req.Label, req.IsDisable, req.ResourceIds, req.MenuIds)
		if err != nil {
			if errors.Is(err, model.ErrGrantNotExist) {
				ReturnError(c, g.ErrRequest, userErr("资源或菜单不存在，请刷新后重新选择"))
				return
			}
			ReturnError(c, g.ErrDbOp, err)
			return
		}
	} else {
		err := model.UpdateRole(db, req.ID, req.Name, req.Label, req.IsDisable, req.ResourceIds, req.MenuIds)
		if err != nil {
			if errors.Is(err, model.ErrGrantNotExist) {
				ReturnError(c, g.ErrRequest, userErr("资源或菜单不存在，请刷新后重新选择"))
				return
			}
			returnSaveError(c, err, "角色")
			return
		}
	}

	ReturnSuccess(c, nil)
}

// @Summary 删除角色（批量）
// @Description 根据 ID 数组删除角色, 同时清理资源与菜单关联
// @Tags Role
// @Accept json
// @Produce json
// @Param ids body []int true "角色 ID 数组"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /role [delete]
func (*Role) Delete(c *gin.Context) {
	var ids []int
	if err := c.ShouldBindJSON(&ids); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	if tooManyBatchIds(c, len(ids)) {
		return
	}

	db := GetDB(c)

	// 不能删除自己正在用的角色: 关联会一起清掉, 自己的后台权限立刻全没
	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	if !current.IsSuper {
		mine, err := model.GetRoleIdsByUserId(db, current.ID)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		for _, id := range ids {
			for _, mineId := range mine {
				if id == mineId {
					ReturnError(c, g.ErrRoleSelfUse, nil)
					return
				}
			}
		}
		// 删除角色会把它的用户一起摘掉权限: 和编辑一样, 只能删权限不超过
		// 自己的角色。否则拿到「删除角色」一项权限就能删掉权限更高的角色,
		// 让持有它的管理员瞬间失去后台入口
		within, err := rolesWithinCaller(db, current, ids)
		if err != nil {
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		if !within {
			ReturnError(c, g.ErrPermission, nil)
			return
		}
	}

	// 内置角色不能删: user 是注册流程依赖的前台角色, 删掉之后新用户注册会直接失败;
	// admin 持有全部后台资源, 删掉后用它登录的管理员会失去所有权限
	var builtin int64
	if err := db.Model(&model.Role{}).
		Where("id IN ? AND name IN ?", ids, []string{model.FrontUserRoleName, model.AdminRoleName}).
		Count(&builtin).Error; err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if builtin > 0 {
		ReturnError(c, g.ErrRequest, userErr("系统内置角色不能删除"))
		return
	}

	err := model.DeleteRoles(db, ids)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, nil)
}
