package handle

import (
	"gin-blog/internal/model"

	"gorm.io/gorm"
)

/*
后台操作的权限边界

后台的菜单 / 接口权限是按角色授予的, 但「能进用户管理」「能进角色管理」不等于
「可以把任何权限授出去」。这里的规则保证一个普通管理员最多只能操作到
自己这一级:

  - 只能授予 / 撤销权限不超过自己的角色
  - 只能操作角色权限不超过自己的账号 (重置密码、禁用、强制下线)
  - 只能给角色授予 / 收回自己拥有的资源与菜单

权限按角色挂的资源与菜单比较, 而不是按角色 id: 一个只读角色可能只是
「文章模块」的子集, 管理员只要自己也有这些资源就可以把它授给别人。
超管 (is_super) 不受这些限制。不这样做的话, 拿到「用户管理」或「角色管理」
一项权限就能给自己挂上 admin 角色, 或把内置的普通用户角色升成管理员,
等于绕过了整套资源鉴权。
*/

// 调用者所有未禁用角色加起来能授出的资源 / 菜单
func callerGrantSets(db *gorm.DB, current *model.UserAuth) (resources, menus map[int]struct{}, err error) {
	roleIds, err := model.GetEnabledRoleIdsByUserId(db, current.ID)
	if err != nil {
		return nil, nil, err
	}
	resources = make(map[int]struct{})
	menus = make(map[int]struct{})
	for _, roleId := range roleIds {
		resourceIds, err := model.GetResourceIdsByRoleId(db, roleId)
		if err != nil {
			return nil, nil, err
		}
		for _, id := range resourceIds {
			resources[id] = struct{}{}
		}
		menuIds, err := model.GetMenuIdsByRoleId(db, roleId)
		if err != nil {
			return nil, nil, err
		}
		for _, id := range menuIds {
			menus[id] = struct{}{}
		}
	}
	return resources, menus, nil
}

// idSetsChanged 返回两个 id 集合的对称差: 需要新增或撤销的部分。
// 没变化的部分不要求调用者拥有, 否则编辑一个权限更高的角色时,
// 原样提交它已有的权限也会被拦下。
func idSetsChanged(before, after []int) []int {
	beforeSet := make(map[int]struct{}, len(before))
	for _, id := range before {
		beforeSet[id] = struct{}{}
	}
	afterSet := make(map[int]struct{}, len(after))
	for _, id := range after {
		afterSet[id] = struct{}{}
	}
	changed := make([]int, 0)
	for id := range afterSet {
		if _, ok := beforeSet[id]; !ok {
			changed = append(changed, id)
		}
	}
	for id := range beforeSet {
		if _, ok := afterSet[id]; !ok {
			changed = append(changed, id)
		}
	}
	return changed
}

// rolesWithinCaller 这些角色的资源与菜单是否都在调用者能授出的范围内。
// 没有任何资源的角色 (如内置的普通用户角色) 权限最低, 可以操作。
func rolesWithinCaller(db *gorm.DB, current *model.UserAuth, roleIds []int) (bool, error) {
	if current.IsSuper {
		return true, nil
	}
	ownedResources, ownedMenus, err := callerGrantSets(db, current)
	if err != nil {
		return false, err
	}
	for _, roleId := range roleIds {
		resourceIds, err := model.GetResourceIdsByRoleId(db, roleId)
		if err != nil {
			return false, err
		}
		for _, id := range resourceIds {
			if _, ok := ownedResources[id]; !ok {
				return false, nil
			}
		}
		menuIds, err := model.GetMenuIdsByRoleId(db, roleId)
		if err != nil {
			return false, err
		}
		for _, id := range menuIds {
			if _, ok := ownedMenus[id]; !ok {
				return false, nil
			}
		}
	}
	return true, nil
}

// canOperateUser 目标账号的角色权限是否都不超过调用者。
// 超管永远可以; 普通管理员只能操作权限不高于自己的账号。
func canOperateUser(db *gorm.DB, current, target *model.UserAuth) (bool, error) {
	if current.IsSuper {
		return true, nil
	}
	return rolesWithinCaller(db, current, roleIdsOf(target.Roles))
}

// canChangeUserRoles 只允许授予 / 撤销权限不超过自己的角色
func canChangeUserRoles(db *gorm.DB, current *model.UserAuth, before, after []int) (bool, error) {
	if current.IsSuper {
		return true, nil
	}
	return rolesWithinCaller(db, current, idSetsChanged(before, after))
}

// canChangeRoleGrants 只允许授予 / 收回调用者自己拥有的资源与菜单。
// 新增角色时 before 为空。
func canChangeRoleGrants(db *gorm.DB, current *model.UserAuth, roleId int, resourceIds, menuIds []int) (bool, error) {
	if current.IsSuper {
		return true, nil
	}
	ownedResources, ownedMenus, err := callerGrantSets(db, current)
	if err != nil {
		return false, err
	}

	var beforeResources, beforeMenus []int
	if roleId > 0 {
		beforeResources, err = model.GetResourceIdsByRoleId(db, roleId)
		if err != nil {
			return false, err
		}
		beforeMenus, err = model.GetMenuIdsByRoleId(db, roleId)
		if err != nil {
			return false, err
		}
	}

	for _, id := range idSetsChanged(beforeResources, resourceIds) {
		if _, ok := ownedResources[id]; !ok {
			return false, nil
		}
	}
	for _, id := range idSetsChanged(beforeMenus, menuIds) {
		if _, ok := ownedMenus[id]; !ok {
			return false, nil
		}
	}
	return true, nil
}
