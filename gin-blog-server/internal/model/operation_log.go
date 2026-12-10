package model

import (
	"time"

	"gorm.io/gorm"
)

type OperationLog struct {
	Model

	OptModule string `gorm:"type:varchar(50);comment:操作模块" json:"opt_module"`
	OptType   string `gorm:"type:varchar(50);comment:操作类型" json:"opt_type"`
	OptMethod string `gorm:"type:varchar(100);comment:操作方法" json:"opt_method"`
	OptUrl    string `gorm:"type:varchar(255);comment:操作URL" json:"opt_url"`
	OptDesc   string `gorm:"type:varchar(255);comment:操作描述" json:"opt_desc"`

	RequestParam  string `gorm:"type:longtext;comment:请求参数" json:"request_param"`
	RequestMethod string `gorm:"type:longtext;comment:请求方法" json:"request_method"`
	ResponseData  string `gorm:"type:longtext;comment:响应数据" json:"response_data"`

	UserId    int    `gorm:"comment:用户ID" json:"user_id"`
	Nickname  string `gorm:"type:varchar(50);comment:用户昵称" json:"nickname"`
	IpAddress string `gorm:"type:varchar(255);comment:操作IP" json:"ip_address"`
	IpSource  string `gorm:"type:varchar(255);comment:操作地址" json:"ip_source"`
}

func GetOperationLogList(db *gorm.DB, num, size int, keyword string, dateFrom, dateTo time.Time) (data []OperationLog, total int64, err error) {
	db = db.Model(&OperationLog{})
	if keyword != "" {
		// 括号必须显式写: 关键字条件后面还要 AND 时间范围,
		// 不带括号时 OR 只作用于最后一段 LIKE, 会把时间条件短路掉
		like := containsLike(keyword)
		db = db.Where("(opt_module LIKE ? ESCAPE '!' OR opt_desc LIKE ? ESCAPE '!')", like, like)
	}
	// 操作时间范围, dateTo 是调用方算好的次日零点 (开区间)
	if !dateFrom.IsZero() {
		db = db.Where("created_at >= ?", dateFrom)
	}
	if !dateTo.IsZero() {
		db = db.Where("created_at < ?", dateTo)
	}
	db.Count(&total)
	result := db.Order("created_at DESC, id DESC").
		Scopes(Paginate(num, size)).
		Find(&data)
	return data, total, result.Error
}
