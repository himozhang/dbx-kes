import { describe, expect, it } from "vitest";
import { planRunToCursor } from "@/lib/debug/plDebugRunToCursor";

describe("planRunToCursor", () => {
  it("光标行没有断点时安排临时断点", () => {
    expect(planRunToCursor({ line: 12, breakpointLines: [3, 7], stopped: true })).toEqual({ line: 12, temporary: true });
  });

  it("光标行已有断点时复用用户断点，不安排删除", () => {
    expect(planRunToCursor({ line: 7, breakpointLines: [3, 7], stopped: true })).toEqual({ line: 7, temporary: false });
  });

  it("没有光标行时拒绝执行", () => {
    expect(() => planRunToCursor({ line: null, breakpointLines: [], stopped: true })).toThrow("no cursor line to run to");
    expect(() => planRunToCursor({ line: 0, breakpointLines: [], stopped: true })).toThrow("no cursor line to run to");
    expect(() => planRunToCursor({ line: 1.5, breakpointLines: [], stopped: true })).toThrow("no cursor line to run to");
  });

  it("调试器没有停住时拒绝执行", () => {
    expect(() => planRunToCursor({ line: 4, breakpointLines: [], stopped: false })).toThrow("the debuggee is not stopped");
  });
});
