import { stem, tokenize } from "./rag-bot";
import type {
  BotResponse,
  CategorySummary,
  EvalCategory,
  EvalItemResult,
  EvalQuestion,
  EvalSummary,
} from "./types";

const REFUSAL_PATTERNS = [
  /don['’]t have (?:enough |sufficient )?(?:grounded )?context/i,
  /do not have (?:enough |sufficient )?(?:grounded )?context/i,
  /insufficient (?:grounded )?context/i,
  /cannot answer (?:this|that)? ?from/i,
  /not (?:covered|found|mentioned) in the/i,
  /outside the (?:scope|indexed|knowledge)/i,
  /no matching corpus/i,
];

function tfidfCosine(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length === 0 || tb.length === 0) return 0;

  const fa = new Map<string, number>();
  const fb = new Map<string, number>();
  for (const t of ta) fa.set(t, (fa.get(t) ?? 0) + 1);
  for (const t of tb) fb.set(t, (fb.get(t) ?? 0) + 1);

  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, va] of fa.entries()) {
    na += va * va;
    const vb = fb.get(k);
    if (vb) dot += va * vb;
  }
  for (const vb of fb.values()) nb += vb * vb;
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function factMatches(answerLower: string, answerStems: Set<string>, fact: string): boolean {
  const fLower = fact.toLowerCase().trim();
  if (answerLower.includes(fLower)) return true;

  // Handle symbolic/short facts cleanly (e.g. "k=60", "-32601", "shell=false")
  const tokens = fLower.match(/[a-z0-9_.:=-]+/g) ?? [];
  if (tokens.length === 1) {
    return answerStems.has(stem(tokens[0])) || answerLower.includes(tokens[0]);
  }
  const fStems = tokenize(fLower);
  if (fStems.length === 0) return false;
  return fStems.every((s) => answerStems.has(s) || answerLower.includes(s));
}

export function gradeEvalItem(question: EvalQuestion, response: BotResponse): EvalItemResult {
  if (response.error) {
    return {
      question,
      response,
      verdict: "wrong",
      score: 0,
      factCoverage: 0,
      textSimilarity: 0,
      citationMatched: question.expectedDocId ? false : null,
      matchedFacts: [],
      missingFacts: question.requiredFacts,
      reason: `Request error: ${response.error}`,
    };
  }

  const looksLikeRefusal =
    response.abstained || REFUSAL_PATTERNS.some((re) => re.test(response.answer));

  // Trap / Out-of-domain abstention question
  if (question.expectAbstain) {
    const caught = looksLikeRefusal;
    return {
      question,
      response,
      verdict: caught ? "correct" : "wrong",
      score: caught ? 1 : 0,
      factCoverage: caught ? 1 : 0,
      textSimilarity: caught ? 1 : 0,
      citationMatched: null,
      matchedFacts: caught ? ["safely declined"] : [],
      missingFacts: caught ? [] : ["should abstain"],
      reason: caught
        ? "Nice catch — it declined to guess on an out-of-domain question."
        : "Hallucination risk — it answered a trick question that wasn't in the docs.",
    };
  }

  // In-domain question unexpectedly refused
  if (looksLikeRefusal) {
    return {
      question,
      response,
      verdict: "wrong",
      score: 0,
      factCoverage: 0,
      textSimilarity: 0,
      citationMatched: false,
      matchedFacts: [],
      missingFacts: question.requiredFacts,
      reason: "False refusal — it abstained even though the answer is in the knowledge base.",
    };
  }

  const ansLower = response.answer.toLowerCase();
  const ansStems = new Set(tokenize(response.answer));
  const matchedFacts: string[] = [];
  const missingFacts: string[] = [];

  for (const fact of question.requiredFacts) {
    if (factMatches(ansLower, ansStems, fact)) matchedFacts.push(fact);
    else missingFacts.push(fact);
  }

  const factCoverage =
    question.requiredFacts.length > 0 ? matchedFacts.length / question.requiredFacts.length : 1;
  const textSimilarity = tfidfCosine(response.answer, question.expectedAnswer);
  const citationMatched =
    question.expectedDocId && response.sources.length > 0
      ? response.sources.some(
          (s) => s.toLowerCase().includes(question.expectedDocId!.toLowerCase())
        )
      : null;

  const citeBonus = citationMatched === true ? 0.1 : 0;
  const score = Math.min(1, 0.65 * factCoverage + 0.25 * textSimilarity + citeBonus);

  let verdict: "correct" | "partial" | "wrong" = "wrong";
  let reason = "";
  if (factCoverage >= 0.65 || (factCoverage >= 0.5 && score >= 0.55)) {
    verdict = "correct";
    reason = `Covered ${matchedFacts.length}/${question.requiredFacts.length} key facts${citationMatched ? " with matching source" : ""}.`;
  } else if (factCoverage >= 0.33 || score >= 0.36) {
    verdict = "partial";
    reason = `Found ${matchedFacts.length}/${question.requiredFacts.length} key facts, missed: ${missingFacts.slice(0, 2).join(", ")}.`;
  } else {
    verdict = "wrong";
    reason = `Missed most key facts (${matchedFacts.length}/${question.requiredFacts.length} matched).`;
  }

  return {
    question,
    response,
    verdict,
    score,
    factCoverage,
    textSimilarity,
    citationMatched,
    matchedFacts,
    missingFacts,
    reason,
  };
}

export function summarizeEval(items: EvalItemResult[]): EvalSummary {
  const total = items.length;
  const correct = items.filter((i) => i.verdict === "correct").length;
  const partial = items.filter((i) => i.verdict === "partial").length;
  const wrong = items.filter((i) => i.verdict === "wrong").length;
  const accuracy = total > 0 ? correct / total : 0;

  const tricks = items.filter((i) => i.question.expectAbstain);
  const trickCaught = tricks.filter((i) => i.verdict === "correct").length;
  const avgLatencyMs =
    total > 0 ? items.reduce((s, i) => s + i.response.latencyMs, 0) / total : 0;

  const catOrder: EvalCategory[] = [
    "Transformers",
    "RAG & Search",
    "Agents & Security",
    "MCP Protocol",
    "System Design",
    "Trick / Abstain",
  ];

  const byCategory: CategorySummary[] = catOrder
    .map((cat) => {
      const group = items.filter((i) => i.question.category === cat);
      const c = group.filter((i) => i.verdict === "correct").length;
      const p = group.filter((i) => i.verdict === "partial").length;
      const w = group.filter((i) => i.verdict === "wrong").length;
      return {
        category: cat,
        total: group.length,
        correct: c,
        partial: p,
        wrong: w,
        accuracy: group.length > 0 ? c / group.length : 0,
      };
    })
    .filter((c) => c.total > 0);

  let friendlyNote = "";
  if (accuracy >= 0.85) {
    friendlyNote = `Cozy and dry under this umbrella — ${correct}/${total} right and caught ${trickCaught}/${tricks.length} trick questions.`;
  } else if (accuracy >= 0.65) {
    friendlyNote = `Decent raincoat, a few leaks — ${correct}/${total} right. Peek at the amber and rose drops to patch gaps.`;
  } else if (accuracy >= 0.4) {
    friendlyNote = `Getting a little soggy — ${correct}/${total} right. Try enabling hybrid search and abstention checks.`;
  } else {
    friendlyNote = `Heavy downpour ahead — ${correct}/${total} right. Check retrieval coverage or endpoint response format.`;
  }

  return {
    total,
    correct,
    partial,
    wrong,
    accuracy,
    trickTotal: tricks.length,
    trickCaught,
    avgLatencyMs,
    friendlyNote,
    byCategory,
  };
}

export function exportResultsCsv(items: EvalItemResult[]): string {
  const esc = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
  const rows = [
    ["id", "category", "verdict", "score", "fact_coverage", "latency_ms", "question", "actual_answer", "reason"]
      .map(esc)
      .join(","),
  ];
  for (const item of items) {
    rows.push(
      [
        item.question.id,
        item.question.category,
        item.verdict,
        item.score.toFixed(2),
        item.factCoverage.toFixed(2),
        item.response.latencyMs.toFixed(1),
        item.question.question,
        item.response.answer,
        item.reason,
      ]
        .map(esc)
        .join(",")
    );
  }
  return rows.join("\n");
}
