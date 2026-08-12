import vm from "node:vm";
import { TestCase, compare } from "./problems";

export interface JudgedTest {
  input: unknown[];
  expected: unknown;
  actual?: unknown;
  pass: boolean;
  error?: string;
  hidden: boolean;
}

/**
 * Runs user-submitted code against a set of test cases.
 *
 * SECURITY NOTE: Node's `vm` module is NOT a real security boundary - a
 * determined user can escape it. This is fine for a portfolio/demo project
 * where the point is the rate limiter, not sandboxing. A production judge
 * (LeetCode, Judge0, HackerRank) runs untrusted code in a throwaway
 * container/microVM (gVisor, Firecracker) with no network and a hard
 * CPU/memory/time ceiling - never in-process like this.
 */
export function judge(
  code: string,
  functionName: string,
  tests: TestCase[],
  hidden: boolean,
  timeoutMs = 2000
): JudgedTest[] {
  return tests.map(({ input, expected }) => {
    try {
      const sandbox: Record<string, unknown> = {};
      vm.createContext(sandbox);

      const script = new vm.Script(
        `${code}\n;this.__result = ${functionName}(...${JSON.stringify(input)});`,
        { filename: "submission.js" }
      );
      script.runInContext(sandbox, { timeout: timeoutMs });

      const actual = sandbox.__result;
      return { input, expected, actual, pass: compare(actual, expected), hidden };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { input, expected, pass: false, error: message, hidden };
    }
  });
}

export type Verdict =
  | "Accepted"
  | "Wrong Answer"
  | "Runtime Error"
  | "Time Limit Exceeded";

export function verdictFor(results: JudgedTest[]): Verdict {
  const timeout = results.find((r) => r.error?.toLowerCase().includes("timed out"));
  if (timeout) return "Time Limit Exceeded";
  const errored = results.find((r) => r.error);
  if (errored) return "Runtime Error";
  const allPass = results.every((r) => r.pass);
  return allPass ? "Accepted" : "Wrong Answer";
}
