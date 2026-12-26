import { KNOWLEDGE_DOCS } from "./corpus";
import type { BotResponse, KnowledgeDoc } from "./types";

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "do", "does",
  "for", "from", "how", "if", "in", "into", "is", "it", "its", "of", "on", "or",
  "that", "the", "their", "then", "there", "these", "they", "this", "to", "was",
  "what", "when", "where", "which", "who", "why", "will", "with", "would", "you",
  "your", "should", "could", "have", "has", "about", "explain", "tell", "give",
]);

export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) w = w.slice(0, -3) + "y";
  else if (w.endsWith("s") && !w.endsWith("ss") && w.length > 4) w = w.slice(0, -1);
  if (w.endsWith("tion") && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith("sion") && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith("ment") && w.length > 5) w = w.slice(0, -4);
  else if (w.endsWith("ing") && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith("ed") && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith("er") && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith("ly") && w.length > 4) w = w.slice(0, -2);
  if (w.endsWith("e") && w.length > 4) w = w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  const matches = text.toLowerCase().match(/[a-z0-9][a-z0-9_./:-]*/g) ?? [];
  for (const raw of matches) {
    const clean = raw.replace(/^[-_.:]+|[-_.:]+$/g, "");
    if (!clean || clean.length < 2 || STOPWORDS.has(clean)) continue;
    out.push(stem(clean));
  }
  return out;
}

interface Chunk {
  docId: string;
  section: string;
  text: string;
  tf: Map<string, number>;
  length: number;
}

function chunkDocs(docs: KnowledgeDoc[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const doc of docs) {
    const sections = doc.content.split(/\n(?=#\s)/);
    for (const sec of sections) {
      const lines = sec.trim().split("\n");
      const heading = lines[0]?.replace(/^#+\s*/, "").trim() || doc.title;
      const body = lines.slice(1).join(" ").trim();
      if (!body) continue;
      const toks = tokenize(`${doc.title} ${heading} ${body}`);
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      chunks.push({ docId: doc.id, section: heading, text: body, tf, length: toks.length });
    }
  }
  return chunks;
}

const CHUNKS = chunkDocs(KNOWLEDGE_DOCS);
const DF = new Map<string, number>();
for (const c of CHUNKS) {
  for (const k of c.tf.keys()) DF.set(k, (DF.get(k) ?? 0) + 1);
}
const AVG_LEN = CHUNKS.reduce((s, c) => s + c.length, 0) / Math.max(1, CHUNKS.length);

function splitSents(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);
}

/**
 * Built-in RAG chatbot used for instant zero-key benchmarking.
 *   - mode="hybrid": BM25 + TF-IDF cosine via RRF + abstention guardrail (careful bot)
 *   - mode="naive":  single-chunk BM25 without abstention guardrail (baseline to contrast!)
 */
export function askBuiltInRagBot(
  question: string,
  mode: "hybrid" | "naive" = "hybrid"
): BotResponse {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const qStems = Array.from(new Set(tokenize(question)));
  const N = CHUNKS.length;

  const scored = CHUNKS.map((c, idx) => {
    let bm25 = 0;
    let dot = 0;
    let cNormSq = 0;
    let qNormSq = 0;
    let matchedCount = 0;

    for (const [term, tf] of c.tf.entries()) {
      const df = DF.get(term) ?? 1;
      const w = (1 + Math.log(tf)) * (Math.log((1 + N) / (1 + df)) + 1);
      cNormSq += w * w;
    }

    for (const term of qStems) {
      const df = DF.get(term) ?? 0;
      if (df === 0) continue;
      const qw = Math.log((1 + N) / (1 + df)) + 1;
      qNormSq += qw * qw;

      const tf = c.tf.get(term) ?? 0;
      if (tf === 0) continue;
      matchedCount += 1;

      const idfBm = Math.log((N - df + 0.5) / (df + 0.5) + 1);
      const norm = 1 - 0.75 + 0.75 * (c.length / Math.max(1, AVG_LEN));
      bm25 += idfBm * ((tf * 2.5) / (tf + 1.5 * norm));

      const cw = (1 + Math.log(tf)) * qw;
      dot += qw * cw;
    }

    const cos = Math.sqrt(qNormSq) * Math.sqrt(cNormSq) > 0 ? dot / (Math.sqrt(qNormSq) * Math.sqrt(cNormSq)) : 0;
    return { idx, c, bm25, cos, matchedCount };
  });

  if (mode === "naive") {
    scored.sort((a, b) => b.bm25 - a.bm25);
    const best = scored[0];
    // Naive baseline guesses even on completely off-topic questions and takes only 1 sentence!
    const firstSent = splitSents(best.c.text)[0] ?? best.c.text.slice(0, 140);
    const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    return {
      answer: `${firstSent} [1]`,
      abstained: false,
      sources: [best.c.docId],
      latencyMs,
    };
  }

  // Hybrid RRF fusion + abstention guardrail
  const bmOrder = [...scored].sort((a, b) => b.bm25 - a.bm25);
  const cosOrder = [...scored].sort((a, b) => b.cos - a.cos);
  const bmRank = new Map<number, number>();
  const cosRank = new Map<number, number>();
  bmOrder.forEach((x, i) => bmRank.set(x.idx, i + 1));
  cosOrder.forEach((x, i) => cosRank.set(x.idx, i + 1));

  const fused = scored
    .map((x) => {
      const rB = x.bm25 > 0 ? 1 / (60 + (bmRank.get(x.idx) ?? 999)) : 0;
      const rC = x.cos > 0 ? 1 / (60 + (cosRank.get(x.idx) ?? 999)) : 0;
      return { ...x, rrf: rB + rC };
    })
    .filter((x) => x.rrf > 0)
    .sort((a, b) => b.rrf - a.rrf);

  const top = fused.slice(0, 3);
  const bestBm25 = top[0]?.bm25 ?? 0;
  const bestCos = top[0]?.cos ?? 0;
  const bestMatched = Math.max(0, ...top.map((t) => t.matchedCount));
  const matchRatio = qStems.length > 0 ? bestMatched / qStems.length : 0;

  if (top.length === 0 || (bestBm25 < 1.8 && bestCos < 0.22) || (bestMatched < 2 && matchRatio < 0.34)) {
    const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    return {
      answer: "I don't have enough grounded context in the knowledge base to answer that question safely.",
      abstained: true,
      sources: [],
      latencyMs,
    };
  }

  // Pick top 2 highest-overlap sentences across top chunks
  const sentCands: Array<{ text: string; docId: string; score: number; cite: number }> = [];
  top.forEach((hit, idx) => {
    splitSents(hit.c.text).forEach((s) => {
      const sStems = new Set(tokenize(s));
      const ov = qStems.filter((q) => sStems.has(q)).length;
      const cov = qStems.length > 0 ? ov / qStems.length : 0;
      sentCands.push({
        text: s,
        docId: hit.c.docId,
        cite: idx + 1,
        score: 0.72 * cov + 0.28 / (1 + 0.25 * idx),
      });
    });
  });
  sentCands.sort((a, b) => b.score - a.score);

  const chosen: typeof sentCands = [];
  for (const s of sentCands) {
    if (chosen.length >= 2) break;
    if (!chosen.some((p) => p.text === s.text)) chosen.push(s);
  }

  const answer = chosen.map((c) => `${c.text} [${c.cite}]`).join(" ");
  const sources = Array.from(new Set(chosen.map((c) => c.docId)));
  const latencyMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
  return { answer, abstained: false, sources, latencyMs };
}
