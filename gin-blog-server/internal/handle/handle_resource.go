package handle

import (
	"errors"
	g "gin-blog/internal/global"
	"gin-blog/internal/model"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type Resource struct{}

type TreeOptionVO struct {
	ID       int            `json:"key"`
	Label    string         `json:"label"`
	Children []TreeOptionVO `json:"children"`
}

type ResourceTreeVO struct {
	ID        int              `json:"id"`
	CreatedAt time.Time        `json:"created_at"`
	Name      string           `json:"name"`
	Url       string           `json:"url"`
	Method    string           `json:"request_method"`
	Anonymous bool             `json:"is_anonymous"`
	Children  []ResourceTreeVO `json:"children"`
}

// TODO: 使用 oneof 标签校验数据
type AddOrEditResourceReq struct {
	ID       int    `json:"id"`
	Url      string `json:"url"`
	Method   string `json:"request_method"`
	Name     string `json:"name"`
	ParentId int    `json:"parent_id"`
}

// 资源各字段的列宽, 超长时 MySQL 报「数据库错误」
const (
	resourceNameMax   = 50
	resourceURLMax    = 255
	resourceMethodMax = 10
)

type EditAnonymousReq struct {
	ID        int  `json:"id" binding:"required"`
	Anonymous bool `json:"is_anonymous"`
}

// @Summary 获取资源列表（树形）
// @Description 获取接口资源列表, 支持关键字过滤
// @Tags Resource
// @Produce json
// @Param keyword query string false "关键字"
// @Success 0 {object} Response[[]ResourceTreeVO]
// @Security ApiKeyAuth
// @Router /resource/list [get]
func (*Resource) GetTreeList(c *gin.Context) {
	keyword := c.Query("keyword")
	// 和其他后台列表一样限制筛选内容长度, 避免超长 LIKE 触发数据库异常
	if !checkFilterKeyword(c, keyword) {
		return
	}

	resourceList, err := model.GetResourceList(GetDB(c), keyword)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, resources2ResourceVos(resourceList))
}

// @Summary 获取资源选项（树形）
// @Description 用于角色分配资源
// @Tags Resource
// @Produce json
// @Success 0 {object} Response[[]TreeOptionVO]
// @Security ApiKeyAuth
// @Router /resource/option [get]
func (*Resource) GetOption(c *gin.Context) {
	result := make([]TreeOptionVO, 0)

	db := GetDB(c)
	resources, err := model.GetResourceList(db, "")
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	parentList := getModuleList(resources)
	childrenMap := getChildrenMap(resources)

	for _, item := range parentList {
		var children []TreeOptionVO
		for _, re := range childrenMap[item.ID] {
			children = append(children, TreeOptionVO{
				ID:    re.ID,
				Label: re.Name,
			})
		}
		result = append(result, TreeOptionVO{
			ID:       item.ID,
			Label:    item.Name,
			Children: children,
		})
	}
	ReturnSuccess(c, result)
}

// @Summary 新增或编辑资源
// @Description 新增或编辑接口资源
// @Tags Resource
// @Accept json
// @Produce json
// @Param form body AddOrEditResourceReq true "新增或编辑资源"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /resource [post]
func (*Resource) SaveOrUpdate(c *gin.Context) {
	var req AddOrEditResourceReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	if err := requireTrimmed("资源名", &req.Name); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}
	req.Url = strings.TrimSpace(req.Url)
	req.Method = strings.TrimSpace(req.Method)

	// 资源名 / 接口地址 / 请求方法都有列宽, 超长时 MySQL 报「数据库错误」
	if msg := tooLong(map[string]fieldLimit{
		"资源名":  {req.Name, resourceNameMax},
		"接口地址": {req.Url, resourceURLMax},
		"请求方法": {req.Method, resourceMethodMax},
	}); msg != "" {
		ReturnError(c, g.ErrRequest, userErr(msg))
		return
	}

	db := GetDB(c)

	/*
		非超管不能把已有资源改指到别的接口

		资源授权是按 (url, method) 实时匹配的（middleware.PermissionCheck）,
		把角色里已有的 GET /tag/list 改成 PUT /user 就等于给自己加了一项
		权限, 「只能授出自己拥有的权限」整套限制被绕过。名字 / 上级不决定
		权限边界, 仍允许修改。发未改动过的 url / method 不受影响。
	*/
	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	if req.ID > 0 && !current.IsSuper {
		existing, err := model.GetResourceById(db, req.ID)
		switch {
		case err == nil:
			if existing.Url != req.Url || existing.Method != req.Method {
				ReturnError(c, g.ErrPermission, userErr("只有超级管理员可以修改资源的接口地址和请求方法"))
				return
			}
		case !errors.Is(err, gorm.ErrRecordNotFound):
			ReturnError(c, g.ErrDbOp, err)
			return
		}
		// 不存在时交给后面的保存逻辑给出原有提示
	}

	// 上级必须存在且不能形成环: 否则资源保存后从树里消失, 界面上再也改不回来
	if returnParentCheckError(c, checkParentChain(db, &model.Resource{}, req.ID, req.ParentId)) {
		return
	}

	err := model.SaveOrUpdateResource(db, req.ID, req.ParentId, req.Name, req.Url, req.Method)
	if err != nil {
		returnSaveError(c, err, "资源")
		return
	}

	ReturnSuccess(c, nil)
}

// @Summary 修改资源匿名访问
// @Description 修改资源是否允许匿名访问
// @Tags Resource
// @Accept json
// @Produce json
// @Param form body EditAnonymousReq true "修改匿名访问"
// @Success 0 {object} Response[any]
// @Security ApiKeyAuth
// @Router /resource/anonymous [put]
func (*Resource) UpdateAnonymous(c *gin.Context) {
	var req EditAnonymousReq
	if err := c.ShouldBindJSON(&req); err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	// 匿名开关会同时关掉该接口的登录要求和权限校验: 拿到「资源管理」一项权限
	// 就能把「删除文章」「评论审核」这类后台写接口对所有人开放。只允许超管改
	current, ok := MustCurrentUserAuth(c)
	if !ok {
		return
	}
	if !current.IsSuper {
		ReturnError(c, g.ErrPermission, nil)
		return
	}

	err := model.UpdateResourceAnonymous(GetDB(c), req.ID, req.Anonymous)
	if err != nil {
		returnSaveError(c, err, "资源")
		return
	}

	ReturnSuccess(c, nil)
}

// TODO: 考虑删除模块后, 其子资源怎么办? 目前做法是有子资源无法删除
// TODO: 强制删除?
// @Summary 删除资源
// @Description 被角色使用或存在子资源时不允许删除
// @Tags Resource
// @Produce json
// @Param id path int true "资源 ID"
// @Success 0 {object} Response[int64]
// @Security ApiKeyAuth
// @Router /resource/{id} [delete]
func (*Resource) Delete(c *gin.Context) {
	resourceId, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		ReturnError(c, g.ErrRequest, err)
		return
	}

	db := GetDB(c)

	// 检查该资源是否被角色使用
	// 这里不能忽略 error: 查询失败时 use 是 false, 会把仍被角色引用的资源删掉
	use, err := model.CheckResourceInUse(db, resourceId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if use {
		ReturnError(c, g.ErrResourceUsedByRole, nil)
		return
	}

	// 获取该资源
	if _, err := model.GetResourceById(db, resourceId); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			ReturnError(c, g.ErrResourceNotExist, nil)
			return
		}
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	// 存在子资源时不允许删除: 删除后子资源的 parent_id 指向不存在的记录,
	// 列表从一级节点开始渲染, 这些孤儿资源在界面上再也看不到, 也删不掉。
	// 不能只在 ParentId == 0 时检查: 历史数据里可能已经有挂在子资源下的三级节点
	hasChild, err := model.CheckResourceHasChild(db, resourceId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}
	if hasChild {
		ReturnError(c, g.ErrResourceHasChildren, nil)
		return
	}

	rows, err := model.DeleteResource(db, resourceId)
	if err != nil {
		ReturnError(c, g.ErrDbOp, err)
		return
	}

	ReturnSuccess(c, rows)
}

// []Resource => []ResourceVO
func resources2ResourceVos(resources []model.Resource) []ResourceTreeVO {
	list := make([]ResourceTreeVO, 0)
	parentList := getModuleList(resources)
	childrenMap := getChildrenMap(resources)
	for _, item := range parentList {
		resourceVO := resource2ResourceVo(item)
		resourceVO.Children = make([]ResourceTreeVO, 0)
		for _, child := range childrenMap[item.ID] {
			resourceVO.Children = append(resourceVO.Children, resource2ResourceVo(child))
		}
		list = append(list, resourceVO)
	}
	return list
}

// Resource => ResourceVO
func resource2ResourceVo(r model.Resource) ResourceTreeVO {
	return ResourceTreeVO{
		ID:        r.ID,
		Name:      r.Name,
		Url:       r.Url,
		Method:    r.Method,
		Anonymous: r.Anonymous,
		CreatedAt: r.CreatedAt,
	}
}

// 存储每个节点对应 [子资源列表] 的 map
// key: resourceId
// value: childrenList
func getChildrenMap(resources []model.Resource) map[int][]model.Resource {
	m := make(map[int][]model.Resource)
	for _, r := range resources {
		if r.ParentId != 0 {
			m[r.ParentId] = append(m[r.ParentId], r)
		}
	}
	return m
}

// 获取一级资源 (parent_id == 0)
func getModuleList(resources []model.Resource) []model.Resource {
	list := make([]model.Resource, 0)
	for _, r := range resources {
		if r.ParentId == 0 {
			list = append(list, r)
		}
	}
	return list
}
