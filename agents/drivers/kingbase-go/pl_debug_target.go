package main

import (
	"database/sql"
	"fmt"
	"strings"
)

// plDebugTargetQuery 是解析调试目标 OID 的一条候选语句。多条语句按「更精确 →
// 更宽松」排列：先带包名过滤，再退回按模式+名字匹配，最后换到 pg 目录。
type plDebugTargetQuery struct {
	SQL  string
	Args []any
}

// plDebugTargetOIDQueries 生成解析目标例程 OID 的候选语句。
//
// 包成员必须带包名过滤：KES 允许包成员与独立例程同名，只按 proname + schema
// 取第一条会把断点附着到另一个对象上（调试会话看起来启动成功，实际跟错对象）。
// 老版本没有 propackageid 列时该语句会报错，由调用方退回宽松查询。
func plDebugTargetOIDQueries(catalog, prefix, schema, packageName, objectName string) []plDebugTargetQuery {
	plans := make([]plDebugTargetQuery, 0, 4)
	appendPlan := func(withPackage bool) {
		filter := ""
		args := []any{objectName, schema}
		if withPackage {
			filter = fmt.Sprintf(" AND p.propackageid = (SELECT pk.oid FROM %s.%s_package pk WHERE pk.pkgname = $3 AND pk.pkgnamespace = n.oid)", catalog, prefix)
			args = append(args, packageName)
		}
		plans = append(plans, plDebugTargetQuery{
			SQL: fmt.Sprintf(
				`SELECT p.oid::bigint FROM %s.%s_proc p JOIN %s.%s_namespace n ON n.oid = p.pronamespace WHERE p.proname = $1 AND n.nspname = $2%s ORDER BY p.oid LIMIT 1`,
				catalog, prefix, catalog, prefix, filter,
			),
			Args: args,
		})
	}
	withPackage := strings.TrimSpace(packageName) != ""
	if withPackage {
		appendPlan(true)
	}
	appendPlan(false)
	if withPackage {
		plans = append(plans, plDebugTargetQuery{
			SQL: `SELECT p.oid::bigint FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE p.proname = $1 AND n.nspname = $2 AND p.propackageid = (SELECT pk.oid FROM pg_catalog.pg_package pk WHERE pk.pkgname = $3 AND pk.pkgnamespace = n.oid) ORDER BY p.oid LIMIT 1`,
			Args: []any{objectName, schema, packageName},
		})
	}
	plans = append(plans, plDebugTargetQuery{
		SQL:  `SELECT p.oid::bigint FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE p.proname = $1 AND n.nspname = $2 ORDER BY p.oid LIMIT 1`,
		Args: []any{objectName, schema},
	})
	return plans
}

// resolvePLDebugTargetOID 按候选语句依次解析目标例程 OID。
// 全部落空时保留最后一次错误，便于在启动失败时给出可定位的原因。
func (r *runtimeServer) resolvePLDebugTargetOID(srv *server, schema, packageName, objectName string) (int64, error) {
	effective, err := srv.effectiveSchema(schema)
	if err != nil {
		return 0, err
	}
	catalog, prefix := srv.routineCatalog()
	var lastErr error
	for _, plan := range plDebugTargetOIDQueries(catalog, prefix, effective, packageName, objectName) {
		var oid int64
		if err := srv.db.QueryRow(plan.SQL, plan.Args...).Scan(&oid); err != nil {
			lastErr = err
			continue
		}
		if oid > 0 {
			return oid, nil
		}
		lastErr = sql.ErrNoRows
	}
	if lastErr == nil {
		lastErr = sql.ErrNoRows
	}
	return 0, lastErr
}

// plDebugUnattachedError 描述无法解析目标时该怎么做。包成员在没有 propackageid
// 的旧库上只能按名字匹配，这条提示让用户知道该检查同名例程还是改用匿名块调试。
func plDebugUnattachedError(schema, packageName, objectName string, err error) error {
	qualified := objectName
	if packageName != "" {
		qualified = packageName + "." + objectName
	}
	if schema != "" {
		qualified = schema + "." + qualified
	}
	return fmt.Errorf("pl_debug_start: cannot resolve target OID for %s: %v", qualified, err)
}
