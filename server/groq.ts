import { z } from 'zod';
import type {
  DraftPostmortem,
  ExtractedIncidentInput,
  HindsightMemoryItem,
  HybridCandidate,
  Runbook,
  Severity,
  TimelineEntry,
  TriageResult,
} from '../src/shared/types.ts';
import {
  DraftPostmortemSchema,
  ExtractedIncidentSchema,
  TriageResultSchema,
} from '../src/shared/schemas.ts';

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const MAX_LOG_CHARS = 12000;

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function truncateLogInput(input: string, maxChars = MAX_LOG_CHARS): {
  text: string;
  truncated: boolean;
  originalLength: number;
  keptLength: number;
} {
  const originalLength = input.length;
  if (originalLength <= maxChars) {
    return { text: input, truncated: false, originalLength, keptLength: originalLength };
  }
  const headSize = Math.floor(maxChars * 0.55);
  const tailSize = Math.floor(maxChars * 0.40);
  const omitted = originalLength - headSize - tailSize;
  const text = `${input.slice(0, headSize)}\n\n... [TRUNCATED ${omitted} CHARACTERS OF LOG OUTPUT FOR CONTEXT LIMIT] ...\n\n${input.slice(originalLength - tailSize)}`;
  return {
    text,
    truncated: true,
    originalLength,
    keptLength: text.length,
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchGroqWithBackoff(
  apiKey: string,
  payload: Record<string, unknown>,
  onRetry?: (attempt: number, delayMs: number) => void
): Promise<Response> {
  if (!apiKey) {
    throw new Error('Missing Groq API key. Add GROQ_API_KEY in .env or enter your key in Settings.');
  }

  const maxAttempts = 4; // initial try + up to 3 retries on 429
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(GROQ_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (response.status === 429 && attempt < maxAttempts) {
      const retryAfterHeader = response.headers.get('retry-after');
      const parsedRetryAfter = retryAfterHeader ? Number.parseFloat(retryAfterHeader) * 1000 : NaN;
      const delayMs = Number.isFinite(parsedRetryAfter)
        ? Math.min(Math.max(parsedRetryAfter, 800), 8000)
        : 1000 * Math.pow(2, attempt - 1);

      onRetry?.(attempt, delayMs);
      await sleep(delayMs);
      continue;
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      if (response.status === 401) {
        throw new Error('Groq authentication failed (401). Please verify your Groq API key in Settings.');
      }
      if (response.status === 429) {
        throw new Error('Groq rate limit exceeded (429) after 3 retries. Please wait a moment and try again.');
      }
      throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 300)}`);
    }

    return response;
  }

  throw new Error('Groq request failed after retries.');
}

function extractRawJson(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch) return fencedMatch[1].trim();
  return trimmed;
}

export async function callGroqJsonValidated<T>(options: {
  apiKey: string;
  model: string;
  messages: GroqMessage[];
  schema: z.ZodType<T>;
  temperature?: number;
  onRetry429?: (attempt: number, delayMs: number) => void;
  onRetryJson?: () => void;
}): Promise<T> {
  const { apiKey, model, messages, schema, temperature = 0.2, onRetry429, onRetryJson } = options;

  let currentMessages = [...messages];

  for (let jsonAttempt = 1; jsonAttempt <= 2; jsonAttempt += 1) {
    const res = await fetchGroqWithBackoff(
      apiKey,
      {
        model,
        temperature,
        response_format: { type: 'json_object' },
        messages: currentMessages,
      },
      onRetry429
    );

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content || '';

    try {
      const parsed = JSON.parse(extractRawJson(content));
      const validated = schema.parse(parsed);
      return validated;
    } catch (err) {
      if (jsonAttempt === 1) {
        onRetryJson?.();
        const errDetail = err instanceof Error ? err.message : 'Invalid JSON structure';
        currentMessages = [
          ...messages,
          { role: 'assistant', content: content || '{}' },
          {
            role: 'user',
            content: `STRICT RETRY: Your previous JSON response failed schema validation (${errDetail}). Return ONLY a single valid JSON object matching every required field and type. Do not include markdown fences or extra commentary.`,
          },
        ];
        continue;
      }
      throw new Error(
        `Model returned invalid structured output after retry: ${
          err instanceof Error ? err.message : 'Validation failed'
        }`
      );
    }
  }

  throw new Error('Failed to obtain valid JSON output from model.');
}

export const AGENT_BEHAVIOR_RULES = `
AGENT BEHAVIOR RULES:
1. Be concise and action-first. Lead with the most likely fix, then the reasoning.
2. Cite incident IDs for EVERY claim drawn from Supabase RETRIEVED_CANDIDATES, and clearly reference Hindsight memories when used.
3. Flag risky actions (restarts, rollbacks, data deletion, failovers, terminating connections/pods) with is_risky=true and confirmation_required=true and ask for confirmation before execution.
4. State uncertainty explicitly. Label anything not directly supported by retrieved historical incidents or verified Hindsight experiences as "suggested, not from history" (source="suggested_not_from_history"). Never assume a past root cause automatically applies to the current outage—state matching symptoms, differing evidence, and missing information.
5. NEVER invent incident IDs, runbook IDs, or metrics. You may ONLY cite incident_id values from the provided RETRIEVED_CANDIDATES list and runbook_id values from AVAILABLE_RUNBOOKS. If no candidate matches the symptoms, set no_similar_match=true and similar_incidents=[].
`.trim();

export async function runTriageAnalysis(params: {
  apiKey: string;
  model: string;
  incidentText: string;
  severity: Severity;
  candidates: HybridCandidate[];
  runbooks: Runbook[];
  hindsightMemories?: HindsightMemoryItem[];
  onRetry429?: (attempt: number, delayMs: number) => void;
  onRetryJson?: () => void;
}): Promise<TriageResult> {
  const {
    apiKey,
    model,
    incidentText,
    severity,
    candidates,
    runbooks,
    hindsightMemories = [],
    onRetry429,
    onRetryJson,
  } = params;

  const candidateContext = candidates.map((c) => ({
    id: c.id,
    title: c.title,
    severity: c.severity,
    services_affected: c.services_affected,
    symptoms: c.symptoms,
    error_signatures: c.error_signatures,
    root_cause: c.root_cause,
    resolution_steps: c.resolution_steps,
    runbook_id: c.runbook_id,
    runbook_effective: c.runbook_effective,
    time_to_resolve_minutes: c.time_to_resolve,
    tags: c.tags,
    hybrid_score: c.combined_score,
    outcome_history: c.outcome_history,
  }));

  const runbookContext = runbooks.map((r) => ({
    id: r.id,
    name: r.name,
    steps: r.steps,
    success_rate: r.success_rate,
    times_used: r.times_used,
  }));

  const systemPrompt = `You are an expert Site Reliability Engineer (SRE) Incident Response Agent with long-term memory of past incidents.

${AGENT_BEHAVIOR_RULES}

Return ONLY valid JSON matching this exact schema:
{
  "no_similar_match": boolean,
  "similar_incidents": [
    {
      "incident_id": "exact UUID from RETRIEVED_CANDIDATES",
      "title": "exact title from RETRIEVED_CANDIDATES",
      "similarity_score": number (0-100),
      "match_reason": "concise explanation of matching error signatures, services, or symptoms",
      "resolution_summary": "how it was resolved",
      "past_outcome_note": "optional note from outcome_history"
    }
  ],
  "likely_root_cause": {
    "summary": "action-first explanation of likely root cause",
    "confidence_pct": number (0-100),
    "from_history": boolean,
    "cited_incident_ids": ["exact UUIDs"],
    "uncertainty_note": "explicit statement of confidence/uncertainty or gaps"
  },
  "recommended_runbook": {
    "runbook_id": "exact UUID from AVAILABLE_RUNBOOKS or null if none fits",
    "name": "runbook name (or 'Ad-hoc Triage Plan (suggested, not from history)')",
    "from_history": boolean,
    "historical_success_rate": number or null
  },
  "fix_steps": [
    {
      "step_number": 1,
      "title": "short imperative title",
      "action": "clear action instruction ordered by what worked fastest before",
      "verification_command": "exact shell/SQL/CLI/curl verification command",
      "verification_expected": "what healthy output looks like",
      "is_risky": boolean,
      "risk_warning": "required if is_risky=true: explain blast radius and ask for confirmation",
      "confirmation_required": boolean,
      "source": "history" | "suggested_not_from_history",
      "cited_incident_id": "optional exact UUID if source=history"
    }
  ],
  "rollback_advice": "safe rollback or containment guidance",
  "escalation_advice": "when and to which team/owner to escalate",
  "estimated_ttr_minutes": number or null,
  "estimated_ttr_basis": "explain which historical incidents or lack of history produced this estimate"
}`;

  const hindsightContext = hindsightMemories.map((m) => ({
    memory_id: m.id,
    type: m.type,
    document_id: m.document_id,
    relevance_score: m.relevance_score,
    context: m.context,
    entities: m.entities,
    content: m.text,
  }));

  const userPrompt = `CURRENT OBSERVATIONS — ACTIVE INCIDENT (${severity}):
${incidentText}

RETRIEVED_CANDIDATES (Top ${candidateContext.length} from Supabase PostgreSQL hybrid search — re-rank and cite ONLY from this list; if none are genuinely relevant, set no_similar_match=true and similar_incidents=[]):
${JSON.stringify(candidateContext, null, 2)}

HINDSIGHT_LONG_TERM_MEMORIES (${hindsightContext.length} recalled verified incident experiences/observations from Hindsight Cloud — compare matching symptoms, differing evidence, and verified resolution lessons without assuming the same root cause automatically):
${JSON.stringify(hindsightContext, null, 2)}

AVAILABLE_RUNBOOKS:
${JSON.stringify(runbookContext, null, 2)}`;

  const result = await callGroqJsonValidated({
    apiKey,
    model,
    temperature: 0.2,
    schema: TriageResultSchema,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    onRetry429,
    onRetryJson,
  });

  // Strict server-side anti-hallucination verification: strip any cited ID not in retrieved candidates/runbooks
  const validIncidentIds = new Set(candidates.map((c) => c.id));
  const validRunbookMap = new Map(runbooks.map((r) => [r.id, r]));

  const sanitizedSimilar = result.similar_incidents
    .filter((m) => validIncidentIds.has(m.incident_id))
    .slice(0, 3);

  const sanitizedCited = result.likely_root_cause.cited_incident_ids.filter((id) =>
    validIncidentIds.has(id)
  );

  const matchedRunbook =
    result.recommended_runbook.runbook_id && validRunbookMap.has(result.recommended_runbook.runbook_id)
      ? validRunbookMap.get(result.recommended_runbook.runbook_id)!
      : null;

  const sanitizedSteps = result.fix_steps.map((step, index) => {
    const validCited = step.cited_incident_id && validIncidentIds.has(step.cited_incident_id)
      ? step.cited_incident_id
      : undefined;
    return {
      ...step,
      step_number: index + 1,
      cited_incident_id: validCited,
      source: validCited ? step.source : step.source === 'history' && sanitizedSimilar.length > 0 ? 'history' : 'suggested_not_from_history',
      confirmation_required: step.is_risky ? true : step.confirmation_required,
    };
  });

  return {
    ...result,
    suggestion_id: `triage-${Date.now().toString(36)}`,
    no_similar_match: sanitizedSimilar.length === 0 ? true : result.no_similar_match,
    similar_incidents: sanitizedSimilar,
    likely_root_cause: {
      ...result.likely_root_cause,
      cited_incident_ids: sanitizedCited,
      from_history: sanitizedCited.length > 0 ? result.likely_root_cause.from_history : false,
    },
    recommended_runbook: matchedRunbook
      ? {
          runbook_id: matchedRunbook.id,
          name: matchedRunbook.name,
          from_history: true,
          historical_success_rate: Number(matchedRunbook.success_rate),
        }
      : {
          runbook_id: null,
          name: result.recommended_runbook.name,
          from_history: false,
          historical_success_rate: null,
        },
    fix_steps: sanitizedSteps,
  };
}

export async function extractPostmortemToIncident(params: {
  apiKey: string;
  model: string;
  rawText: string;
  runbooks: Runbook[];
  onRetry429?: (attempt: number, delayMs: number) => void;
}): Promise<ExtractedIncidentInput> {
  const { apiKey, model, rawText, runbooks, onRetry429 } = params;

  const systemPrompt = `You are a Principal SRE extracting an unstructured post-mortem or Slack incident thread into a clean Incident JSON record.
Rules:
- Be accurate and concise. Do not invent facts not present in the input (use reasonable defaults like 0 or empty arrays if missing, and note uncertainty in postmortem_lessons if needed).
- For runbook_id, pick the best matching ID from AVAILABLE_RUNBOOKS ONLY if clearly applicable, otherwise null.
- Return ONLY valid JSON matching:
{
  "title": string,
  "severity": "SEV1" | "SEV2" | "SEV3" | "SEV4",
  "services_affected": string[],
  "symptoms": string,
  "error_signatures": string[],
  "root_cause": string,
  "resolution_steps": string[],
  "runbook_id": string | null,
  "runbook_effective": "yes" | "no" | "partial",
  "time_to_detect": number (integer minutes),
  "time_to_resolve": number (integer minutes),
  "tags": string[],
  "postmortem_lessons": string,
  "follow_up_actions": string[]
}`;

  const userPrompt = `AVAILABLE_RUNBOOKS:
${JSON.stringify(runbooks.map((r) => ({ id: r.id, name: r.name })), null, 2)}

RAW POST-MORTEM / SLACK THREAD:
${rawText}`;

  const extracted = await callGroqJsonValidated({
    apiKey,
    model,
    temperature: 0.2,
    schema: ExtractedIncidentSchema,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    onRetry429,
  });

  const validRunbookIds = new Set(runbooks.map((r) => r.id));
  if (extracted.runbook_id && !validRunbookIds.has(extracted.runbook_id)) {
    extracted.runbook_id = null;
  }
  return extracted;
}

export async function generateDraftPostmortem(params: {
  apiKey: string;
  model: string;
  incidentText: string;
  severity: Severity;
  timelineEntries: TimelineEntry[];
  triageResult: TriageResult | null;
  runbooks: Runbook[];
  onRetry429?: (attempt: number, delayMs: number) => void;
}): Promise<DraftPostmortem> {
  const { apiKey, model, incidentText, severity, timelineEntries, triageResult, runbooks, onRetry429 } = params;

  const systemPrompt = `You are a Principal SRE generating a crisp draft post-mortem from an active incident and its logged timeline.
Return ONLY valid JSON matching:
{
  "summary": string,
  "impact": string,
  "timeline_summary": string,
  "root_cause": string,
  "resolution": string,
  "lessons": string,
  "action_items": string[],
  "extracted_incident": {
    "title": string,
    "severity": "SEV1" | "SEV2" | "SEV3" | "SEV4",
    "services_affected": string[],
    "symptoms": string,
    "error_signatures": string[],
    "root_cause": string,
    "resolution_steps": string[],
    "runbook_id": string | null,
    "runbook_effective": "yes" | "no" | "partial",
    "time_to_detect": number,
    "time_to_resolve": number,
    "tags": string[],
    "postmortem_lessons": string,
    "follow_up_actions": string[]
  }
}`;

  const userPrompt = `SEVERITY: ${severity}
INCIDENT SYMPTOMS / LOGS:
${incidentText}

TIMELINE ENTRIES:
${JSON.stringify(timelineEntries, null, 2)}

TRIAGE CONTEXT:
${JSON.stringify(triageResult, null, 2)}

AVAILABLE_RUNBOOKS:
${JSON.stringify(runbooks.map((r) => ({ id: r.id, name: r.name })), null, 2)}`;

  const draft = await callGroqJsonValidated({
    apiKey,
    model,
    temperature: 0.2,
    schema: DraftPostmortemSchema,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    onRetry429,
  });

  const validRunbookIds = new Set(runbooks.map((r) => r.id));
  if (draft.extracted_incident.runbook_id && !validRunbookIds.has(draft.extracted_incident.runbook_id)) {
    draft.extracted_incident.runbook_id = null;
  }
  return draft;
}
