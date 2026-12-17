export type Severity = 'SEV1' | 'SEV2' | 'SEV3' | 'SEV4';
export type RunbookEffectiveness = 'yes' | 'no' | 'partial';

export interface Incident {
  id: string;
  title: string;
  date: string;
  severity: Severity;
  services_affected: string[];
  symptoms: string;
  error_signatures: string[];
  root_cause: string;
  resolution_steps: string[];
  runbook_id: string | null;
  runbook_effective: RunbookEffectiveness | null;
  time_to_detect: number;
  time_to_resolve: number;
  tags: string[];
  postmortem_lessons: string;
  follow_up_actions: string[];
  created_at: string;
}

export interface Runbook {
  id: string;
  name: string;
  steps: string[];
  success_rate: number;
  times_used: number;
  last_used: string | null;
  created_at?: string;
}

export interface Outcome {
  id: string;
  incident_id: string | null;
  suggestion_id: string;
  worked: boolean;
  notes: string;
  created_at: string;
}

export interface TimelineEntry {
  id: string;
  incident_id: string | null;
  action: string;
  actor: string;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface ChatSession {
  id: string;
  incident_context: string;
  messages: ChatMessage[];
  created_at: string;
  updated_at: string;
}

export interface SimilarIncidentMatch {
  incident_id: string;
  title: string;
  similarity_score: number;
  match_reason: string;
  resolution_summary: string;
  past_outcome_note?: string;
}

export interface FixStep {
  step_number: number;
  title: string;
  action: string;
  verification_command: string;
  verification_expected: string;
  is_risky: boolean;
  risk_warning?: string;
  confirmation_required: boolean;
  source: 'history' | 'suggested_not_from_history';
  cited_incident_id?: string;
}

export interface TriageResult {
  suggestion_id: string;
  no_similar_match: boolean;
  similar_incidents: SimilarIncidentMatch[];
  likely_root_cause: {
    summary: string;
    confidence_pct: number;
    from_history: boolean;
    cited_incident_ids: string[];
    uncertainty_note: string;
  };
  recommended_runbook: {
    runbook_id: string | null;
    name: string;
    from_history: boolean;
    historical_success_rate: number | null;
  };
  fix_steps: FixStep[];
  rollback_advice: string;
  escalation_advice: string;
  estimated_ttr_minutes: number | null;
  estimated_ttr_basis: string;
}

export interface ExtractedIncidentInput {
  title: string;
  date?: string;
  severity: Severity;
  services_affected: string[];
  symptoms: string;
  error_signatures: string[];
  root_cause: string;
  resolution_steps: string[];
  runbook_id: string | null;
  runbook_effective: RunbookEffectiveness;
  time_to_detect: number;
  time_to_resolve: number;
  tags: string[];
  postmortem_lessons: string;
  follow_up_actions: string[];
}

export interface DraftPostmortem {
  summary: string;
  impact: string;
  timeline_summary: string;
  root_cause: string;
  resolution: string;
  lessons: string;
  action_items: string[];
  extracted_incident: ExtractedIncidentInput;
}

export interface HybridCandidate extends Incident {
  keyword_score: number;
  semantic_score: number;
  outcome_adjustment: number;
  combined_score: number;
  outcome_history?: {
    positive: number;
    negative: number;
    notes: string[];
  };
}

export type HindsightConnectionState =
  | 'Connected'
  | 'Not Connected'
  | 'Connection Error'
  | 'Memory Recall Successful'
  | 'Memory Retention Successful';

export interface HindsightStatus {
  configured: boolean;
  state: HindsightConnectionState;
  baseUrl: string;
  bankIdConfigured: boolean;
  maskedBankId: string | null;
  lastOperation: string | null;
  lastOperationAt: string | null;
  lastError: string | null;
}

export interface HindsightMemoryItem {
  id: string;
  text: string;
  type: string;
  context: string | null;
  entities: string[];
  tags: string[];
  document_id: string | null;
  occurred_start: string | null;
  metadata: Record<string, string>;
  relevance_score: number | null;
}

export interface HindsightRecallSummary {
  status: HindsightConnectionState;
  count: number;
  memories: HindsightMemoryItem[];
  fallbackUsed: boolean;
  message: string;
  latencyMs?: number;
}

export interface HindsightRetainResponse {
  ok: boolean;
  retained: boolean;
  deduplicated?: boolean;
  documentId?: string;
  bankId?: string;
  itemsCount?: number;
  latencyMs?: number;
  state: HindsightConnectionState;
  message: string;
}

export interface HindsightReflectResponse {
  ok: boolean;
  state: HindsightConnectionState;
  synthesis: string;
  sourceFacts: Array<{
    id: string;
    text: string;
    type: string;
    context: string | null;
    document_id: string | null;
  }>;
  message: string;
}

export interface AppStatus {
  supabaseConfigured: boolean;
  supabaseMode: 'supabase' | 'demo';
  groqEnvConfigured: boolean;
  defaultModel: string;
  maskedEnvGroqKey: string | null;
  hindsight: HindsightStatus;
}

export interface AnalyticsData {
  totalIncidents: number;
  avgMttrMinutes: number;
  avgMttdMinutes: number;
  sev1Count: number;
  recurringRootCauses: Array<{ label: string; count: number; avgTtr: number }>;
  mttrTrend: Array<{ id: string; title: string; date: string; severity: Severity; time_to_resolve: number }>;
  runbookEffectiveness: Array<{ id: string; name: string; success_rate: number; times_used: number; last_used: string | null }>;
}
