// @vitest-environment happy-dom
import { createApp, h, nextTick } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import KingbaseRoleAttributesPanel from "./KingbaseRoleAttributesPanel.vue";
import KingbaseObjectPrivilegesPanel from "./KingbaseObjectPrivilegesPanel.vue";
import KingbaseRoleMembersPanel from "./KingbaseRoleMembersPanel.vue";

const queries = vi.hoisted(() => [] as string[]);
vi.mock("vue-i18n", async (original) => ({ ...(await original<typeof import("vue-i18n")>()), useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/lib/backend/api", () => ({
  executeQuery: async (_id: string, _database: string, sql: string) => {
    queries.push(sql);
    if (sql.includes("rolconnlimit")) {
      return { columns: ["superuser", "createdb", "createrole", "inherit", "login", "replication", "bypassrls", "connection_limit", "valid_until"], rows: [[false, false, true, true, true, false, false, -1, "infinity"]] };
    }
    if (sql.includes("has_table_privilege")) {
      return {
        columns: ["privilege", "level"],
        rows: [
          ["SELECT", 2],
          ["INSERT", 1],
          ["UPDATE", 0],
        ],
      };
    }
    if (sql.includes("WHERE member.rolname")) {
      return {
        columns: ["role", "grantor", "admin_option"],
        rows: [["r_read", "admin", true]],
      };
    }
    if (sql.includes("WHERE parent.rolname")) {
      return { columns: ["role", "admin_option"], rows: [["app_role_child", false]] };
    }
    return { columns: ["line"], rows: [] };
  },
}));

interface Preview {
  sql: string;
  danger?: boolean;
}

const mounted: ReturnType<typeof createApp>[] = [];

function mount(component: unknown, props: Record<string, unknown>, previews: Preview[]) {
  const app = createApp({
    setup() {
      return () => h(component as never, { ...props, open: true, "onUpdate:open": () => {}, onPreview: (payload: Preview) => previews.push(payload) });
    },
  });
  app.mount(document.body.appendChild(document.createElement("div")));
  mounted.push(app);
}

function button(label: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find((item) => item.textContent?.trim() === label) as HTMLButtonElement | undefined;
}

function checkboxByLabel(text: string): HTMLInputElement | undefined {
  return Array.from(document.querySelectorAll("label"))
    .find((label) => label.textContent?.includes(text))
    ?.querySelector("input") as HTMLInputElement | undefined;
}

afterEach(() => {
  for (const app of mounted.splice(0)) app.unmount();
  document.body.replaceChildren();
  queries.length = 0;
});

it("loads KES role attributes and previews an ALTER ROLE with all options", async () => {
  const previews: Preview[] = [];
  mount(KingbaseRoleAttributesPanel, { connectionId: "kes", role: "app_role" }, previews);

  await vi.waitFor(() => expect(queries.some((sql) => sql.includes("rolconnlimit"))).toBe(true));
  await vi.waitFor(() => expect(checkboxByLabel("kingbaseRole.attribute.login")).toBeTruthy());
  expect(button("userAdmin.previewSql")?.disabled).toBe(true);

  const login = checkboxByLabel("kingbaseRole.attribute.login")!;
  login.click();
  await nextTick();
  const createDb = checkboxByLabel("kingbaseRole.attribute.createdb")!;
  createDb.click();
  await nextTick();

  expect(button("userAdmin.previewSql")?.disabled).toBe(false);
  button("userAdmin.previewSql")!.click();
  expect(previews).toHaveLength(1);
  expect(previews[0]).toEqual({
    sql: `ALTER ROLE "app_role" WITH NOSUPERUSER CREATEDB CREATEROLE INHERIT NOLOGIN NOREPLICATION NOBYPASSRLS CONNECTION LIMIT -1 VALID UNTIL 'infinity';`,
    danger: true,
  });
});

it("previews a package EXECUTE grant with WITH GRANT OPTION", async () => {
  const previews: Preview[] = [];
  mount(KingbaseObjectPrivilegesPanel, { connectionId: "kes", role: "app_role", defaultDatabase: "biz" }, previews);

  const nameInput = await vi.waitFor(() => {
    const input = Array.from(document.querySelectorAll("input")).find((candidate) => candidate.placeholder === "kingbaseRole.objectPlaceholder.TABLE");
    expect(input).toBeTruthy();
    return input!;
  });
  nameInput.value = "orders";
  nameInput.dispatchEvent(new Event("input"));
  await nextTick();

  button("INSERT")!.click();
  await nextTick();
  checkboxByLabel("userAdmin.grantOptionHint")!.click();
  await nextTick();

  expect(button("userAdmin.grant")?.disabled).toBe(false);
  button("userAdmin.grant")!.click();
  expect(previews[0]).toEqual({ sql: `GRANT SELECT, INSERT ON TABLE "biz"."orders" TO "app_role" WITH GRANT OPTION;`, danger: false });
});

it("reads effective levels and previews revoke for the current object", async () => {
  const previews: Preview[] = [];
  mount(KingbaseObjectPrivilegesPanel, { connectionId: "kes", role: "app_role" }, previews);

  const nameInput = await vi.waitFor(() => {
    const input = Array.from(document.querySelectorAll("input")).find((candidate) => candidate.placeholder === "kingbaseRole.objectPlaceholder.TABLE");
    expect(input).toBeTruthy();
    return input!;
  });
  nameInput.value = "orders";
  nameInput.dispatchEvent(new Event("input"));
  await nextTick();
  button("kingbaseRole.loadCurrent")!.click();
  await vi.waitFor(() => expect(queries.some((sql) => sql.includes("has_table_privilege"))).toBe(true));
  await vi.waitFor(() => expect(document.body.textContent).toContain("kingbaseRole.levelGrantOption"));
  expect(document.body.textContent).toContain("kingbaseRole.levelGranted");

  button("userAdmin.revoke")!.click();
  expect(previews[0]).toEqual({ sql: `REVOKE SELECT ON TABLE "public"."orders" FROM "app_role";`, danger: true });
});

it("lists role membership and previews grant/revoke of a member role", async () => {
  const previews: Preview[] = [];
  mount(KingbaseRoleMembersPanel, { connectionId: "kes", role: "app_role" }, previews);

  await vi.waitFor(() => expect(document.body.textContent).toContain("r_read"));
  expect(document.body.textContent).toContain("app_role_child");

  const revokeButton = Array.from(document.querySelectorAll("button")).find((item) => item.title === "userAdmin.revoke")!;
  revokeButton.click();
  expect(previews[0]).toEqual({ sql: `REVOKE ADMIN OPTION FOR "r_read" FROM "app_role";`, danger: true });

  const roleInput = document.querySelector("input[placeholder='userAdmin.memberRole']") as HTMLInputElement;
  roleInput.value = "r_write";
  roleInput.dispatchEvent(new Event("input"));
  checkboxByLabel("userAdmin.adminOption")!.click();
  await nextTick();
  button("userAdmin.grant")!.click();
  expect(previews[1]).toEqual({ sql: `GRANT "r_write" TO "app_role" WITH ADMIN OPTION;` });
});
