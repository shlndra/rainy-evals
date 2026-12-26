import { askBuiltInRagBot } from "@/eval/rag-bot";
import type { BotResponse, BotTargetId } from "@/eval/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const ASK_MCP_ENDPOINT = "https://ask-mcp.vercel.app/api/mcp";

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "0.0.0.0" || h === "::1") return true;
  if (h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^127\./.test(h) || /^0\./.test(h)) return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^(fc|fd|fe80:)/.test(h)) return true;
  return false;
}

function botJson(payload: BotResponse): Response {
  return Response.json(payload);
}

export async function POST(req: Request) {
  let body: { target?: BotTargetId; question?: string; customUrl?: string };
  try {
    body = (await req.json()) as { target?: BotTargetId; question?: string; customUrl?: string };
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) {
    return Response.json({ error: "question is required." }, { status: 400 });
  }

  const target = body.target ?? "builtin_hybrid";
  if (target === "builtin_hybrid" || target === "builtin_naive") {
    const res = askBuiltInRagBot(question, target === "builtin_naive" ? "naive" : "hybrid");
    return Response.json(res);
  }

  const t0 = performance.now();

  if (target === "ask_mcp_live") {
    try {
      const r = await fetch(ASK_MCP_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "ask_question", arguments: { question, corpus: "all", topK: 4 } },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) {
        return botJson({
          answer: "",
          abstained: false,
          sources: [],
          latencyMs: performance.now() - t0,
          error: `ask-mcp returned HTTP ${r.status}`,
        });
      }
      const data = (await r.json()) as {
        result?: {
          structuredContent?: {
            answer?: string;
            abstained?: boolean;
            sources?: Array<{ docTitle?: string; docId?: string }>;
          };
        };
      };
      const sc = data.result?.structuredContent;
      return botJson({
        answer: sc?.answer ?? "",
        abstained: Boolean(sc?.abstained),
        sources: (sc?.sources ?? []).map((s) => s.docTitle || s.docId || ""),
        latencyMs: performance.now() - t0,
      });
    } catch (err) {
      return botJson({
        answer: "",
        abstained: false,
        sources: [],
        latencyMs: performance.now() - t0,
        error: err instanceof Error ? err.message : "Could not reach ask-mcp",
      });
    }
  }

  // Custom public HTTP endpoint (POST { question } -> { answer, abstained?, sources? })
  const rawUrl = typeof body.customUrl === "string" ? body.customUrl.trim() : "";
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return Response.json({ error: "Enter a valid https:// endpoint URL." }, { status: 400 });
  }
  if (parsed.protocol !== "https:" || isBlockedPrivateHost(parsed.hostname)) {
    return Response.json(
      { error: "Custom endpoint must be a public https:// URL." },
      { status: 400 }
    );
  }

  try {
    const r = await fetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) {
      return botJson({
        answer: "",
        abstained: false,
        sources: [],
        latencyMs: performance.now() - t0,
        error: `Endpoint returned HTTP ${r.status}`,
      });
    }
    const json = (await r.json()) as {
      answer?: string;
      response?: string;
      text?: string;
      abstained?: boolean;
      sources?: Array<string | { docId?: string; title?: string }>;
    };
    const answerText = json.answer ?? json.response ?? json.text ?? "";
    const sources = Array.isArray(json.sources)
      ? json.sources.map((s) => (typeof s === "string" ? s : s.docId || s.title || ""))
      : [];
    return botJson({
      answer: String(answerText),
      abstained: Boolean(json.abstained),
      sources,
      latencyMs: performance.now() - t0,
    });
  } catch (err) {
    return botJson({
      answer: "",
      abstained: false,
      sources: [],
      latencyMs: performance.now() - t0,
      error: err instanceof Error ? err.message : "Custom endpoint request failed",
    });
  }
}
