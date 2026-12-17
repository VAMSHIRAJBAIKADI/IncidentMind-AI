# Incident Response Agent

An on-call AI incident response agent with long-term memory of past incidents, root causes, resolution steps, and runbook effectiveness.

## Architecture

- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS (`src/`)
- **Backend Proxy**: Node.js + Express (`server.ts`, `server/`) — all Groq LLM calls and Supabase PostgreSQL queries stay on the server.
- **LLM**: Groq OpenAI-compatible API (`https://api.groq.com/openai/v1/chat/completions`, default `llama-3.3-70b-versatile`) with JSON mode (`response_format: { type: "json_object" }`), Zod validation, 429 exponential backoff, and SSE streaming chat.
- **Database**: Supabase (PostgreSQL) via `@supabase/supabase-js` with hybrid full-text (`tsvector` + GIN) and tag/service/error-signature search via `search_incidents` RPC, plus an automatic 10-incident / 4-runbook in-memory demo dataset when Supabase credentials are not yet configured.

## File Structure

```
.
├── .env.example
├── package.json
├── server.ts
├── server/
│   ├── config.ts          # Env vars, precedence, key masking
│   ├── db.ts              # Supabase service client, hybrid retrieval, CRUD, demo fallback
│   ├── demoData.ts        # 10 sample incidents + 4 runbooks fallback
│   ├── groq.ts            # Groq client, 429 backoff, JSON retry, Zod validation
│   └── routes.ts          # Express API & SSE streaming routes
├── supabase/
│   ├── schema.sql         # Tables, tsvector GIN index, pgvector TODO, RLS, search_incidents RPC
│   └── seed.sql           # 4 runbooks + 10 realistic production incidents + outcomes + timeline
└── src/
    ├── App.tsx
    ├── lib/api.ts
    ├── shared/
    │   ├── schemas.ts     # Zod schemas shared across server and client
    │   └── types.ts       # Domain TypeScript interfaces
    └── components/
        ├── TriageView.tsx
        ├── ChatView.tsx
        ├── PostmortemView.tsx
        ├── KnowledgeBaseView.tsx
        ├── SettingsModal.tsx
        ├── DraftPostmortemModal.tsx
        ├── IncidentEditorModal.tsx
        └── ToastContainer.tsx
```

## Setup Guide

### 1. Create a Supabase Project & Run SQL Files

1. Go to [supabase.com](https://supabase.com) and create a new project.
2. Open **SQL Editor** in the left sidebar of your Supabase dashboard.
3. Copy the entire contents of `supabase/schema.sql`, paste it into a new query, and click **Run**.
   - This creates `runbooks`, `incidents`, `outcomes`, `timeline_entries`, and `chat_sessions`, enables Row Level Security, adds the generated `tsvector` + GIN index, includes an optional `pgvector` column (`TODO` marked for future dense embeddings), and defines the `search_incidents` hybrid RPC.
4. Copy the entire contents of `supabase/seed.sql`, paste it into a new query, and click **Run** to load the 4 runbooks and 10 sample incidents.

### 2. Configure `.env`

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. In your Supabase project, go to **Project Settings → API** (or **Data API / API Keys**):
   - Copy **Project URL** into `SUPABASE_URL`.
   - Copy the **service_role / secret** key into `SUPABASE_SECRET_KEY` (server-side only; never exposed to the browser).
   - Optionally copy the **anon / publishable** key into `SUPABASE_PUBLISHABLE_KEY`.
3. Add your Groq API key from [console.groq.com](https://console.groq.com):
   - Set `GROQ_API_KEY=...` in `.env` (server env takes precedence), **or** paste it in the **Settings** modal inside the app (stored in browser `localStorage` and sent via `x-groq-key` header).
   - Optionally change `GROQ_MODEL` (defaults to `llama-3.3-70b-versatile`).

### 3. Install & Run

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Use **Settings → Test Supabase connection** and **Test Groq connection** to verify connectivity.

## Demo Flow: "DB Connection Timeout" Alert

1. Click **Load Demo Alert** in the top bar (or **Load DB Timeout Demo** on the Triage screen) to populate a realistic `SEV1` alert (`checkout-api` / `pgbouncer-primary` connection timeout).
2. Click **Analyze Incident**.
3. The backend runs hybrid search (`search_incidents`), retrieves the top 5 historical candidates, and calls Groq (`temperature: 0.2`, JSON mode, Zod-validated) to return:
   - **Likely Root Cause** with confidence percentage and cited historical incident ID (`22222222-...2201`).
   - **Recommended Runbook** (*PostgreSQL & PgBouncer Pool Recovery*) and estimated time to resolve.
   - **Ordered Fix Steps** with copyable verification commands (`SHOW POOLS`, `pg_stat_activity`, `pg_terminate_backend`) and explicit confirmation gates on high-risk actions.
   - **Top 3 Similar Past Incidents** with match reasoning.
4. Click **Worked** / **Did not work** under **Resolution Outcome Feedback** to record the outcome in `outcomes` and influence future rankings.
5. Click **Follow up in Chat** to stream follow-up troubleshooting questions, or **Draft Post-mortem** in the timeline panel to generate and save a full post-mortem back into the Knowledge Base.
