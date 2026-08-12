import { judge, verdictFor } from "../src/ide/judge";
import { getProblem } from "../src/ide/problems";

describe("judge", () => {
  it("grades a correct Two Sum solution as Accepted", () => {
    const problem = getProblem("two-sum")!;
    const results = judge(problem.starterCode, problem.functionName, [
      ...problem.sampleTests,
      ...problem.hiddenTests,
    ], false);
    expect(verdictFor(results)).toBe("Accepted");
    expect(results.every((r) => r.pass)).toBe(true);
  });

  it("grades a wrong solution as Wrong Answer", () => {
    const problem = getProblem("two-sum")!;
    const badCode = `function twoSum(nums, target) { return [0, 0]; }`;
    const results = judge(badCode, problem.functionName, problem.sampleTests, false);
    expect(verdictFor(results)).toBe("Wrong Answer");
  });

  it("grades broken code as Runtime Error", () => {
    const problem = getProblem("two-sum")!;
    const brokenCode = `function twoSum(nums, target) { throw new Error("boom"); }`;
    const results = judge(brokenCode, problem.functionName, problem.sampleTests, false);
    expect(verdictFor(results)).toBe("Runtime Error");
    expect(results[0].error).toContain("boom");
  });

  it("grades an infinite loop as Time Limit Exceeded", () => {
    const problem = getProblem("two-sum")!;
    const infiniteCode = `function twoSum(nums, target) { while(true) {} }`;
    const results = judge(infiniteCode, problem.functionName, [problem.sampleTests[0]], false, 200);
    expect(verdictFor(results)).toBe("Time Limit Exceeded");
  }, 10000);
});
