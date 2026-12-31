/**
 * 「运行到光标行」的计划：决定目标行要不要临时断点。
 *
 * 光标行本身没有断点时，必须先放一个**临时**断点，程序才可能停在那一行；停下（或
 * 运行结束）后由调用方删掉它，源码视图里不留常驻断点。光标行已经有用户断点时直接
 * 恢复执行即可，此时不能删除别人的断点。
 *
 * 校验放在这里而不是 store 里，是为了让非法输入（无光标行、程序没停住）有明确的
 * 拒绝路径，而不是发一条注定失败的调试请求。
 */
export interface RunToCursorInput {
  /** 源码编辑器里的 1 基光标行；没有光标时为 null。 */
  line: number | null;
  /** 当前调试对象上已有的断点行。 */
  breakpointLines: readonly number[];
  /** 调试器是否正停在断点上（运行中/已结束都不允许运行到光标）。 */
  stopped: boolean;
}

export interface RunToCursorPlan {
  line: number;
  /** true 表示需要临时断点，且必须在恢复执行后删除。 */
  temporary: boolean;
}

export function planRunToCursor(input: RunToCursorInput): RunToCursorPlan {
  const line = input.line;
  if (line === null || !Number.isInteger(line) || line < 1) throw new Error("no cursor line to run to");
  if (!input.stopped) throw new Error("the debuggee is not stopped");
  return { line, temporary: !input.breakpointLines.includes(line) };
}
