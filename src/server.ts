import express from "express";
import path from "path";
import { runLimitMiddleware, submitLimitMiddleware } from "./middleware/rateLimitMiddleware";
import { getProblem, listProblems } from "./ide/problems";
import { judge, verdictFor } from "./ide/judge";
import { getSubmissions, nextSubmissionId, recordSubmission } from "./ide/submissions";
import { config } from "./config";
import { ALGORITHM_IDS } from "./algorithms";
import { RateLimitDecision } from "./algorithms/types";

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

function identityOf(req: express.Request): string {
  return req.header("x-user-id") ?? req.ip ?? req.socket.remoteAddress ?? "anonymous";
}

app.get("/api/meta", (_req, res) => {
  res.json({ algorithms: ALGORITHM_IDS, backend: config.backend });
});

app.get("/api/problems", (_req, res) => {
  res.json(listProblems());
});

app.get("/api/problems/:id", (req, res) => {
  const problem = getProblem(req.params.id);
  if (!problem) return res.status(404).json({ error: "Problem not found" });
  res.json({
    id: problem.id,
    title: problem.title,
    difficulty: problem.difficulty,
    descriptionHtml: problem.descriptionHtml,
    starterCode: problem.starterCode,
    sampleTests: problem.sampleTests,
  });
});

// "Run" - test against the visible sample cases only. Cheap, generous limit.
app.post("/api/run", runLimitMiddleware, (req, res) => {
  const { problemId, code } = req.body ?? {};
  const problem = getProblem(problemId);
  if (!problem) return res.status(404).json({ error: "Problem not found" });
  if (typeof code !== "string" || !code.trim()) {
    return res.status(400).json({ error: "code is required" });
  }

  const results = judge(code, problem.functionName, problem.sampleTests, false);
  res.json({ verdict: verdictFor(results), results });
});

// "Submit" - full judge run against sample + hidden tests. Strictly rate limited.
app.post("/api/submit", submitLimitMiddleware, (req, res) => {
  const { problemId, code } = req.body ?? {};
  const problem = getProblem(problemId);
  if (!problem) return res.status(404).json({ error: "Problem not found" });
  if (typeof code !== "string" || !code.trim()) {
    return res.status(400).json({ error: "code is required" });
  }

  const sampleResults = judge(code, problem.functionName, problem.sampleTests, false);
  const hiddenResults = judge(code, problem.functionName, problem.hiddenTests, true);
  const allResults = [...sampleResults, ...hiddenResults];
  const verdict = verdictFor(allResults);
  const passed = allResults.filter((r) => r.pass).length;

  const decision = (req as express.Request & { rateLimitDecision?: RateLimitDecision })
    .rateLimitDecision;

  recordSubmission({
    id: nextSubmissionId(),
    userId: identityOf(req),
    problemId,
    verdict,
    passed,
    total: allResults.length,
    submittedAt: Date.now(),
    algorithm: decision?.algorithm ?? "unknown",
  });

  res.json({ verdict, passed, total: allResults.length, results: allResults });
});

app.get("/api/submissions", (req, res) => {
  res.json(getSubmissions(identityOf(req)));
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.listen(config.port, () => {
  console.log(`rate-limiter-ide listening on http://localhost:${config.port}`);
  console.log(`backend: ${config.backend}`);
});
