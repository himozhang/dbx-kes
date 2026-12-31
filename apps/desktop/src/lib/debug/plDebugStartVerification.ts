import type { PlDebugInspectResult, PlDebugTargetSignature } from "@/lib/debug/plDebugProtocol";

export type PlDebugStartPreparation = "compile" | "direct";

/**
 * 启动前是否要先做一次 DEBUG 编译。
 *
 * 后端只为 Oracle / OceanBase Oracle 注册了调试编译通道，`debug_compile` 也只有这两个
 * 方言会返回编译预览。Kingbase 的调试器直接附着到 pldbgapi，没有编译预览可核对，
 * 因此按「直接附着」处理，否则启动会停在「编译准备不可用」而无法调试存储过程/函数。
 */
export function plDebugStartPreparation(databaseType?: string | null): PlDebugStartPreparation {
  return databaseType === "oracle" || databaseType === "oceanbase-oracle" ? "compile" : "direct";
}

export type PlDebugStartVerification = { ok: true; signature: PlDebugTargetSignature } | { ok: false; reason: "unsupported" | "invalid" | "transport" | "changed"; message?: string };

/**
 * 直接附着前的最后一次核对：智能体仍支持调试、候选例程仍在、状态有效、参数可传输，
 * 且定义与启动面板上的签名完全一致。任何一项不满足都不启动，避免附着到其他对象。
 */
export function verifyDirectPlDebugTarget(input: { inspected: PlDebugInspectResult; signature: PlDebugTargetSignature; keyOf: (signature: PlDebugTargetSignature) => string }): PlDebugStartVerification {
  const { inspected, signature, keyOf } = input;
  if (inspected.capabilities.supported !== true) {
    const reason = inspected.capabilities.reason;
    return { ok: false, reason: "unsupported", ...(typeof reason === "string" && reason.trim() ? { message: reason } : {}) };
  }
  const key = keyOf(signature);
  const candidate = inspected.targetPreview?.candidates.find((item) => keyOf(item.signature) === key);
  if (!candidate) return { ok: false, reason: "changed" };
  if (candidate.signature.status !== undefined && candidate.signature.status !== "VALID") return { ok: false, reason: "invalid" };
  if (candidate.parameterTransport === "not_implemented") return { ok: false, reason: "transport" };
  if (JSON.stringify(candidate.signature) !== JSON.stringify(signature)) return { ok: false, reason: "changed" };
  return { ok: true, signature: candidate.signature };
}
