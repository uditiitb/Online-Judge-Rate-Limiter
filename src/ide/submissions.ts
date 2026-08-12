import { Verdict } from "./judge";

export interface Submission {
  id: string;
  userId: string;
  problemId: string;
  verdict: Verdict;
  passed: number;
  total: number;
  submittedAt: number;
  algorithm: string;
}

const submissionsByUser = new Map<string, Submission[]>();

export function recordSubmission(sub: Submission) {
  const list = submissionsByUser.get(sub.userId) ?? [];
  list.unshift(sub); // newest first
  submissionsByUser.set(sub.userId, list.slice(0, 50));
}

export function getSubmissions(userId: string): Submission[] {
  return submissionsByUser.get(userId) ?? [];
}

let counter = 0;
export function nextSubmissionId(): string {
  counter += 1;
  return `sub_${Date.now()}_${counter}`;
}
