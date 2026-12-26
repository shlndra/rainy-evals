import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_EVAL_50 } from "../dataset-50";
import { exportResultsCsv, gradeEvalItem, summarizeEval } from "../grader";
import { askBuiltInRagBot } from "../rag-bot";

describe("50-question evaluation dataset", () => {
  it("contains exactly 50 questions (40 in-domain + 10 abstention traps)", () => {
    assert.equal(DEFAULT_EVAL_50.length, 50);
    assert.equal(DEFAULT_EVAL_50.filter((q) => !q.expectAbstain).length, 40);
    assert.equal(DEFAULT_EVAL_50.filter((q) => q.expectAbstain).length, 10);
    const ids = new Set(DEFAULT_EVAL_50.map((q) => q.id));
    assert.equal(ids.size, 50);
  });
});

describe("RAG chatbot & deterministic grader", () => {
  it("scores Hybrid RAG + Abstention substantially higher than the Naive BM25 baseline", () => {
    const hybridResults = DEFAULT_EVAL_50.map((q) => gradeEvalItem(q, askBuiltInRagBot(q.question, "hybrid")));
    const naiveResults = DEFAULT_EVAL_50.map((q) => gradeEvalItem(q, askBuiltInRagBot(q.question, "naive")));

    const hybridSummary = summarizeEval(hybridResults);
    const naiveSummary = summarizeEval(naiveResults);

    assert.equal(hybridSummary.total, 50);
    assert.ok(
      hybridSummary.correct > naiveSummary.correct,
      `Expected hybrid (${hybridSummary.correct}/50) > naive (${naiveSummary.correct}/50)`
    );
    assert.ok(hybridSummary.trickCaught >= 9, `Expected >=9/10 trick questions caught, got ${hybridSummary.trickCaught}`);
    assert.equal(naiveSummary.trickCaught, 0, "Naive baseline should fail all trick questions");

    const csv = exportResultsCsv(hybridResults);
    assert.equal(csv.split("\n").length, 51);
  });

  it("grades exact refusal phrases as passing on abstention questions", () => {
    const trap = DEFAULT_EVAL_50[40];
    const res = gradeEvalItem(trap, {
      answer: "I do not have sufficient grounded context in the documents to answer that.",
      abstained: false,
      sources: [],
      latencyMs: 12,
    });
    assert.equal(res.verdict, "correct");
  });
});
