import type { QueryResult } from "@/types/database";
import { quotePostgresIdentifier, quoteSqlString } from "@/lib/database/databaseUserAdmin";

/**
 * KingbaseES 角色/权限增强的 SQL 生成与结果解析。
 *
 * 生成语句只使用 KES 与 PostgreSQL 共有、且在本仓库已有先例的语法：
 * - `ALTER ROLE <role> WITH <option>...`（`databaseAuthorizationPlan.ts` 已用同族语句授权 SUPERUSER）；
 * - `GRANT <priv> ON <objectType> <name> TO <role>`；包权限取 KES 官方工具 KStudio 的写法
 *   `GRANT EXECUTE ON PACKAGE s.p TO "r"`（`PrivilegesPackageTabbedFolderPage`）。
 * 有效权限读取复用 `has_*_privilege(role, object, 'PRIV[ WITH GRANT OPTION]')`，
 * 与 KStudio `SQLContextUtil` 的判权方式一致（2 = 可转授，1 = 已授权，0 = 无权限）。
 */

export interface KingbaseRoleAttributes {
  superuser: boolean;
  createdb: boolean;
  createrole: boolean;
  inherit: boolean;
  login: boolean;
  replication: boolean;
  bypassrls: boolean;
  /** -1 表示不限制并发连接数（与 rolconnlimit 语义一致）。 */
  connectionLimit: number;
  /** 空串表示不过期（对应 `VALID UNTIL 'infinity'`）。 */
  validUntil: string;
}

export const KINGBASE_ROLE_ATTRIBUTE_FLAGS = [
  { key: "superuser", on: "SUPERUSER", off: "NOSUPERUSER" },
  { key: "createdb", on: "CREATEDB", off: "NOCREATEDB" },
  { key: "createrole", on: "CREATEROLE", off: "NOCREATEROLE" },
  { key: "inherit", on: "INHERIT", off: "NOINHERIT" },
  { key: "login", on: "LOGIN", off: "NOLOGIN" },
  { key: "replication", on: "REPLICATION", off: "NOREPLICATION" },
  { key: "bypassrls", on: "BYPASSRLS", off: "NOBYPASSRLS" },
] as const satisfies readonly { key: keyof Omit<KingbaseRoleAttributes, "connectionLimit" | "validUntil">; on: string; off: string }[];

export const KINGBASE_DEFAULT_ROLE_ATTRIBUTES: KingbaseRoleAttributes = {
  superuser: false,
  createdb: false,
  createrole: false,
  inherit: true,
  login: false,
  replication: false,
  bypassrls: false,
  connectionLimit: -1,
  validUntil: "",
};

export function kingbaseRoleAttributesSql(role: string): string {
  return `
SELECT
  r.rolsuper AS superuser,
  r.rolcreatedb AS createdb,
  r.rolcreaterole AS createrole,
  r.rolinherit AS inherit,
  r.rolcanlogin AS login,
  r.rolreplication AS replication,
  r.rolbypassrls AS bypassrls,
  r.rolconnlimit AS connection_limit,
  r.rolvaliduntil::text AS valid_until
FROM sys_catalog.sys_roles r
WHERE r.rolname = ${quoteSqlString(role)};`.trim();
}

/** 旧版本 KES 的 sys_roles 缺少 inherit/连接数/有效期列时退回到已验证的列集合。 */
export function kingbaseRoleAttributesFallbackSql(role: string): string {
  return `
SELECT
  r.rolsuper AS superuser,
  r.rolcreatedb AS createdb,
  r.rolcreaterole AS createrole,
  r.rolcanlogin AS login,
  r.rolreplication AS replication,
  r.rolbypassrls AS bypassrls
FROM sys_catalog.sys_roles r
WHERE r.rolname = ${quoteSqlString(role)};`.trim();
}

function kingbaseFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  return text === "true" || text === "t" || text === "yes" || text === "y" || text === "1" || text === "on";
}

function kingbaseColumn(result: QueryResult, name: string): number {
  return result.columns.findIndex((column) => column.toLowerCase() === name.toLowerCase());
}

export function parseKingbaseRoleAttributes(result: QueryResult): KingbaseRoleAttributes | undefined {
  if (result.rows.length !== 1) return;
  const row = result.rows[0];
  const value = (name: string): unknown => {
    const index = kingbaseColumn(result, name);
    return index < 0 ? undefined : row[index];
  };
  const attributes: KingbaseRoleAttributes = { ...KINGBASE_DEFAULT_ROLE_ATTRIBUTES };
  for (const flag of KINGBASE_ROLE_ATTRIBUTE_FLAGS) {
    const raw = value(flag.key);
    if (raw !== undefined && raw !== null) attributes[flag.key] = kingbaseFlag(raw);
  }
  const limit = value("connection_limit");
  if (limit !== undefined && limit !== null && String(limit).trim() !== "") {
    const parsed = Number(limit);
    if (Number.isInteger(parsed)) attributes.connectionLimit = parsed;
  }
  const validUntil = value("valid_until");
  if (typeof validUntil === "string" && validUntil.trim().toLowerCase() !== "infinity") attributes.validUntil = validUntil.trim();
  return attributes;
}

/** 有效期输入必须是 `YYYY-MM-DD`、`YYYY-MM-DD HH:MM[:SS]` 或带时区偏移的同一形状。 */
export function validKingbaseValidUntil(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}(?::?\d{2})?)?)?$/.test(trimmed);
}

export function validKingbaseConnectionLimit(value: number): boolean {
  return Number.isInteger(value) && value >= -1;
}

export function kingbaseAlterRoleAttributesSql(role: string, attributes: KingbaseRoleAttributes): string {
  if (!validKingbaseConnectionLimit(attributes.connectionLimit)) throw new Error("Invalid connection limit");
  if (!validKingbaseValidUntil(attributes.validUntil)) throw new Error("Invalid valid until");
  const options = KINGBASE_ROLE_ATTRIBUTE_FLAGS.map((flag) => (attributes[flag.key] ? flag.on : flag.off));
  const validUntil = attributes.validUntil.trim() ? quoteSqlString(attributes.validUntil.trim()) : "'infinity'";
  return `ALTER ROLE ${quotePostgresIdentifier(role)} WITH ${options.join(" ")} CONNECTION LIMIT ${attributes.connectionLimit} VALID UNTIL ${validUntil};`;
}

export function kingbaseRoleAttributesChanged(current: KingbaseRoleAttributes, next: KingbaseRoleAttributes): boolean {
  return KINGBASE_ROLE_ATTRIBUTE_FLAGS.some((flag) => current[flag.key] !== next[flag.key]) || current.connectionLimit !== next.connectionLimit || current.validUntil.trim() !== next.validUntil.trim();
}

export interface KingbaseRoleMembership {
  role: string;
  grantor?: string;
  adminOption: boolean;
}

export function kingbaseRoleMembershipsSql(role: string): string {
  return `
SELECT
  parent.rolname AS role,
  grantor.rolname AS grantor,
  m.admin_option AS admin_option
FROM sys_catalog.sys_auth_members m
JOIN sys_catalog.sys_roles member ON member.oid = m.member
JOIN sys_catalog.sys_roles parent ON parent.oid = m.roleid
LEFT JOIN sys_catalog.sys_roles grantor ON grantor.oid = m.grantor
WHERE member.rolname = ${quoteSqlString(role)}
ORDER BY parent.rolname;`.trim();
}

/** 反向关系：当前角色被哪些角色/用户持有（Has member）。 */
export function kingbaseRoleHoldersSql(role: string): string {
  return `
SELECT
  member.rolname AS role,
  m.admin_option AS admin_option
FROM sys_catalog.sys_auth_members m
JOIN sys_catalog.sys_roles member ON member.oid = m.member
JOIN sys_catalog.sys_roles parent ON parent.oid = m.roleid
WHERE parent.rolname = ${quoteSqlString(role)}
ORDER BY member.rolname;`.trim();
}

export function parseKingbaseRoleMemberships(result: QueryResult): KingbaseRoleMembership[] {
  const roleIndex = kingbaseColumn(result, "role");
  const grantorIndex = kingbaseColumn(result, "grantor");
  const adminIndex = kingbaseColumn(result, "admin_option");
  if (roleIndex < 0) return [];
  return result.rows.flatMap((row) => {
    const role = String(row[roleIndex] ?? "").trim();
    if (!role) return [];
    const grantor = grantorIndex >= 0 ? String(row[grantorIndex] ?? "").trim() : "";
    return [{ role, adminOption: adminIndex >= 0 && kingbaseFlag(row[adminIndex]), ...(grantor ? { grantor } : {}) }];
  });
}

export function kingbaseGrantRoleMembershipSql(role: string, member: string, adminOption: boolean): string {
  return `GRANT ${quotePostgresIdentifier(role)} TO ${quotePostgresIdentifier(member)}${adminOption ? " WITH ADMIN OPTION" : ""};`;
}

export function kingbaseRevokeRoleMembershipSql(role: string, member: string, adminOption: boolean): string {
  return adminOption ? `REVOKE ADMIN OPTION FOR ${quotePostgresIdentifier(role)} FROM ${quotePostgresIdentifier(member)};` : `REVOKE ${quotePostgresIdentifier(role)} FROM ${quotePostgresIdentifier(member)};`;
}

export type KingbaseObjectType = "DATABASE" | "SCHEMA" | "TABLE" | "VIEW" | "SEQUENCE" | "FUNCTION" | "PROCEDURE" | "PACKAGE";

export const KINGBASE_OBJECT_PRIVILEGES: Record<KingbaseObjectType, readonly string[]> = {
  DATABASE: ["CONNECT", "CREATE", "TEMPORARY"],
  SCHEMA: ["USAGE", "CREATE"],
  TABLE: ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"],
  VIEW: ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"],
  SEQUENCE: ["SELECT", "UPDATE", "USAGE"],
  FUNCTION: ["EXECUTE"],
  PROCEDURE: ["EXECUTE"],
  PACKAGE: ["EXECUTE"],
};

const KINGBASE_OBJECT_KEYWORD: Record<KingbaseObjectType, string> = {
  DATABASE: "DATABASE",
  SCHEMA: "SCHEMA",
  TABLE: "TABLE",
  // PostgreSQL/KES 的视图授权沿用 TABLE 关键字。
  VIEW: "TABLE",
  SEQUENCE: "SEQUENCE",
  FUNCTION: "FUNCTION",
  PROCEDURE: "PROCEDURE",
  PACKAGE: "PACKAGE",
};

const KINGBASE_OBJECT_PRIVILEGE_FUNCTION: Partial<Record<KingbaseObjectType, string>> = {
  DATABASE: "has_database_privilege",
  SCHEMA: "has_schema_privilege",
  TABLE: "has_table_privilege",
  VIEW: "has_table_privilege",
  SEQUENCE: "has_sequence_privilege",
};

export interface KingbaseObjectPrivilegeInput {
  member: string;
  objectType: KingbaseObjectType;
  /** DATABASE 不使用模式限定。 */
  schema?: string;
  name: string;
}

export function kingbaseObjectQualifiedName(input: Pick<KingbaseObjectPrivilegeInput, "objectType" | "schema" | "name">): string {
  const name = quotePostgresIdentifier(input.name.trim());
  if (input.objectType === "DATABASE") return name;
  const schema = input.schema?.trim();
  return schema ? `${quotePostgresIdentifier(schema)}.${name}` : name;
}

export function kingbaseObjectGrantSql(input: KingbaseObjectPrivilegeInput & { privileges: readonly string[]; grantOption?: boolean }): string {
  const privileges = kingbaseNormalizedPrivileges(input.objectType, input.privileges);
  if (privileges.length === 0) throw new Error("No privileges selected");
  const target = `${KINGBASE_OBJECT_KEYWORD[input.objectType]} ${kingbaseObjectQualifiedName(input)}`;
  return `GRANT ${privileges.join(", ")} ON ${target} TO ${quotePostgresIdentifier(input.member)}${input.grantOption ? " WITH GRANT OPTION" : ""};`;
}

export function kingbaseObjectRevokeSql(input: KingbaseObjectPrivilegeInput & { privileges: readonly string[] }): string {
  const privileges = kingbaseNormalizedPrivileges(input.objectType, input.privileges);
  if (privileges.length === 0) throw new Error("No privileges selected");
  const target = `${KINGBASE_OBJECT_KEYWORD[input.objectType]} ${kingbaseObjectQualifiedName(input)}`;
  // 包权限回收在 KES 需要 CASCADE，否则依赖对象仍持有 EXECUTE（KStudio 同款语句）。
  const cascade = input.objectType === "PACKAGE" ? " CASCADE" : "";
  return `REVOKE ${privileges.join(", ")} ON ${target} FROM ${quotePostgresIdentifier(input.member)}${cascade};`;
}

function kingbaseNormalizedPrivileges(objectType: KingbaseObjectType, privileges: readonly string[]): string[] {
  const allowed = new Set(KINGBASE_OBJECT_PRIVILEGES[objectType]);
  const normalized = Array.from(new Set(privileges.map((privilege) => privilege.trim().toUpperCase()).filter((privilege) => allowed.has(privilege))));
  return normalized;
}

/**
 * 读取被授予者在某个对象上的有效权限等级：2 = WITH GRANT OPTION，1 = 已授权，0 = 无权限。
 * 单列结果（privilege/level），便于统一解析。
 */
export function kingbaseObjectPrivilegesSql(input: KingbaseObjectPrivilegeInput): string {
  const member = quoteSqlString(input.member);
  // has_*_privilege 的文本参数按 "schema.name" 解析，需要不带引号的原文。
  const qualified = quoteSqlString(input.objectType === "DATABASE" ? input.name.trim() : [input.schema?.trim(), input.name.trim()].filter((part): part is string => !!part).join("."));
  const privilegeFunction = KINGBASE_OBJECT_PRIVILEGE_FUNCTION[input.objectType];
  const selects = KINGBASE_OBJECT_PRIVILEGES[input.objectType].map((privilege) => {
    if (privilegeFunction) {
      return `SELECT ${quoteSqlString(privilege)} AS privilege, CASE WHEN ${privilegeFunction}(${member}, ${qualified}, ${quoteSqlString(`${privilege} WITH GRANT OPTION`)}) THEN 2 WHEN ${privilegeFunction}(${member}, ${qualified}, ${quoteSqlString(privilege)}) THEN 1 ELSE 0 END AS level`;
    }
    const catalog = input.objectType === "PACKAGE" ? kingbasePackageCatalog(input) : kingbaseRoutineCatalog(input);
    return `SELECT ${quoteSqlString(privilege)} AS privilege, CASE WHEN EXISTS (SELECT 1 FROM ${catalog} WHERE ${privilegeFunction ?? "has_function_privilege"}(${member}, c.oid, ${quoteSqlString(`${privilege} WITH GRANT OPTION`)})) THEN 2 WHEN EXISTS (SELECT 1 FROM ${catalog} WHERE ${privilegeFunction ?? "has_function_privilege"}(${member}, c.oid, ${quoteSqlString(privilege)})) THEN 1 ELSE 0 END AS level`;
  });
  return `${selects.join("\nUNION ALL\n")};`;
}

function kingbaseRoutineCatalog(input: KingbaseObjectPrivilegeInput): string {
  return `pg_catalog.pg_proc c, sys_catalog.sys_namespace n WHERE c.pronamespace = n.oid AND n.nspname = ${quoteSqlString(input.schema?.trim() ?? "public")} AND c.proname = ${quoteSqlString(input.name.trim())}`;
}

/** 包目录在不同 KES 版本位于 sys_catalog 或 pg_catalog，这里取 V9 的 pg_catalog.sys_package。 */
function kingbasePackageCatalog(input: KingbaseObjectPrivilegeInput): string {
  return `pg_catalog.sys_package c, sys_catalog.sys_namespace n WHERE c.pkgnamespace = n.oid AND n.nspname = ${quoteSqlString(input.schema?.trim() ?? "public")} AND c.pkgname = ${quoteSqlString(input.name.trim())} AND c.pkgtype = ${quoteSqlString("s")}`;
}

export function parseKingbaseObjectPrivileges(result: QueryResult): Record<string, number> {
  const privilegeIndex = kingbaseColumn(result, "privilege");
  const levelIndex = kingbaseColumn(result, "level");
  if (privilegeIndex < 0 || levelIndex < 0) return {};
  const levels: Record<string, number> = {};
  for (const row of result.rows) {
    const privilege = String(row[privilegeIndex] ?? "")
      .trim()
      .toUpperCase();
    const level = Number(row[levelIndex]);
    if (privilege && Number.isFinite(level)) levels[privilege] = level;
  }
  return levels;
}
