import type { KnowledgeDoc } from "./types";

export const KNOWLEDGE_DOCS: KnowledgeDoc[] = [
  {
    id: "transformers",
    category: "Transformers",
    title: "Transformers & Training Basics",
    content: `# Pre-LN Architecture
Modern decoder-only GPT models use Pre-LayerNorm, placing LayerNorm inside each residual branch before attention and MLP sublayers rather than after addition. This preserves an unobstructed identity gradient path back to the embeddings and stabilizes training.

# Scaled Dot-Product Attention
Causal self-attention computes softmax(Q K^T / sqrt(d_k) + M) V. Dividing by sqrt(d_k) prevents large dot products from pushing softmax into flat low-gradient saturation regions. The causal mask M sets future positions (j > i) to negative infinity so token t only attends to tokens 0 through t.

# Positional Embeddings & Weight Tying
Self-attention is permutation-equivariant, so learned positional embeddings (wpe) or RoPE inject token order. Weight tying shares the token embedding matrix (wte) with the final linear LM head (wte transpose), cutting output parameter overhead significantly on small vocabularies.

# GELU & AdamW
Feed-forward blocks typically expand hidden width 4x and apply GELU, a smooth probabilistic nonlinearity approximated by 0.5 * x * (1 + tanh(sqrt(2/pi) * (x + 0.044715 * x^3))). Decoupled AdamW applies weight decay only to 2D weight matrices rather than biases or LayerNorm scales, preventing decay distortion on normalization parameters.

# Gradient Clipping & Sampling
Global L2 gradient clipping scales all gradients uniformly when their combined norm exceeds maxNorm (commonly 1.0) to stop exploding updates. During decoding, temperature scales logits z / T (approaching greedy argmax as T nears 0). Top-K keeps the K most likely tokens, while Top-P (nucleus) sampling keeps the smallest token prefix whose cumulative probability reaches P.`,
  },
  {
    id: "rag_search",
    category: "RAG & Search",
    title: "RAG Retrieval & Ranking",
    content: `# Chunking & Overlap
Splitting documents into smaller chunks keeps embeddings semantically focused and within context limits. Recursive Markdown-aware chunking splits on headings and paragraphs first to preserve section metadata. Adding a 15 to 20 percent overlap between adjacent chunks prevents boundary facts from being cut in half.

# Okapi BM25
BM25 is a sparse lexical ranking function over an inverted index, excelling at exact identifiers, error codes, and acronyms. Its saturation parameter k1 (typically 1.2 to 2.0) limits diminishing returns for repeated terms inside one chunk. Its length normalization parameter b (usually 0.75) penalizes long documents that match keywords purely due to length. The safe Lucene IDF formula ln((N - df + 0.5)/(df + 0.5) + 1) avoids negative weights on small corpora.

# Dense Embeddings & SVD
Dense embeddings map text into L2-normalized vectors where cosine similarity ranges from -1 to +1. Subword character n-grams combined with stemmed words in a TF-IDF matrix can be compressed with randomized truncated SVD (LSA) to capture topic co-occurrence without external APIs.

# HNSW Indexing
Flat exact search scans every vector at O(N) cost. HNSW builds a multi-layer proximity graph inspired by skip lists: upper layers provide long-range shortcut jumps, descending greedily to layer zero where a beam search of width efSearch collects nearest neighbors. Raising M increases edges per node and recall at higher memory cost; HNSW only beats brute-force evaluation count when N is much larger than M times efSearch.

# Hybrid Fusion (RRF) & MMR
Because BM25 scores are unbounded while cosine scores lie in [-1, 1], Reciprocal Rank Fusion avoids scale mismatch by summing w_i / (k + rank_i(d)) with smoothing constant k = 60, rewarding dual-list consensus. Maximal Marginal Relevance (MMR) reduces duplicate chunks using lambda * Relevance(d) - (1 - lambda) * max Similarity(d, selected).

# Citations & IR Evaluation
Grounded synthesis attaches inline citations like [1] and [2] and enforces an abstention threshold when out-of-domain queries lack corpus support. Offline metrics include Hit@K (any relevant doc in top K), MRR (mean reciprocal rank 1/rank of first hit), Recall@K (fraction of relevant docs recovered), and NDCG@K (position-discounted ranking quality using 1 / log2(rank + 1)).`,
  },
  {
    id: "agents_security",
    category: "Agents & Security",
    title: "Code Security, Agents & Static Auditing",
    content: `# SSRF & Secret Redaction
Tools accepting user- or model-supplied URLs prevent Server-Side Request Forgery (SSRF) by allowlisting hostnames (such as api.github.com), rejecting path traversal segments (..), blocking private IP ranges, enforcing fetch timeouts, and capping response size. Scanners must always mask hardcoded secrets so credentials never leak into reports or logs.

# Injection Defenses
SQL injection occurs when user input is interpolated directly into SQL strings; the fix is parameterized placeholders ($1, %s, or ?) with bound parameter arrays. OS command injection happens in shell interpolation (exec or subprocess shell=True); the fix is execFile or subprocess with an argument list and shell=False. Prototype pollution occurs when untrusted dynamic keys write __proto__, constructor, or prototype onto plain objects.

# JavaScript & Python Pitfalls
In JavaScript, an unawaited async call inside a try/catch block bypasses catch completely because the rejected Promise escapes as an unhandled rejection. Always check response.ok before calling response.json() on fetch(), since HTTP 4xx and 5xx responses still resolve fetch(). In Python, mutable default arguments like def f(items=[]) are allocated once at definition time and shared across calls; use items=None instead. Bare except: blocks swallow KeyboardInterrupt and SystemExit, and yaml.load() without SafeLoader allows arbitrary code execution (use yaml.safe_load()).

# CI, Docker & SARIF
GitHub Actions workflows should define least-privilege permissions (contents: read), pin third-party actions to full 40-character commit SHAs instead of mutable @main refs, and pass untrusted event expressions through env: variables to stop script injection. Dockerfiles should set a non-root USER instruction and pin image tags or digests instead of :latest. Static analysis tools export findings in SARIF 2.1.0 JSON for native GitHub Code Scanning integration.`,
  },
  {
    id: "mcp_protocol",
    category: "MCP Protocol",
    title: "Model Context Protocol Specification",
    content: `# Core MCP Primitives
The Model Context Protocol (MCP) uses JSON-RPC 2.0 to connect AI hosts (Claude Desktop, Cursor, VS Code, Antigravity) to external capabilities. Tools (tools/list, tools/call) are model-controlled executable functions with JSON Schema inputs. Resources (resources/list, resources/read) are application-controlled read-only URI context documents. Prompts (prompts/list, prompts/get) are user-controlled reusable templates.

# Transports: Streamable HTTP vs stdio
The stdio transport runs a local child process using newline-delimited stdin/stdout JSON-RPC framing; diagnostics must go strictly to stderr so stdout never gets corrupted. Streamable HTTP (2025-03-26) uses a single endpoint like POST /api/mcp and works statelessly on serverless platforms such as Vercel without session affinity. Notifications without an id field return HTTP 202 Accepted with an empty body.

# Initialize Handshake & Error Codes
Sessions begin with an initialize request declaring protocolVersion (such as 2025-03-26 or 2024-11-05) and capabilities, followed by the client sending notifications/initialized. Standard JSON-RPC error codes are -32700 for parse error, -32600 for invalid request, -32601 for method not found, -32602 for invalid params, and -32603 for internal error. Tool execution errors return a regular result object with isError: true so the calling model can inspect and recover.`,
  },
  {
    id: "system_design",
    category: "System Design",
    title: "Distributed Systems & Reliability",
    content: `# Caching Strategies
In cache-aside reads, the application checks the cache first and falls back to the database on a miss before storing the value with a TTL. Write-through writes synchronously to both cache and database for consistency, while write-behind buffers writes asynchronously to absorb bursts at the risk of crash loss. A cache stampede (thundering herd) happens when a hot key expires and hundreds of concurrent requests slam the database; mitigate it with singleflight request coalescing and randomized TTL jitter.

# Consistent Hashing
Naive modulo hashing (hash(key) mod N) reshuffles nearly all keys whenever a server joins or leaves. Consistent hashing maps keys and nodes onto a circular ring so adding or removing a node only moves roughly 1/N of keys. Virtual nodes assign multiple ring positions per physical machine to smooth hot spots and balance heterogeneous capacities.

# Rate Limiting & Queues
A token bucket refills at steady rate R up to burst capacity B, returning HTTP 429 Too Many Requests when empty while allowing short bursts. A leaky bucket drains queued requests at a strictly fixed cadence. Durable message queues guarantee at-least-once delivery; dead-letter queues quarantine poison messages after retries, and unique idempotency keys let consumers deduplicate retried work safely.

# Tail Latency & SLOs
Mean latency hides pain for power users. Tracking p95 and p99 tail latency matters because parallel fan-out multiplies the chance of hitting one slow downstream dependency. Distributed tracing propagates a shared trace ID (e.g., OpenTelemetry spans) across hops to pinpoint bottlenecks. Service Level Objectives (SLOs) turn targets into monthly error budgets that balance feature velocity against reliability work.`,
  },
];
