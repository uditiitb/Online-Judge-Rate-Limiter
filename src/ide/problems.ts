export interface TestCase {
  input: unknown[];
  expected: unknown;
}

export interface Problem {
  id: string;
  title: string;
  difficulty: "Easy" | "Medium" | "Hard";
  functionName: string;
  descriptionHtml: string;
  starterCode: string;
  /** shown to the user, used by the "Run" button */
  sampleTests: TestCase[];
  /** used only by "Submit", not shown until after judging */
  hiddenTests: TestCase[];
  /** array-order-insensitive comparison (e.g. Two Sum indices) */
  unordered?: boolean;
}

function compare(actual: unknown, expected: unknown, unordered?: boolean): boolean {
  if (unordered && Array.isArray(actual) && Array.isArray(expected)) {
    const a = [...actual].sort();
    const b = [...expected].sort();
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

export { compare };

export const PROBLEMS: Problem[] = [
  {
    id: "two-sum",
    title: "1. Two Sum",
    difficulty: "Easy",
    functionName: "twoSum",
    unordered: true,
    descriptionHtml: `
      <p>Given an array of integers <code>nums</code> and an integer <code>target</code>,
      return the indices of the two numbers that add up to <code>target</code>.</p>
      <p>You may assume each input has exactly one solution, and you may not use the
      same element twice.</p>
      <p><b>Example:</b></p>
      <pre>Input: nums = [2,7,11,15], target = 9
Output: [0,1]
Explanation: nums[0] + nums[1] == 9</pre>
    `,
    starterCode:
`function twoSum(nums, target) {
  // write your solution here
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      if (nums[i] + nums[j] === target) return [i, j];
    }
  }
  return [];
}`,
    sampleTests: [
      { input: [[2, 7, 11, 15], 9], expected: [0, 1] },
      { input: [[3, 2, 4], 6], expected: [1, 2] },
    ],
    hiddenTests: [
      { input: [[3, 3], 6], expected: [0, 1] },
      { input: [[1, 2, 3, 4, 5], 9], expected: [3, 4] },
      { input: [[-1, -2, -3, -4, -5], -8], expected: [2, 4] },
    ],
  },
  {
    id: "valid-palindrome",
    title: "2. Valid Palindrome",
    difficulty: "Easy",
    functionName: "isPalindrome",
    descriptionHtml: `
      <p>Given a string <code>s</code>, return <code>true</code> if it is a palindrome,
      considering only alphanumeric characters and ignoring case.</p>
      <p><b>Example:</b></p>
      <pre>Input: s = "A man, a plan, a canal: Panama"
Output: true</pre>
    `,
    starterCode:
`function isPalindrome(s) {
  // write your solution here
  const clean = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean === clean.split('').reverse().join('');
}`,
    sampleTests: [
      { input: ["A man, a plan, a canal: Panama"], expected: true },
      { input: ["race a car"], expected: false },
    ],
    hiddenTests: [
      { input: [""], expected: true },
      { input: ["0P"], expected: false },
      { input: ["Was it a car or a cat I saw?"], expected: true },
    ],
  },
  {
    id: "fizz-buzz",
    title: "3. Fizz Buzz",
    difficulty: "Easy",
    functionName: "fizzBuzz",
    descriptionHtml: `
      <p>Given an integer <code>n</code>, return a string array <code>answer</code>
      (1-indexed) where:</p>
      <ul>
        <li><code>answer[i] == "FizzBuzz"</code> if <code>i</code> is divisible by 3 and 5.</li>
        <li><code>answer[i] == "Fizz"</code> if <code>i</code> is divisible by 3.</li>
        <li><code>answer[i] == "Buzz"</code> if <code>i</code> is divisible by 5.</li>
        <li><code>answer[i] == String(i)</code> otherwise.</li>
      </ul>
    `,
    starterCode:
`function fizzBuzz(n) {
  // write your solution here
  const out = [];
  for (let i = 1; i <= n; i++) {
    if (i % 15 === 0) out.push("FizzBuzz");
    else if (i % 3 === 0) out.push("Fizz");
    else if (i % 5 === 0) out.push("Buzz");
    else out.push(String(i));
  }
  return out;
}`,
    sampleTests: [
      { input: [3], expected: ["1", "2", "Fizz"] },
      { input: [5], expected: ["1", "2", "Fizz", "4", "Buzz"] },
    ],
    hiddenTests: [
      { input: [1], expected: ["1"] },
      { input: [15], expected: ["1","2","Fizz","4","Buzz","Fizz","7","8","Fizz","Buzz","11","Fizz","13","14","FizzBuzz"] },
    ],
  },
];

export function getProblem(id: string): Problem | undefined {
  return PROBLEMS.find((p) => p.id === id);
}

export function listProblems() {
  return PROBLEMS.map(({ id, title, difficulty }) => ({ id, title, difficulty }));
}
