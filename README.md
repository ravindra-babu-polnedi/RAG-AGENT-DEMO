# Reading Room — A RAG Agent Demo (LangChain + FastAPI + React)

A document Q&A assistant: upload a PDF/text file, ask questions, and watch a
LangChain agent decide when to search your documents versus answer from
general knowledge — with streamed responses and per-session memory.

Built to demonstrate, end to end:

- **`create_agent`** — a LangGraph-backed agent with tool-calling
- **RAG as a tool** — document loading → splitting → embeddings → vector
  store → retriever, wrapped in a `@tool` the agent calls when relevant
- **Streaming** — token-by-token SSE streaming from agent to browser
- **Memory** — `InMemorySaver` checkpointer + `thread_id` so the agent
  remembers earlier turns in the same session
- **A real (if minimal) full-stack split** — FastAPI backend, React frontend,
  talking over a streaming HTTP API

## Architecture

```
┌─────────────┐      POST /api/upload       ┌──────────────────────┐
│   React UI  │ ───────────────────────────▶ │  FastAPI backend     │
│  (chat +    │                              │                      │
│   uploader) │      POST /api/chat/stream   │  - loads & splits    │
│             │ ───────────────────────────▶ │    documents         │
│             │ ◀─────────────────────────── │  - embeds & stores   │
└─────────────┘     SSE token stream         │    in vector store   │
                                              │  - create_agent with │
                                              │    search_documents  │
                                              │    tool              │
                                              │  - InMemorySaver     │
                                              │    checkpointer      │
                                              └──────────────────────┘
                                                        │
                                                        ▼
                                              Gemini Flash Lite
                                              (chat + embeddings)
```

## Setup

### 1. Backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env       # then paste in your real GOOGLE_API_KEY
uvicorn main:app --reload --port 8000
```

Get a key at https://aistudio.google.com/app/apikey if you don't have one.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open the printed local URL (typically `http://localhost:5173`).

## How to demo this in an interview

1. **Upload a document** — any PDF, .txt, or .md file. Point out: this
   triggers the load → split → embed → store pipeline server-side.
2. **Ask a question answerable from general knowledge** (e.g., "what's the
   capital of France?") — the agent answers directly, no tool call. Good
   moment to explain tool-choice: the model decides when a tool is needed.
3. **Ask a question that requires the document** — the agent calls
   `search_documents`, retrieves relevant chunks, and answers grounded in
   them. Mention you could inspect the tool-call step via `stream_mode`.
4. **Ask a follow-up that depends on earlier context** (e.g., "tell me more
   about that") — demonstrates the checkpointer/memory working without you
   re-sending history manually.
5. **Talk through what you'd add for production**: persistent vector store
   (Chroma/pgvector) instead of `InMemoryVectorStore`, `SqliteSaver`/Postgres
   checkpointer instead of `InMemorySaver`, auth, rate limiting, and
   `langchain-mcp-adapters` if you wanted to expose tools to other clients.

## Key files

| File | What it shows |
|---|---|
| `backend/main.py` | Agent construction, RAG tool, streaming endpoint, upload pipeline |
| `frontend/src/App.jsx` | SSE consumption, chat state, file upload UI |

## Known limitations (worth mentioning proactively — shows maturity)

- All state is in-memory; restarting the backend clears documents and chat history
- No auth — anyone hitting the API can upload/chat
- Single shared vector store — in a multi-user product you'd scope retrieval per user/session
- No automatic conversation summarization — long sessions will eventually hit context limits (this is exactly what `SummarizationMiddleware` is for)
