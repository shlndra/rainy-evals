export type EvalCategory =
  | "Transformers"
  | "RAG & Search"
  | "Agents & Security"
  | "MCP Protocol"
  | "System Design"
  | "Trick / Abstain";

export interface KnowledgeDoc {
  id: string;
  category: Exclude<EvalCategory, "Trick / Abstain">;
  title: string;
  content: string;
}

export interface EvalQuestion {
  id: number;
  category: EvalCategory;
  question: string;
  expectedAnswer: string;
  requiredFacts: string[];
  expectedDocId: string | null;
  expectAbstain: boolean;
}

export type BotTargetId = "builtin_hybrid" | "builtin_naive" | "ask_mcp_live" | "custom_http";

export interface BotResponse {
  answer: string;
  abstained: boolean;
  sources: string[];
  latencyMs: number;
  error?: string;
}

export type GradeVerdict = "correct" | "partial" | "wrong";

export interface EvalItemResult {
  question: EvalQuestion;
  response: BotResponse;
  verdict: GradeVerdict;
  score: number; // 0..1
  factCoverage: number; // 0..1
  textSimilarity: number; // 0..1
  citationMatched: boolean | null;
  matchedFacts: string[];
  missingFacts: string[];
  reason: string;
}

export interface CategorySummary {
  category: EvalCategory;
  total: number;
  correct: number;
  partial: number;
  wrong: number;
  accuracy: number;
}

export interface EvalSummary {
  total: number;
  correct: number;
  partial: number;
  wrong: number;
  accuracy: number;
  trickTotal: number;
  trickCaught: number;
  avgLatencyMs: number;
  friendlyNote: string;
  byCategory: CategorySummary[];
}
