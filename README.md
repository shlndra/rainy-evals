# rainy-evals

A friendly, rainy-day **50-question evaluation suite** for RAG chatbots. Run 40 factual questions across 5 engineering topics plus 10 out-of-domain trick questions, watch each drop light up live, and see exactly how many the bot got right—and why it missed the rest.

**Live app:** https://rainy-evals.vercel.app

## What It Tests

- **40 in-domain factual questions** (8 each across `Transformers`, `RAG & Search`, `Agents & Security`, `MCP Protocol`, and `System Design`) graded on key-fact recall, TF-IDF answer similarity, and source document hits.
- **10 out-of-domain trick questions** (`Trick / Abstain`) that pass only when the chatbot declines to guess instead of hallucinating.
- **Built-in chatbot comparison**:
  - **Careful RAG** (BM25 + TF-IDF cosine via RRF + abstention guardrail): **`46 / 50`** (`10/10` trick questions caught)
  - **Naive Baseline** (single-chunk BM25, no abstention): **`12 / 50`** (`0/10` trick questions caught)
- **Live external targets**: evaluate **`ask-mcp`** (`https://ask-mcp.vercel.app/api/mcp`) or paste any public `https://` endpoint accepting `POST { question }` and returning `{ answer, abstained?, sources? }`.
- **Custom questions & exports**: add your own questions right in the UI, test any single question live, and export results as **CSV** or **JSON**.

## Local Development

```bash
npm ci
npm run typecheck
npm test      # Dataset invariants + Hybrid vs Naive scoring + abstention grading
npm run dev   # http://localhost:3000
```

## License

MIT
