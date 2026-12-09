package handle

import (
	"errors"

	g "gin-blog/internal/global"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

/*
树形结构 (菜单 / 资源) 的上级校验

菜单和资源都是 parent_id 自关联。保存时如果不检查上级, 一个指向不存在 id
的节点既不是根节点、也挂不到任何父节点, 保存后从树里消失, 界面上再也改不回来;
把自己 / 自己的下级设为上级还会形成环, 整棵子树都渲染不出来。

列表渲染、后台侧边栏、角色菜单选择器都只画两级, 所以这里也要求上级必须是
一级节点: 否则保存成功的三级节点在任何一个界面里都看不到。

这里沿着 parent_id 往上走一遍: 上级必须存在、必须是一级节点, 且不能走回自己。
*/
var (
	errParentNotExist  = errors.New("上级不存在")
	errParentCycle     = errors.New("上级不能是自己或自己的下级")
	errParentTooDeep   = errors.New("上级只能是一级节点, 菜单和资源都只支持两级")
	errNodeHasChildren = errors.New("当前节点下还有子项, 不能移动到其他节点下面")
)

// checkParentChain 校验 id 的新上级 parentID; 新建时 id 传 0。
// model 只用来确定表 (例如 &model.Menu{})。
func checkParentChain(db *gorm.DB, model any, id, parentID int) error {
	if parentID == 0 {
		return nil
	}
	if parentID < 0 {
		return errParentNotExist
	}

	var row struct {
		ParentId int `gorm:"column:parent_id"`
	}
	current := parentID
	seen := make(map[int]struct{})
	depth := 0
	for current != 0 {
		depth++
		if id > 0 && current == id {
			return errParentCycle
		}
		// 上级自己还有上级: 挂上去就是三级节点, 界面上渲染不出来
		if depth > 1 {
			return errParentTooDeep
		}
		// 库里已有环时也要能结束, 不能在这里死循环
		if _, ok := seen[current]; ok {
			return errParentCycle
		}
		seen[current] = struct{}{}

		err := db.Model(model).
			Select("parent_id").
			Where("id = ?", current).
			Take(&row).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errParentNotExist
		}
		if err != nil {
			return err
		}
		current = row.ParentId
	}

	// 被移动的节点自己有子项时不能再挂到别的节点下: 两级结构里原来的子项
	// 会变成三级, 列表、侧边栏和角色分配器都只渲染两层, 它们会从界面上消失。
	// 只能放在环检查之后: 移动到自己的下级要报「不能是自己的下级」;
	// 新建的节点 (id=0) 还没有子项, 不用查
	if id > 0 {
		var childCount int64
		if err := db.Model(model).Where("parent_id = ?", id).Count(&childCount).Error; err != nil {
			return err
		}
		if childCount > 0 {
			return errNodeHasChildren
		}
	}
	return nil
}

// returnParentCheckError 把 checkParentChain 的结果写进响应; 返回 true 表示已经处理。
func returnParentCheckError(c *gin.Context, err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, errParentNotExist) || errors.Is(err, errParentCycle) || errors.Is(err, errParentTooDeep) || errors.Is(err, errNodeHasChildren) {
		ReturnError(c, g.ErrRequest, userErr(err.Error()))
		return true
	}
	ReturnError(c, g.ErrDbOp, err)
	return true
}
