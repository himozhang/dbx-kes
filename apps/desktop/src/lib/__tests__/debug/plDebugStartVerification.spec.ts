import { describe, expect, it } from "vitest";
import { plDebugStartPreparation, verifyDirectPlDebugTarget } from "@/lib/debug/plDebugStartVerification";
import type { PlDebugInspectResult, PlDebugTargetSignature } from "@/lib/debug/plDebugProtocol";

const signature: PlDebugTargetSignature = {
  schema: "public",
  objectName: "p_demo",
  packageName: null,
  objectType: "PROCEDURE",
  objectId: "42",
  subprogramId: 0,
  status: "VALID",
  arguments: [{ name: "p_id", position: 1, sequence: 1, dataLevel: 0, mode: "IN", type: "integer", typeOwner: null, typeName: null, typeSubname: null, defaulted: null }],
};

const keyOf = (candidate: PlDebugTargetSignature) => `${candidate.schema}.${candidate.objectName}`;

function candidateOf(overrides: { status?: string | null; parameterTransport?: "implemented" | "not_implemented"; signature?: PlDebugTargetSignature } = {}) {
  return {
    signature: overrides.signature ?? { ...signature, status: overrides.status ?? signature.status },
    parameters: [],
    returnValue: null,
    parameterTransport: overrides.parameterTransport ?? ("implemented" as const),
  };
}

function inspectedWith(overrides: { capabilities?: Record<string, unknown>; candidates?: ReturnType<typeof candidateOf>[] | null } = {}): PlDebugInspectResult {
  return {
    connectionRevision: "rev-1",
    capabilities: overrides.capabilities ?? { supported: true },
    ...(overrides.candidates === null ? {} : { targetPreview: { schema: "public", state: "available" as const, candidates: overrides.candidates ?? [candidateOf()] } }),
  };
}

describe("plDebugStartPreparation", () => {
  it("只有存在调试编译通道的方言才做编译准备", () => {
    expect(plDebugStartPreparation("oracle")).toBe("compile");
    expect(plDebugStartPreparation("oceanbase-oracle")).toBe("compile");
  });

  it("Kingbase 与未知方言直接附着，不做编译准备", () => {
    expect(plDebugStartPreparation("kingbase")).toBe("direct");
    expect(plDebugStartPreparation(undefined)).toBe("direct");
  });
});

describe("verifyDirectPlDebugTarget", () => {
  it("候选签名与启动请求一致时通过", () => {
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith(), signature, keyOf })).toEqual({ ok: true, signature: { ...signature, status: "VALID" } });
  });

  it("智能体不支持调试时报告不支持并带上原因", () => {
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith({ capabilities: { supported: false, reason: "需安装 plsql_pldbgapi" } }), signature, keyOf })).toEqual({
      ok: false,
      reason: "unsupported",
      message: "需安装 plsql_pldbgapi",
    });
  });

  it("元数据没有候选例程时视为对象已变化", () => {
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith(), signature: { ...signature, objectName: "p_gone" }, keyOf })).toEqual({ ok: false, reason: "changed" });
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith({ candidates: null }), signature, keyOf })).toEqual({ ok: false, reason: "changed" });
  });

  it("例程状态不是 VALID 时拒绝启动", () => {
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith({ candidates: [candidateOf({ status: "INVALID" })] }), signature, keyOf })).toEqual({ ok: false, reason: "invalid" });
  });

  it("参数传输未实现时拒绝启动", () => {
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith({ candidates: [candidateOf({ parameterTransport: "not_implemented" })] }), signature, keyOf })).toEqual({ ok: false, reason: "transport" });
  });

  it("签名键命中但定义已变时拒绝启动", () => {
    expect(verifyDirectPlDebugTarget({ inspected: inspectedWith(), signature: { ...signature, objectId: "99" }, keyOf })).toEqual({ ok: false, reason: "changed" });
  });
});
