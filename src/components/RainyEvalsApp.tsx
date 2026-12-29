"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_EVAL_50 } from "@/eval/dataset-50";
import { exportResultsCsv, gradeEvalItem, summarizeEval } from "@/eval/grader";
import { askBuiltInRagBot } from "@/eval/rag-bot";
import type {
  BotTargetId,
  EvalCategory,
  EvalItemResult,
  EvalQuestion,
  GradeVerdict,
} from "@/eval/types";
import { RainBackdrop } from "./RainBackdrop";

const TARGET_META: Array<{ id: BotTargetId; label: string; hint: string }> = [
  {
    id: "builtin_hybrid",
    label: "Careful RAG",
    hint: "Built-in BM25 + TF-IDF cosine via RRF with abstention guardrail",
  },
  {
    id: "builtin_naive",
    label: "Naive Baseline",
    hint: "Single-chunk BM25 without abstention (shows how bad guessing hurts)",
  },
  {
    id: "ask_mcp_live",
    label: "Live ask-mcp",
    hint: "Calls https://ask-mcp.vercel.app/api/mcp over JSON-RPC 2.0",
  },
  {
    id: "custom_http",
    label: "Custom URL",
    hint: "POST { question } → { answer, abstained?, sources? }",
  },
];

const VERDICT_STYLE: Record<
  GradeVerdict,
  { badge: string; dot: string; label: string }
> = {
  correct: {
    badge: "bg-[#eef8f2] text-[#226644] border-[#bfe2cd]",
    dot: "bg-[#2f855a] text-white border-[#2f855a]",
    label: "Correct",
  },
  partial: {
    badge: "bg-[#fdf6e7] text-[#8d5c14] border-[#edd8a7]",
    dot: "bg-[#b7791f] text-white border-[#b7791f]",
    label: "Partial",
  },
  wrong: {
    badge: "bg-[#fbeff1] text-[#9b2739] border-[#ecc2c9]",
    dot: "bg-[#b83246] text-white border-[#b83246]",
    label: "Wrong",
  },
};

export function RainyEvalsApp() {
  const [rainOn, setRainOn] = useState(true);
  const [questions, setQuestions] = useState<EvalQuestion[]>(DEFAULT_EVAL_50);
  const [target, setTarget] = useState<BotTargetId>("builtin_hybrid");
  const [customUrl, setCustomUrl] = useState("");

  const [running, setRunning] = useState(false);
  const [progressCount, setProgressCount] = useState(0);
  const [results, setResults] = useState<EvalItemResult[]>([]);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [verdictFilter, setVerdictFilter] = useState<"all" | GradeVerdict>("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | EvalCategory>("all");
  const [searchText, setSearchText] = useState("");
  const [runError, setRunError] = useState<string | null>(null);

  // Quick single-question sandbox
  const [quickQ, setQuickQ] = useState("");
  const [quickAns, setQuickAns] = useState<{
    question: string;
    answer: string;
    abstained: boolean;
    latencyMs: number;
    sources: string[];
    error?: string;
  } | null>(null);
  const [quickLoading, setQuickLoading] = useState(false);

  // Add custom question panel
  const [showAdd, setShowAdd] = useState(false);
  const [newQ, setNewQ] = useState("");
  const [newExpected, setNewExpected] = useState("");
  const [newFacts, setNewFacts] = useState("");
  const [newCategory, setNewCategory] = useState<EvalCategory>("RAG & Search");
  const [newIsTrick, setNewIsTrick] = useState(false);

  const cancelRef = useRef(false);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const runEvalSuite = useCallback(
    async (overrideTarget?: BotTargetId, overrideQuestions?: EvalQuestion[]) => {
      const activeTarget = overrideTarget ?? target;
      const activeQuestions = overrideQuestions ?? questions;
      if (activeTarget === "custom_http" && !customUrl.trim().startsWith("https://")) {
        setRunError("Please enter a public https:// endpoint URL first.");
        return;
      }

      cancelRef.current = false;
      setRunError(null);
      setRunning(true);
      setResults([]);
      setProgressCount(0);

      const collected: EvalItemResult[] = [];

      // Built-in runs execute super cleanly in small animated waves so you feel the 1→50 tally
      if (activeTarget === "builtin_hybrid" || activeTarget === "builtin_naive") {
        const mode = activeTarget === "builtin_naive" ? "naive" : "hybrid";
        for (let i = 0; i < activeQuestions.length; i += 5) {
          if (cancelRef.current) break;
          const batch = activeQuestions.slice(i, i + 5);
          for (const q of batch) {
            const resp = askBuiltInRagBot(q.question, mode);
            collected.push(gradeEvalItem(q, resp));
          }
          setResults([...collected]);
          setProgressCount(collected.length);
          await new Promise((r) => setTimeout(r, 45));
        }
        setRunning(false);
        return;
      }

      // Remote endpoints run in bounded parallel batches of 5
      const batchSize = 5;
      for (let i = 0; i < activeQuestions.length; i += batchSize) {
        if (cancelRef.current) break;
        const batch = activeQuestions.slice(i, i + batchSize);
        const batchRes = await Promise.all(
          batch.map(async (q) => {
            try {
              const r = await fetch("/api/ask-remote", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  target: activeTarget,
                  question: q.question,
                  customUrl: activeTarget === "custom_http" ? customUrl.trim() : undefined,
                }),
              });
              const data = await r.json();
              if (!r.ok) {
                return gradeEvalItem(q, {
                  answer: "",
                  abstained: false,
                  sources: [],
                  latencyMs: 0,
                  error: data.error || `HTTP ${r.status}`,
                });
              }
              return gradeEvalItem(q, data);
            } catch (err) {
              return gradeEvalItem(q, {
                answer: "",
                abstained: false,
                sources: [],
                latencyMs: 0,
                error: err instanceof Error ? err.message : "Network error",
              });
            }
          })
        );
        collected.push(...batchRes);
        setResults([...collected]);
        setProgressCount(collected.length);
      }

      setRunning(false);
    },
    [target, questions, customUrl]
  );

  // Instant friendly first run with Careful RAG on mount
  useEffect(() => {
    void runEvalSuite("builtin_hybrid", DEFAULT_EVAL_50);
    return () => {
      cancelRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summary = useMemo(() => summarizeEval(results), [results]);

  const filteredResults = useMemo(() => {
    const s = searchText.trim().toLowerCase();
    return results.filter((item) => {
      if (verdictFilter !== "all" && item.verdict !== verdictFilter) return false;
      if (categoryFilter !== "all" && item.question.category !== categoryFilter) return false;
      if (s) {
        return (
          item.question.question.toLowerCase().includes(s) ||
          item.response.answer.toLowerCase().includes(s) ||
          item.question.category.toLowerCase().includes(s)
        );
      }
      return true;
    });
  }, [results, verdictFilter, categoryFilter, searchText]);

  const handleQuickAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickQ.trim();
    if (!q) return;
    setQuickLoading(true);
    try {
      if (target === "builtin_hybrid" || target === "builtin_naive") {
        const res = askBuiltInRagBot(q, target === "builtin_naive" ? "naive" : "hybrid");
        setQuickAns({ question: q, ...res });
      } else {
        const r = await fetch("/api/ask-remote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target, question: q, customUrl: customUrl.trim() || undefined }),
        });
        const data = await r.json();
        setQuickAns({
          question: q,
          answer: data.answer || "",
          abstained: Boolean(data.abstained),
          latencyMs: data.latencyMs || 0,
          sources: data.sources || [],
          error: data.error,
        });
      }
    } finally {
      setQuickLoading(false);
    }
  };

  const handleAddQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQ.trim()) return;
    const nextId = Math.max(0, ...questions.map((q) => q.id)) + 1;
    const parsedFacts = newIsTrick
      ? ["abstain"]
      : newFacts
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
    const added: EvalQuestion = {
      id: nextId,
      category: newIsTrick ? "Trick / Abstain" : newCategory,
      question: newQ.trim(),
      expectedAnswer: newIsTrick ? "Should abstain — out of domain." : newExpected.trim(),
      requiredFacts: parsedFacts.length > 0 ? parsedFacts : newExpected.trim().split(/\s+/).slice(0, 3),
      expectedDocId: null,
      expectAbstain: newIsTrick,
    };
    const updated = [...questions, added];
    setQuestions(updated);
    setNewQ("");
    setNewExpected("");
    setNewFacts("");
    setNewIsTrick(false);
    setShowAdd(false);
  };

  const downloadBlob = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const jumpToQuestion = (id: number) => {
    setVerdictFilter("all");
    setCategoryFilter("all");
    setSearchText("");
    setExpandedId(id);
    window.setTimeout(() => {
      rowRefs.current.get(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  };

  const resultMap = useMemo(() => new Map(results.map((r) => [r.question.id, r])), [results]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Cozy Rainy Overcast Hero Banner */}
      <header
        className="relative overflow-hidden border-b border-[#2c4156] text-white"
        style={{
          background: "linear-gradient(155deg, #2e4358 0%, #3d5670 55%, #4f6c88 100%)",
        }}
      >
        <RainBackdrop active={rainOn} />

        <div className="relative mx-auto max-w-[1160px] px-3.5 py-5 sm:px-8 sm:py-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3 sm:gap-3.5">
              {/* Friendly minimal umbrella SVG */}
              <div className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-sm border border-white/20">
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#f0f6fc"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M22 12a10.06 10.06 0 0 0-20 0Z" />
                  <path d="M12 12v8a2 2 0 0 0 4 0" />
                  <path d="M12 2v1" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                  <h1 className="text-[20px] sm:text-[22px] font-bold tracking-tight text-white">
                    rainy-evals
                  </h1>
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-[11px] text-[#dbe9f6]">
                    {questions.length} questions
                  </span>
                </div>
                <p className="mt-1 max-w-[580px] text-[13px] sm:text-[14px] leading-relaxed text-[#dce8f3]">
                  A calm, friendly scorecard to test how many questions your RAG chatbot gets right — including 10 trick questions to see if it politely declines instead of guessing.
                </p>
              </div>
            </div>

            <div className="flex w-full sm:w-auto items-center gap-2">
              <button
                type="button"
                onClick={() => setRainOn((r) => !r)}
                className="rounded-xl border border-white/25 bg-white/10 px-3 py-2 sm:py-1.5 text-[12px] font-medium text-white backdrop-blur-sm transition hover:bg-white/20"
              >
                {rainOn ? "Rain: On" : "Rain: Off"}
              </button>
              <a
                href="https://github.com/shlndra/rainy-evals"
                target="_blank"
                rel="noreferrer"
                className="rounded-xl border border-white/20 bg-white/10 px-3 py-2 sm:py-1.5 text-[12px] font-medium text-[#e7f1fa] transition hover:bg-white/20"
              >
                GitHub
              </a>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1160px] flex-1 space-y-4 sm:space-y-5 px-3.5 py-4 sm:px-8 sm:py-6">
        {/* Bot Selection & Run Controls */}
        <section className="rounded-2xl border border-[#d3dfe9] bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(30,49,66,0.05)] space-y-3.5 sm:space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {TARGET_META.map((m) => {
                const active = target === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setTarget(m.id);
                      if (m.id !== "custom_http") {
                        void runEvalSuite(m.id);
                      }
                    }}
                    title={m.hint}
                    className={`rounded-xl border px-3 py-2.5 sm:px-3.5 sm:py-2 text-[12.5px] sm:text-[13px] font-medium transition disabled:opacity-50 ${
                      active
                        ? "border-[#2b6cb0] bg-[#edf4fb] text-[#1d4e89]"
                        : "border-[#d3dfe9] bg-[#f7f9fb] text-[#455a6e] hover:border-[#a7bdd0] hover:text-[#1e3142]"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdd((v) => !v)}
                className="flex-1 sm:flex-none rounded-xl border border-[#d3dfe9] bg-white px-3.5 py-2.5 sm:py-2 text-[13px] font-medium text-[#3b5165] transition hover:bg-[#f4f7fa]"
              >
                {showAdd ? "Close Form" : "+ Add Question"}
              </button>
              {running ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="flex-1 sm:flex-none rounded-xl bg-[#b83246] px-4 sm:px-5 py-2.5 sm:py-2 text-[13px] font-semibold text-white transition hover:bg-[#9b2739]"
                >
                  Stop ({progressCount}/{questions.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void runEvalSuite()}
                  className="flex-1 sm:flex-none rounded-xl bg-[#2b6cb0] px-4 sm:px-5 py-2.5 sm:py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-[#235891]"
                >
                  Run {questions.length}-Question Eval
                </button>
              )}
            </div>
          </div>

          <p className="text-[12.5px] text-[#53697d]">
            {TARGET_META.find((m) => m.id === target)?.hint}
          </p>

          {target === "custom_http" && (
            <input
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://your-rag-chatbot.example.com/api/chat"
              className="w-full rounded-xl border border-[#cbd7e3] bg-[#f7f9fb] px-4 py-2.5 font-mono text-[12.5px] text-[#1e3142] focus:border-[#2b6cb0] focus:bg-white focus:outline-none"
            />
          )}

          {runError && (
            <div className="rounded-xl border border-[#ecc2c9] bg-[#fbeff1] px-4 py-2.5 text-[13px] text-[#9b2739]">
              {runError}
            </div>
          )}

          {showAdd && (
            <form
              onSubmit={handleAddQuestion}
              className="space-y-3 rounded-xl border border-[#d3dfe9] bg-[#f5f8fb] p-4"
            >
              <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                <input
                  type="text"
                  value={newQ}
                  onChange={(e) => setNewQ(e.target.value)}
                  placeholder="Write a question to add to the suite…"
                  className="rounded-xl border border-[#cbd7e3] bg-white px-3.5 py-2 text-[13px] focus:border-[#2b6cb0] focus:outline-none"
                  required
                />
                <select
                  value={newCategory}
                  disabled={newIsTrick}
                  onChange={(e) => setNewCategory(e.target.value as EvalCategory)}
                  className="rounded-xl border border-[#cbd7e3] bg-white px-3 py-2 text-[13px] disabled:opacity-50"
                >
                  <option value="Transformers">Transformers</option>
                  <option value="RAG & Search">RAG &amp; Search</option>
                  <option value="Agents & Security">Agents &amp; Security</option>
                  <option value="MCP Protocol">MCP Protocol</option>
                  <option value="System Design">System Design</option>
                </select>
              </div>
              {!newIsTrick && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={newExpected}
                    onChange={(e) => setNewExpected(e.target.value)}
                    placeholder="Ideal reference answer…"
                    className="rounded-xl border border-[#cbd7e3] bg-white px-3.5 py-2 text-[13px] focus:border-[#2b6cb0] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newFacts}
                    onChange={(e) => setNewFacts(e.target.value)}
                    placeholder="Key facts, comma-separated (e.g. overlap, boundary)"
                    className="rounded-xl border border-[#cbd7e3] bg-white px-3.5 py-2 text-[13px] focus:border-[#2b6cb0] focus:outline-none"
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-[12.5px] text-[#3b5165] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newIsTrick}
                    onChange={(e) => setNewIsTrick(e.target.checked)}
                    className="accent-[#2b6cb0]"
                  />
                  Mark as out-of-domain trick question (expects bot to decline)
                </label>
                <button
                  type="submit"
                  className="rounded-xl bg-[#2f855a] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#266e4a]"
                >
                  Save to Suite
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Big Friendly Scorecard + 50-Raindrop Grid */}
        <section className="grid gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="min-w-0 rounded-2xl border border-[#d3dfe9] bg-white p-4 sm:p-6 shadow-[0_1px_3px_rgba(30,49,66,0.05)] space-y-4 sm:space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#60768b]">
                  Scorecard
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                  <span className="font-mono text-[36px] sm:text-[44px] font-bold leading-none tracking-tight text-[#1e3142] tabular-nums">
                    {summary.correct}
                  </span>
                  <span className="font-mono text-[19px] sm:text-[22px] text-[#6b8094] tabular-nums">
                    / {questions.length}
                  </span>
                  <span className="rounded-full bg-[#eef8f2] border border-[#bfe2cd] px-2.5 py-0.5 font-mono text-[12px] font-semibold text-[#226644] tabular-nums">
                    {results.length > 0 ? `${Math.round(summary.accuracy * 100)}%` : "0%"}
                  </span>
                </div>
                <p className="mt-2 text-[13.5px] leading-relaxed text-[#455a6e]">
                  {running
                    ? `Checking question ${progressCount} of ${questions.length}…`
                    : results.length > 0
                    ? summary.friendlyNote
                    : "Press Run to evaluate all 50 questions."}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={results.length === 0}
                  onClick={() =>
                    downloadBlob(
                      `rainy-evals-${target}.csv`,
                      exportResultsCsv(results),
                      "text/csv;charset=utf-8"
                    )
                  }
                  className="rounded-xl border border-[#d3dfe9] bg-[#f7f9fb] px-3 py-1.5 text-[12px] font-medium text-[#3b5165] hover:bg-[#edf2f7] disabled:opacity-40"
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  disabled={results.length === 0}
                  onClick={() =>
                    downloadBlob(
                      `rainy-evals-${target}.json`,
                      JSON.stringify({ target, summary, results }, null, 2),
                      "application/json"
                    )
                  }
                  className="rounded-xl border border-[#d3dfe9] bg-[#f7f9fb] px-3 py-1.5 text-[12px] font-medium text-[#3b5165] hover:bg-[#edf2f7] disabled:opacity-40"
                >
                  Export JSON
                </button>
              </div>
            </div>

            {/* Compact pill breakdown */}
            <div className="flex flex-wrap gap-2 text-[12px] font-mono tabular-nums">
              <span className="rounded-lg bg-[#eef8f2] px-2.5 py-1 text-[#226644]">
                {summary.correct} correct
              </span>
              <span className="rounded-lg bg-[#fdf6e7] px-2.5 py-1 text-[#8d5c14]">
                {summary.partial} partial
              </span>
              <span className="rounded-lg bg-[#fbeff1] px-2.5 py-1 text-[#9b2739]">
                {summary.wrong} wrong
              </span>
              <span className="rounded-lg bg-[#edf4fb] px-2.5 py-1 text-[#1d4e89]">
                {summary.trickCaught}/{summary.trickTotal} traps caught
              </span>
              <span className="rounded-lg bg-[#f3f6f9] px-2.5 py-1 text-[#455a6e]">
                {summary.avgLatencyMs.toFixed(1)}ms avg
              </span>
            </div>

            {/* Category Accuracy Bars */}
            <div className="grid gap-3 border-t border-[#e7eef4] pt-4 sm:grid-cols-2">
              {summary.byCategory.map((cat) => (
                <div key={cat.category} className="space-y-1">
                  <div className="flex justify-between text-[12px]">
                    <span className="font-medium text-[#2c4257]">{cat.category}</span>
                    <span className="font-mono text-[#53697d] tabular-nums">
                      {cat.correct}/{cat.total} ({Math.round(cat.accuracy * 100)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#e8eef3]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(cat.accuracy > 0 ? 4 : 0, cat.accuracy * 100)}%`,
                        backgroundColor:
                          cat.accuracy >= 0.8
                            ? "#2f855a"
                            : cat.accuracy >= 0.5
                            ? "#b7791f"
                            : "#b83246",
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Interactive 50-Drop Matrix */}
          <div className="min-w-0 rounded-2xl border border-[#d3dfe9] bg-white p-4 sm:p-6 shadow-[0_1px_3px_rgba(30,49,66,0.05)] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[14px] font-semibold text-[#1e3142]">
                  Question Map (#1–#{questions.length})
                </h2>
                <p className="text-[12px] text-[#60768b]">
                  Click any raindrop tile to jump right to that answer.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
              {questions.map((q) => {
                const res = resultMap.get(q.id);
                const cls = res
                  ? VERDICT_STYLE[res.verdict].dot
                  : "bg-[#f0f4f8] text-[#7a8fa3] border-[#dce5ee]";
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => jumpToQuestion(q.id)}
                    title={`#${q.id} (${q.category}): ${q.question}`}
                    className={`flex h-9 sm:h-8 w-full items-center justify-center rounded-lg border font-mono text-[11.5px] sm:text-[11px] font-semibold transition hover:scale-105 tabular-nums ${cls}`}
                  >
                    {q.id}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11.5px] text-[#53697d]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#2f855a]" /> Correct
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#b7791f]" /> Partial
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#b83246]" /> Wrong
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#f0f4f8] border border-[#dce5ee]" /> Waiting
              </span>
            </div>
          </div>
        </section>

        {/* Friendly Quick Ask Sandbox */}
        <section className="rounded-2xl border border-[#d3dfe9] bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(30,49,66,0.05)] space-y-3">
          <form onSubmit={(e) => void handleQuickAsk(e)} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={quickQ}
              onChange={(e) => setQuickQ(e.target.value)}
              placeholder="Try your own question against the active RAG chatbot…"
              className="min-w-0 flex-1 rounded-xl border border-[#cbd7e3] bg-[#f7f9fb] px-4 py-2.5 sm:py-2 text-[13.5px] text-[#1e3142] focus:border-[#2b6cb0] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={quickLoading || !quickQ.trim()}
              className="w-full sm:w-auto rounded-xl border border-[#2b6cb0] bg-[#edf4fb] px-4 py-2.5 sm:py-2 text-[13px] font-semibold text-[#1d4e89] hover:bg-[#dceaf7] disabled:opacity-45"
            >
              {quickLoading ? "Asking…" : "Ask Bot"}
            </button>
          </form>

          {quickAns && (
            <div className="rounded-xl border border-[#dbe5ee] bg-[#f7f9fb] p-3.5 text-[13px] space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-mono text-[#53697d]">
                <span className={quickAns.abstained ? "text-[#b7791f] font-semibold" : "text-[#2f855a] font-semibold"}>
                  {quickAns.error
                    ? "Error"
                    : quickAns.abstained
                    ? "Politely abstained"
                    : "Answered"}
                </span>
                <span>{quickAns.latencyMs.toFixed(1)}ms</span>
              </div>
              <p className="text-[#1e3142] leading-relaxed">
                {quickAns.error || quickAns.answer}
              </p>
            </div>
          )}
        </section>

        {/* Detailed 50-Question Results List */}
        <section className="rounded-2xl border border-[#d3dfe9] bg-white shadow-[0_1px_3px_rgba(30,49,66,0.05)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5ecf2] bg-[#f7f9fb] px-3.5 py-3 sm:px-5 sm:py-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "correct", "partial", "wrong"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVerdictFilter(v)}
                  className={`rounded-lg border px-3 py-1.5 sm:py-1 text-[12px] font-medium capitalize transition ${
                    verdictFilter === v
                      ? "border-[#1e3142] bg-[#1e3142] text-white"
                      : "border-[#d3dfe9] bg-white text-[#455a6e] hover:border-[#a7bdd0]"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>

            <div className="flex w-full sm:w-auto flex-col sm:flex-row sm:items-center gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as "all" | EvalCategory)}
                className="w-full sm:w-auto rounded-lg border border-[#d3dfe9] bg-white px-2.5 py-2 sm:py-1.5 text-[12px] text-[#3b5165]"
              >
                <option value="all">All categories</option>
                <option value="Transformers">Transformers</option>
                <option value="RAG & Search">RAG &amp; Search</option>
                <option value="Agents & Security">Agents &amp; Security</option>
                <option value="MCP Protocol">MCP Protocol</option>
                <option value="System Design">System Design</option>
                <option value="Trick / Abstain">Trick / Abstain</option>
              </select>
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search questions…"
                className="w-full sm:w-[190px] rounded-lg border border-[#d3dfe9] bg-white px-3 py-2 sm:py-1.5 text-[12px] text-[#1e3142] focus:border-[#2b6cb0] focus:outline-none"
              />
            </div>
          </div>

          <div className="divide-y divide-[#eaf0f5]">
            {filteredResults.length === 0 ? (
              <div className="p-10 text-center text-[13.5px] text-[#60768b]">
                {running ? "Collecting answers…" : "No questions match this filter."}
              </div>
            ) : (
              filteredResults.map((item) => {
                const st = VERDICT_STYLE[item.verdict];
                const isOpen = expandedId === item.question.id;
                return (
                  <div
                    key={item.question.id}
                    ref={(el) => {
                      if (el) rowRefs.current.set(item.question.id, el);
                    }}
                    className={isOpen ? "bg-[#f9fbfd]" : "bg-white"}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : item.question.id)}
                      className="flex w-full items-start sm:items-center justify-between gap-2.5 sm:gap-3 px-3.5 py-3.5 sm:px-5 text-left transition hover:bg-[#f5f8fb]"
                    >
                      <div className="flex min-w-0 items-start sm:items-center gap-2.5 sm:gap-3">
                        <span className="w-7 shrink-0 pt-0.5 sm:pt-0 font-mono text-[11.5px] sm:text-[12px] text-[#6b8094] tabular-nums">
                          #{item.question.id}
                        </span>
                        <div className="min-w-0">
                          <div className="line-clamp-2 sm:truncate text-[13.5px] font-medium text-[#1e3142]">
                            {item.question.question}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-[#60768b]">
                            {item.question.category} · {item.reason}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="hidden sm:inline font-mono text-[11px] text-[#6b8094] tabular-nums">
                          {item.response.latencyMs.toFixed(1)}ms
                        </span>
                        <span
                          className={`rounded-lg border px-2.5 py-0.5 text-[11.5px] font-semibold ${st.badge}`}
                        >
                          {st.label}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="space-y-3 border-t border-[#eaf0f5] px-3.5 py-4 sm:px-5 text-[13px]">
                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="rounded-xl border border-[#d9e4ee] bg-white p-3.5 space-y-1">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#60768b]">
                              Chatbot&apos;s Answer
                            </div>
                            <p className="leading-relaxed text-[#1e3142]">
                              {item.response.error || item.response.answer || "(empty response)"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#d9e4ee] bg-white p-3.5 space-y-1">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#60768b]">
                              Expected Reference
                            </div>
                            <p className="leading-relaxed text-[#3b5165]">
                              {item.question.expectedAnswer}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                          {item.matchedFacts.map((f) => (
                            <span
                              key={`m-${f}`}
                              className="rounded-full border border-[#bfe2cd] bg-[#eef8f2] px-2.5 py-0.5 text-[#226644]"
                            >
                              ✓ {f}
                            </span>
                          ))}
                          {item.missingFacts.map((f) => (
                            <span
                              key={`x-${f}`}
                              className="rounded-full border border-[#ecc2c9] bg-[#fbeff1] px-2.5 py-0.5 text-[#9b2739]"
                            >
                              × {f}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-[#d3dfe9] bg-white/80">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-2 px-3.5 py-3.5 text-[12px] text-[#60768b] sm:px-8">
          <span>
            rainy-evals — transparent multi-signal grading (fact coverage, answer similarity, citations, abstention) · MIT License
          </span>
          <a
            href="https://github.com/shlndra/rainy-evals"
            target="_blank"
            rel="noreferrer"
            className="hover:text-[#1e3142]"
          >
            github.com/shlndra/rainy-evals
          </a>
        </div>
      </footer>
    </div>
  );
}
