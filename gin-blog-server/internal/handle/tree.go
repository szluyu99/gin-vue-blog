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

这里沿着 parent_id 往上走一遍: 上级必须存在, 且不能走回自己。
*/
var (
	errParentNotExist = errors.New("上级不存在")
	errParentCycle    = errors.New("上级不能是自己或自己的下级")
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
	for current != 0 {
		if id > 0 && current == id {
			return errParentCycle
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
	return nil
}

// returnParentCheckError 把 checkParentChain 的结果写进响应; 返回 true 表示已经处理。
func returnParentCheckError(c *gin.Context, err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, errParentNotExist) || errors.Is(err, errParentCycle) {
		ReturnError(c, g.ErrRequest, userErr(err.Error()))
		return true
	}
	ReturnError(c, g.ErrDbOp, err)
	return true
}
