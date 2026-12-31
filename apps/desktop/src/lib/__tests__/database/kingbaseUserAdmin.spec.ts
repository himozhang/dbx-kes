import { describe, expect, it } from "vitest";
import type { QueryResult } from "@/types/database";
import {
  KINGBASE_OBJECT_PRIVILEGES,
  kingbaseAlterRoleAttributesSql,
  kingbaseGrantRoleMembershipSql,
  kingbaseObjectGrantSql,
  kingbaseObjectPrivilegesSql,
  kingbaseObjectRevokeSql,
  kingbaseRevokeRoleMembershipSql,
  kingbaseRoleAttributesChanged,
  kingbaseRoleAttributesFallbackSql,
  kingbaseRoleAttributesSql,
  kingbaseRoleHoldersSql,
  kingbaseRoleMembershipsSql,
  parseKingbaseObjectPrivileges,
  parseKingbaseRoleAttributes,
  parseKingbaseRoleMemberships,
  type KingbaseRoleAttributes,
} from "@/lib/database/kingbaseUserAdmin";

function result(columns: string[], rows: unknown[][]): QueryResult {
  return { columns, rows } as unknown as QueryResult;
}

const attributes: KingbaseRoleAttributes = {
  superuser: false,
  createdb: true,
  createrole: true,
  inherit: true,
  login: true,
  replication: false,
  bypassrls: false,
  connectionLimit: 8,
  validUntil: "2027-06-30 23:59:59+08",
};

describe("kingbaseRoleAttributesSql", () => {
  it("按角色名过滤 sys_roles 并转义单引号", () => {
    const sql = kingbaseRoleAttributesSql("o'brien");
    expect(sql).toContain("FROM sys_catalog.sys_roles r");
    expect(sql).toContain("r.rolconnlimit AS connection_limit");
    expect(sql).toContain("r.rolvaliduntil::text AS valid_until");
    expect(sql).toContain("WHERE r.rolname = 'o''brien'");
  });

  it("回退语句只保留各版本都存在的列", () => {
    const sql = kingbaseRoleAttributesFallbackSql("app");
    expect(sql).not.toContain("rolconnlimit");
    expect(sql).not.toContain("rolvaliduntil");
    expect(sql).toContain("r.rolcanlogin AS login");
  });
});

describe("parseKingbaseRoleAttributes", () => {
  it("解析布尔、连接数与有效期", () => {
    const parsed = parseKingbaseRoleAttributes(result(["superuser", "createdb", "createrole", "inherit", "login", "replication", "bypassrls", "connection_limit", "valid_until"], [[false, "t", true, "N", true, false, "n", 8, "2027-06-30 23:59:59+08"]]));
    expect(parsed).toEqual({ superuser: false, createdb: true, createrole: true, inherit: false, login: true, replication: false, bypassrls: false, connectionLimit: 8, validUntil: "2027-06-30 23:59:59+08" });
  });

  it("infinity 有效期与缺失列按不限制处理", () => {
    const parsed = parseKingbaseRoleAttributes(result(["superuser", "login", "connection_limit", "valid_until"], [[true, true, -1, "infinity"]]));
    expect(parsed?.validUntil).toBe("");
    expect(parsed?.connectionLimit).toBe(-1);
    expect(parsed?.createdb).toBe(false);
  });

  it("没有行时不返回属性（角色不存在）", () => {
    expect(parseKingbaseRoleAttributes(result(["superuser"], []))).toBeUndefined();
  });
});

describe("kingbaseAlterRoleAttributesSql", () => {
  it("生成带全部属性的 ALTER ROLE", () => {
    expect(kingbaseAlterRoleAttributesSql("app_role", attributes)).toBe(`ALTER ROLE "app_role" WITH NOSUPERUSER CREATEDB CREATEROLE INHERIT LOGIN NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8 VALID UNTIL '2027-06-30 23:59:59+08';`);
  });

  it("空有效期写成 infinity", () => {
    const sql = kingbaseAlterRoleAttributesSql("app_role", { ...attributes, connectionLimit: -1, validUntil: "" });
    expect(sql).toContain("CONNECTION LIMIT -1 VALID UNTIL 'infinity';");
  });

  it("拒绝非法连接数与有效期，避免拼出无效 SQL", () => {
    expect(() => kingbaseAlterRoleAttributesSql("app", { ...attributes, connectionLimit: 1.5 })).toThrow("Invalid connection limit");
    expect(() => kingbaseAlterRoleAttributesSql("app", { ...attributes, connectionLimit: -2 })).toThrow("Invalid connection limit");
    expect(() => kingbaseAlterRoleAttributesSql("app", { ...attributes, validUntil: "tomorrow" })).toThrow("Invalid valid until");
  });

  it("属性无差异时不产生变更", () => {
    expect(kingbaseRoleAttributesChanged(attributes, { ...attributes })).toBe(false);
    expect(kingbaseRoleAttributesChanged(attributes, { ...attributes, login: false })).toBe(true);
    expect(kingbaseRoleAttributesChanged(attributes, { ...attributes, connectionLimit: 9 })).toBe(true);
  });
});

describe("角色成员关系", () => {
  it("读取成员角色时关联 sys_auth_members 与 sys_roles", () => {
    expect(kingbaseRoleMembershipsSql("app")).toContain("FROM sys_catalog.sys_auth_members m");
    expect(kingbaseRoleMembershipsSql("app")).toContain("WHERE member.rolname = 'app'");
    expect(kingbaseRoleHoldersSql("app")).toContain("WHERE parent.rolname = 'app'");
  });

  it("解析成员角色与 ADMIN OPTION", () => {
    expect(
      parseKingbaseRoleMemberships(
        result(
          ["role", "grantor", "admin_option"],
          [
            ["r_read", "admin", true],
            ["r_write", "", false],
          ],
        ),
      ),
    ).toEqual([
      { role: "r_read", adminOption: true, grantor: "admin" },
      { role: "r_write", adminOption: false },
    ]);
  });

  it("授予与回收语句包含 ADMIN OPTION 与标识符转义", () => {
    expect(kingbaseGrantRoleMembershipSql("r_read", 'app"role', true)).toBe(`GRANT "r_read" TO "app""role" WITH ADMIN OPTION;`);
    expect(kingbaseGrantRoleMembershipSql("r_read", "app", false)).toBe(`GRANT "r_read" TO "app";`);
    expect(kingbaseRevokeRoleMembershipSql("r_read", "app", true)).toBe(`REVOKE ADMIN OPTION FOR "r_read" FROM "app";`);
    expect(kingbaseRevokeRoleMembershipSql("r_read", "app", false)).toBe(`REVOKE "r_read" FROM "app";`);
  });
});

describe("对象权限", () => {
  it("库/模式/表/序列/函数/包使用各自的权限集合", () => {
    expect(KINGBASE_OBJECT_PRIVILEGES.DATABASE).toEqual(["CONNECT", "CREATE", "TEMPORARY"]);
    expect(KINGBASE_OBJECT_PRIVILEGES.SEQUENCE).toEqual(["SELECT", "UPDATE", "USAGE"]);
    expect(KINGBASE_OBJECT_PRIVILEGES.FUNCTION).toEqual(["EXECUTE"]);
    expect(KINGBASE_OBJECT_PRIVILEGES.PACKAGE).toEqual(["EXECUTE"]);
  });

  it("生成 GRANT 时按对象类型选择关键字并过滤非法权限", () => {
    expect(kingbaseObjectGrantSql({ member: "app", objectType: "TABLE", schema: "public", name: "orders", privileges: ["select", "DROP"] })).toBe(`GRANT SELECT ON TABLE "public"."orders" TO "app";`);
    expect(kingbaseObjectGrantSql({ member: "app", objectType: "SEQUENCE", schema: "public", name: "order_seq", privileges: ["USAGE", "SELECT"], grantOption: true })).toBe(`GRANT USAGE, SELECT ON SEQUENCE "public"."order_seq" TO "app" WITH GRANT OPTION;`);
    expect(kingbaseObjectGrantSql({ member: "app", objectType: "PACKAGE", schema: "public", name: "pkg_order", privileges: ["EXECUTE"] })).toBe(`GRANT EXECUTE ON PACKAGE "public"."pkg_order" TO "app";`);
    expect(kingbaseObjectGrantSql({ member: "app", objectType: "DATABASE", name: "biz", privileges: ["CONNECT", "TEMPORARY"] })).toBe(`GRANT CONNECT, TEMPORARY ON DATABASE "biz" TO "app";`);
  });

  it("视图授权复用 TABLE 关键字", () => {
    expect(kingbaseObjectGrantSql({ member: "app", objectType: "VIEW", schema: "public", name: "v_orders", privileges: ["SELECT"] })).toBe(`GRANT SELECT ON TABLE "public"."v_orders" TO "app";`);
  });

  it("生成 REVOKE：包权限带 CASCADE", () => {
    expect(kingbaseObjectRevokeSql({ member: "app", objectType: "PACKAGE", schema: "public", name: "pkg_order", privileges: ["EXECUTE"] })).toBe(`REVOKE EXECUTE ON PACKAGE "public"."pkg_order" FROM "app" CASCADE;`);
    expect(kingbaseObjectRevokeSql({ member: "app", objectType: "TABLE", schema: "public", name: "orders", privileges: ["SELECT"] })).toBe(`REVOKE SELECT ON TABLE "public"."orders" FROM "app";`);
  });

  it("无可用权限时拒绝生成语句", () => {
    expect(() => kingbaseObjectGrantSql({ member: "app", objectType: "TABLE", schema: "public", name: "orders", privileges: [] })).toThrow("No privileges selected");
    expect(() => kingbaseObjectGrantSql({ member: "app", objectType: "TABLE", schema: "public", name: "orders", privileges: ["CONNECT"] })).toThrow("No privileges selected");
  });

  it("读取有效权限时按对象类型选用 has_*_privilege", () => {
    const tableSql = kingbaseObjectPrivilegesSql({ member: "app", objectType: "TABLE", schema: "public", name: "orders" });
    expect(tableSql).toContain("has_table_privilege('app', 'public.orders', 'SELECT WITH GRANT OPTION')");
    expect(tableSql).toContain("has_table_privilege('app', 'public.orders', 'SELECT')");
    expect(kingbaseObjectPrivilegesSql({ member: "app", objectType: "SEQUENCE", schema: "public", name: "s" })).toContain("has_sequence_privilege('app', 'public.s', 'USAGE')");
    expect(kingbaseObjectPrivilegesSql({ member: "app", objectType: "DATABASE", name: "biz" })).toContain("has_database_privilege('app', 'biz', 'CONNECT')");
  });

  it("函数与包通过目录 OID 判定，覆盖重载与包体", () => {
    const functionSql = kingbaseObjectPrivilegesSql({ member: "app", objectType: "FUNCTION", schema: "public", name: "f_order" });
    expect(functionSql).toContain("FROM pg_catalog.pg_proc c, sys_catalog.sys_namespace n");
    expect(functionSql).toContain("has_function_privilege('app', c.oid, 'EXECUTE')");
    const packageSql = kingbaseObjectPrivilegesSql({ member: "app", objectType: "PACKAGE", schema: "public", name: "pkg_order" });
    expect(packageSql).toContain("FROM pg_catalog.sys_package c, sys_catalog.sys_namespace n");
    expect(packageSql).toContain("has_function_privilege('app', c.oid, 'EXECUTE')");
    expect(packageSql).toContain("c.pkgtype = 's'");
  });

  it("解析权限等级为 0/1/2", () => {
    expect(
      parseKingbaseObjectPrivileges(
        result(
          ["privilege", "level"],
          [
            ["SELECT", 2],
            ["update", "1"],
            ["DELETE", 0],
          ],
        ),
      ),
    ).toEqual({ SELECT: 2, UPDATE: 1, DELETE: 0 });
  });
});
