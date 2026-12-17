import { z } from 'zod';

export const SeveritySchema = z.enum(['SEV1', 'SEV2', 'SEV3', 'SEV4']);
export const RunbookEffectiveSchema = z.enum(['yes', 'no', 'partial']);

export const SimilarIncidentMatchSchema = z.object({
  incident_id: z.string().min(1),
  title: z.string().min(1),
  similarity_score: z.number().min(0).max(100),
  match_reason: z.string().min(1),
  resolution_summary: z.string().min(1),
  past_outcome_note: z.string().optional(),
});

export const FixStepSchema = z.object({
  step_number: z.number().int().positive(),
  title: z.string().min(1),
  action: z.string().min(1),
  verification_command: z.string().min(1),
  verification_expected: z.string().min(1),
  is_risky: z.boolean(),
  risk_warning: z.string().optional(),
  confirmation_required: z.boolean(),
  source: z.enum(['history', 'suggested_not_from_history']),
  cited_incident_id: z.string().optional(),
});

export const TriageResultSchema = z.object({
  suggestion_id: z.string().optional(),
  no_similar_match: z.boolean(),
  similar_incidents: z.array(SimilarIncidentMatchSchema).max(3),
  likely_root_cause: z.object({
    summary: z.string().min(1),
    confidence_pct: z.number().min(0).max(100),
    from_history: z.boolean(),
    cited_incident_ids: z.array(z.string()),
    uncertainty_note: z.string(),
  }),
  recommended_runbook: z.object({
    runbook_id: z.string().nullable(),
    name: z.string().min(1),
    from_history: z.boolean(),
    historical_success_rate: z.number().min(0).max(100).nullable(),
  }),
  fix_steps: z.array(FixStepSchema).min(1),
  rollback_advice: z.string().min(1),
  escalation_advice: z.string().min(1),
  estimated_ttr_minutes: z.number().min(0).nullable(),
  estimated_ttr_basis: z.string().min(1),
});

export const ExtractedIncidentSchema = z.object({
  title: z.string().min(1),
  date: z.string().optional(),
  severity: SeveritySchema,
  services_affected: z.array(z.string()).default([]),
  symptoms: z.string().min(1),
  error_signatures: z.array(z.string()).default([]),
  root_cause: z.string().default(''),
  resolution_steps: z.array(z.string()).default([]),
  runbook_id: z.string().nullable().default(null),
  runbook_effective: RunbookEffectiveSchema.default('partial'),
  time_to_detect: z.coerce.number().int().min(0).default(5),
  time_to_resolve: z.coerce.number().int().min(0).default(15),
  tags: z.array(z.string()).default([]),
  postmortem_lessons: z.string().default(''),
  follow_up_actions: z.array(z.string()).default([]),
});

export const DraftPostmortemSchema = z.object({
  summary: z.string().min(1),
  impact: z.string().min(1),
  timeline_summary: z.string().min(1),
  root_cause: z.string().min(1),
  resolution: z.string().min(1),
  lessons: z.string().min(1),
  action_items: z.array(z.string()).default([]),
  extracted_incident: ExtractedIncidentSchema,
});

export const VerifiedIncidentSnapshotSchema = z.object({
  title: z.string().trim().min(1).max(300),
  severity: SeveritySchema.default('SEV2'),
  services_affected: z.array(z.string().max(120)).max(20).default([]),
  observed_symptoms: z.string().max(4000).default(''),
  confirmed_root_cause: z.string().max(4000).default(''),
  verified_resolution_steps: z.array(z.string().max(1000)).max(25).default([]),
  verification_evidence: z.string().max(4000).default(''),
  what_worked: z.string().max(4000).default(''),
  what_failed: z.string().max(4000).default(''),
  postmortem_lessons: z.string().max(4000).default(''),
});

export const OutcomeCreateSchema = z.object({
  incident_id: z.string().uuid().nullable().optional(),
  suggestion_id: z.string().trim().min(1).max(200),
  worked: z.boolean(),
  notes: z.string().max(4000).default(''),
  human_verified: z.boolean().optional().default(false),
  retain_in_hindsight: z.boolean().optional().default(false),
  incident_snapshot: VerifiedIncidentSnapshotSchema.optional(),
});

export const HindsightReflectSchema = z.object({
  query: z.string().min(3).max(2000),
  context: z.string().max(3000).optional(),
});

export const HindsightRetainSchema = z.object({
  incident_id: z.string().uuid().nullable().optional(),
  suggestion_id: z.string().trim().min(1).max(200).optional(),
  human_verified: z.boolean(),
  worked: z.boolean(),
  notes: z.string().max(4000).default(''),
  incident_snapshot: VerifiedIncidentSnapshotSchema,
});

export const TimelineCreateSchema = z.object({
  incident_id: z.string().uuid().nullable().optional(),
  action: z.string().min(1).max(2000),
  actor: z.string().min(1).max(120).default('oncall-engineer'),
  timestamp: z.string().optional(),
});

export const RunbookCreateSchema = z.object({
  name: z.string().min(1).max(200),
  steps: z.array(z.string().min(1)).min(1),
  success_rate: z.coerce.number().min(0).max(100).default(100),
  times_used: z.coerce.number().int().min(0).default(0),
});

export const RunbookUpdateSchema = RunbookCreateSchema.partial().extend({
  last_used: z.string().nullable().optional(),
});
