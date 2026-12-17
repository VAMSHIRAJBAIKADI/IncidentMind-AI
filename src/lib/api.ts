import type {
  AnalyticsData,
  AppStatus,
  ChatMessage,
  DraftPostmortem,
  ExtractedIncidentInput,
  HindsightConnectionState,
  HindsightRecallSummary,
  HindsightReflectResponse,
  HindsightRetainResponse,
  HybridCandidate,
  Incident,
  Outcome,
  Runbook,
  Severity,
  TimelineEntry,
  TriageResult,
} from '../shared/types';

const STORAGE_KEY_GROQ = 'ira_groq_api_key';
const STORAGE_KEY_MODEL = 'ira_groq_model';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalized}`;
}

export function getStoredGroqKey(): string {
  try {
    return localStorage.getItem(STORAGE_KEY_GROQ) || '';
  } catch {
    return '';
  }
}

export function setStoredGroqKey(key: string): void {
  try {
    if (key.trim()) {
      localStorage.setItem(STORAGE_KEY_GROQ, key.trim());
    } else {
      localStorage.removeItem(STORAGE_KEY_GROQ);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getStoredGroqModel(): string {
  try {
    return localStorage.getItem(STORAGE_KEY_MODEL) || '';
  } catch {
    return '';
  }
}

export function setStoredGroqModel(model: string): void {
  try {
    if (model.trim()) {
      localStorage.setItem(STORAGE_KEY_MODEL, model.trim());
    } else {
      localStorage.removeItem(STORAGE_KEY_MODEL);
    }
  } catch {
    // Ignore storage errors
  }
}

export function maskApiKey(key: string | null | undefined): string {
  if (!key || !key.trim()) return 'Not configured';
  const trimmed = key.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

function buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  const key = getStoredGroqKey();
  const model = getStoredGroqModel();
  if (key) headers['x-groq-key'] = key;
  if (model) headers['x-groq-model'] = model;
  return headers;
}

async function handleJsonResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (eventType: string, payload: Record<string, unknown>) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processChunks = (chunks: string[]) => {
    for (const chunk of chunks) {
      if (!chunk.trim()) continue;
      const lines = chunk.split(/\r?\n/);
      let eventType = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      const payload = JSON.parse(dataStr) as Record<string, unknown>;
      onEvent(eventType, payload);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        processChunks(buffer.split(/\r?\n\r?\n/));
      }
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() || '';
    processChunks(chunks);
  }
}

export async function fetchAppStatus(): Promise<AppStatus> {
  const res = await fetch(apiUrl('/api/status'));
  return handleJsonResponse<AppStatus>(res);
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; mode: string; message: string }> {
  const res = await fetch(apiUrl('/api/test/supabase'), { method: 'POST' });
  return handleJsonResponse(res);
}

export async function testGroqConnection(): Promise<{ ok: boolean; model: string; message: string }> {
  const res = await fetch(apiUrl('/api/test/groq'), {
    method: 'POST',
    headers: buildHeaders(),
  });
  return handleJsonResponse(res);
}

export async function testHindsightConnection(): Promise<{
  ok: boolean;
  state: HindsightConnectionState;
  baseUrl: string;
  bankIdConfigured: boolean;
  apiVersion: string | null;
  bankVerified: boolean;
  recallVerified: boolean;
  latencyMs: number;
  message: string;
}> {
  const res = await fetch(apiUrl('/api/test/hindsight'), { method: 'POST' });
  return handleJsonResponse(res);
}

export async function reflectHindsight(params: {
  query: string;
  context?: string;
}): Promise<HindsightReflectResponse> {
  const res = await fetch(apiUrl('/api/hindsight/reflect'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(params),
  });
  return handleJsonResponse<HindsightReflectResponse>(res);
}

export async function retainHindsightMemory(input: {
  incident_id?: string | null;
  suggestion_id?: string | null;
  human_verified: boolean;
  worked: boolean;
  notes: string;
  incident_snapshot: {
    title: string;
    severity: Severity;
    services_affected: string[];
    observed_symptoms: string;
    confirmed_root_cause: string;
    verified_resolution_steps: string[];
    verification_evidence: string;
    what_worked: string;
    what_failed: string;
    postmortem_lessons: string;
  };
}): Promise<HindsightRetainResponse> {
  const res = await fetch(apiUrl('/api/hindsight/retain'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !(data as HindsightRetainResponse).state) {
    throw new Error((data as { error?: string }).error || `Hindsight retain failed (${res.status})`);
  }
  return data as HindsightRetainResponse;
}

export async function streamTriage(params: {
  incidentText: string;
  severity: Severity;
  onStatus: (phase: string, message: string) => void;
}): Promise<{
  triage: TriageResult;
  candidates: HybridCandidate[];
  hindsightRecall?: HindsightRecallSummary;
  truncated: boolean;
  originalLength: number;
  keptLength: number;
}> {
  const res = await fetch(apiUrl('/api/triage'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({
      incidentText: params.incidentText,
      severity: params.severity,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Triage failed (${res.status})`);
  }

  if (!res.body) {
    throw new Error('Empty response stream from server.');
  }

  let finalResult: {
    triage: TriageResult;
    candidates: HybridCandidate[];
    hindsightRecall?: HindsightRecallSummary;
    truncated: boolean;
    originalLength: number;
    keptLength: number;
  } | null = null;

  await consumeSseStream(res.body, (eventType, payload) => {
    if (eventType === 'status') {
      params.onStatus(String(payload.phase || ''), String(payload.message || ''));
    } else if (eventType === 'result') {
      finalResult = payload as unknown as NonNullable<typeof finalResult>;
    } else if (eventType === 'error') {
      throw new Error(String(payload.message || 'Triage error'));
    }
  });

  if (!finalResult) {
    throw new Error('Triage stream closed without a result.');
  }
  return finalResult;
}

export async function streamChat(params: {
  messages: ChatMessage[];
  incidentText: string;
  triage: TriageResult | null;
  sessionId: string | null;
  onStatus?: (message: string) => void;
  onDelta: (delta: string) => void;
  onDone: (sessionId: string, message: ChatMessage) => void;
}): Promise<void> {
  const res = await fetch(apiUrl('/api/chat/stream'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({
      messages: params.messages,
      incidentText: params.incidentText,
      triage: params.triage,
      sessionId: params.sessionId,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Chat failed (${res.status})`);
  }

  if (!res.body) throw new Error('Empty chat stream.');

  await consumeSseStream(res.body, (eventType, payload) => {
    if (eventType === 'status') {
      params.onStatus?.(String(payload.message || ''));
    } else if (eventType === 'delta') {
      params.onDelta(String(payload.content || ''));
    } else if (eventType === 'done') {
      params.onDone(String(payload.sessionId || ''), payload.message as ChatMessage);
    } else if (eventType === 'error') {
      throw new Error(String(payload.message || 'Chat stream error'));
    }
  });
}

export async function extractPostmortem(rawText: string): Promise<{
  extracted: ExtractedIncidentInput;
  truncated: boolean;
}> {
  const res = await fetch(apiUrl('/api/postmortem/extract'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({ rawText }),
  });
  return handleJsonResponse(res);
}

export async function generateDraftPostmortem(params: {
  incidentText: string;
  severity: Severity;
  triage: TriageResult | null;
}): Promise<{ draft: DraftPostmortem; truncated: boolean }> {
  const res = await fetch(apiUrl('/api/postmortem/draft'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(params),
  });
  return handleJsonResponse(res);
}

export async function fetchIncidents(): Promise<Incident[]> {
  const res = await fetch(apiUrl('/api/incidents'));
  const data = await handleJsonResponse<{ incidents: Incident[] }>(res);
  return data.incidents;
}

export async function createIncident(input: ExtractedIncidentInput): Promise<Incident> {
  const res = await fetch(apiUrl('/api/incidents'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(input),
  });
  const data = await handleJsonResponse<{ incident: Incident }>(res);
  return data.incident;
}

export async function updateIncident(id: string, patch: Partial<ExtractedIncidentInput>): Promise<Incident> {
  const res = await fetch(apiUrl(`/api/incidents/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: buildHeaders(),
    body: JSON.stringify(patch),
  });
  const data = await handleJsonResponse<{ incident: Incident }>(res);
  return data.incident;
}

export async function deleteIncident(id: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/incidents/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  });
  await handleJsonResponse(res);
}

export async function fetchRunbooks(): Promise<Runbook[]> {
  const res = await fetch(apiUrl('/api/runbooks'));
  const data = await handleJsonResponse<{ runbooks: Runbook[] }>(res);
  return data.runbooks;
}

export async function createRunbook(input: { name: string; steps: string[] }): Promise<Runbook> {
  const res = await fetch(apiUrl('/api/runbooks'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(input),
  });
  const data = await handleJsonResponse<{ runbook: Runbook }>(res);
  return data.runbook;
}

export async function updateRunbook(id: string, patch: Partial<Runbook>): Promise<Runbook> {
  const res = await fetch(apiUrl(`/api/runbooks/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: buildHeaders(),
    body: JSON.stringify(patch),
  });
  const data = await handleJsonResponse<{ runbook: Runbook }>(res);
  return data.runbook;
}

export async function fetchOutcomes(): Promise<Outcome[]> {
  const res = await fetch(apiUrl('/api/outcomes'));
  const data = await handleJsonResponse<{ outcomes: Outcome[] }>(res);
  return data.outcomes;
}

export async function recordOutcome(input: {
  incident_id?: string | null;
  suggestion_id: string;
  worked: boolean;
  notes: string;
  human_verified?: boolean;
  retain_in_hindsight?: boolean;
  incident_snapshot?: {
    title: string;
    severity: Severity;
    services_affected: string[];
    observed_symptoms: string;
    confirmed_root_cause: string;
    verified_resolution_steps: string[];
    verification_evidence: string;
    what_worked: string;
    what_failed: string;
    postmortem_lessons: string;
  };
}): Promise<{ outcome: Outcome; hindsightRetention?: HindsightRetainResponse }> {
  const res = await fetch(apiUrl('/api/outcomes'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(input),
  });
  return handleJsonResponse<{ outcome: Outcome; hindsightRetention?: HindsightRetainResponse }>(res);
}

export async function fetchTimeline(incidentId?: string | null): Promise<TimelineEntry[]> {
  const qs = incidentId ? `?incidentId=${encodeURIComponent(incidentId)}` : '';
  const res = await fetch(apiUrl(`/api/timeline${qs}`));
  const data = await handleJsonResponse<{ entries: TimelineEntry[] }>(res);
  return data.entries;
}

export async function addTimelineEntry(input: {
  incident_id?: string | null;
  action: string;
  actor: string;
}): Promise<TimelineEntry> {
  const res = await fetch(apiUrl('/api/timeline'), {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(input),
  });
  const data = await handleJsonResponse<{ entry: TimelineEntry }>(res);
  return data.entry;
}

export async function clearActiveTimeline(): Promise<void> {
  const res = await fetch(apiUrl('/api/timeline/active'), { method: 'DELETE' });
  await handleJsonResponse(res);
}

export async function fetchAnalytics(): Promise<AnalyticsData> {
  const res = await fetch(apiUrl('/api/analytics'));
  return handleJsonResponse<AnalyticsData>(res);
}
