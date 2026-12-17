import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  FileText,
  History,
  Lock,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type {
  DraftPostmortem,
  ExtractedIncidentInput,
  FixStep,
  HybridCandidate,
  Incident,
  Runbook,
  Severity,
  TimelineEntry,
  TriageResult,
} from '../shared/types';
import {
  addTimelineEntry,
  clearActiveTimeline,
  generateDraftPostmortem,
  recordOutcome,
  streamTriage,
} from '../lib/api';
import { DraftPostmortemModal } from './DraftPostmortemModal';

export const DEMO_DB_TIMEOUT_ALERT = `[ALERT] PagerDuty SEV1 — checkout-api DB Connection Timeout
Timestamp: 2026-12-16T23:31:04Z
Service: checkout-api, orders-service, pgbouncer-primary
Symptoms:
- HTTP 503 error rate spiked to 42% on POST /api/v1/checkout
- RDS primary CPU is low (28%), but application pods are stalling on DB queries
Log snippet:
2026-12-16T23:30:58Z ERROR checkout-api: timeout acquiring connection from pgbouncer after 5000ms
2026-12-16T23:30:59Z ERROR orders-service: FATAL: remaining connection slots are reserved for non-replication superuser connections
2026-12-16T23:31:01Z WARN  pgbouncer: pooler_db cl_waiting=138 sv_active=40 maxwait=5.12s`;

interface TriageViewProps {
  incidentText: string;
  setIncidentText: (val: string) => void;
  severity: Severity;
  setSeverity: (val: Severity) => void;
  analyzedSeverity: Severity;
  setAnalyzedSeverity: (val: Severity) => void;
  triage: TriageResult | null;
  setTriage: (val: TriageResult | null) => void;
  candidates: HybridCandidate[];
  setCandidates: (val: HybridCandidate[]) => void;
  timelineEntries: TimelineEntry[];
  onRefreshTimeline: () => Promise<void>;
  runbooks: Runbook[];
  onSaveIncident: (input: ExtractedIncidentInput) => Promise<void>;
  onOpenChat: () => void;
  onInspectIncident: (incident: Incident) => void;
  onToast: (type: 'error' | 'success' | 'info', message: string) => void;
}

const SEVERITIES: Array<{ id: Severity; label: string; desc: string }> = [
  { id: 'SEV1', label: 'SEV1', desc: 'Critical production outage' },
  { id: 'SEV2', label: 'SEV2', desc: 'Major service degradation' },
  { id: 'SEV3', label: 'SEV3', desc: 'Moderate scoped impact' },
  { id: 'SEV4', label: 'SEV4', desc: 'Minor or non-urgent issue' },
];

const CLIENT_TRUNCATE_LIMIT = 12000;

const DESTRUCTIVE_COMMAND_PATTERN =
  /\b(pg_terminate_backend|pg_cancel_backend|pg_drop_replication_slot|drop\s+(table|database|index|slot)|truncate\s+table|delete\s+from|alter\s+system|rollout\s+undo|kubectl\s+delete|kubectl\s+scale\b.*replicas=0|rm\s+-rf|flushdb|flushall|kill\s+-9|failover|restart|purge)\b/i;

function isStepRiskyOrDestructive(step: FixStep): boolean {
  if (step.is_risky || step.confirmation_required) return true;
  const combined = `${step.title} ${step.action} ${step.verification_command}`;
  return DESTRUCTIVE_COMMAND_PATTERN.test(combined);
}

function detectSeverityFromText(text: string): Severity | null {
  const match = text.match(/\b(SEV[1-4])\b/i);
  if (!match) return null;
  return match[1].toUpperCase() as Severity;
}

export function TriageView({
  incidentText,
  setIncidentText,
  severity,
  setSeverity,
  analyzedSeverity,
  setAnalyzedSeverity,
  triage,
  setTriage,
  candidates,
  setCandidates,
  timelineEntries,
  onRefreshTimeline,
  runbooks,
  onSaveIncident,
  onOpenChat,
  onInspectIncident,
  onToast,
}: TriageViewProps) {
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [truncationNotice, setTruncationNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmedRiskSteps, setConfirmedRiskSteps] = useState<Record<number, boolean>>({});

  // Learning loop state
  const [feedbackVote, setFeedbackVote] = useState<boolean | null>(null);
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [feedbackSaved, setFeedbackSaved] = useState(false);

  // Timeline state
  const [timelineAction, setTimelineAction] = useState('');
  const [timelineActor, setTimelineActor] = useState('oncall-engineer');
  const [addingTimeline, setAddingTimeline] = useState(false);

  // Draft post-mortem modal
  const [draftingPm, setDraftingPm] = useState(false);
  const [draftPm, setDraftPm] = useState<DraftPostmortem | null>(null);
  const [draftModalOpen, setDraftModalOpen] = useState(false);

  const detectedSeverityInText = useMemo(() => detectSeverityFromText(incidentText), [incidentText]);
  const showSeverityMismatchHint =
    detectedSeverityInText !== null && detectedSeverityInText !== severity;

  const activeSeverityMeta = SEVERITIES.find((s) => s.id === severity) || SEVERITIES[0];

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      onToast('error', 'Unable to copy to clipboard.');
    }
  };

  const runAnalysis = async (overrideText?: string, overrideSeverity?: Severity) => {
    const inputToUse = (overrideText ?? incidentText).trim();
    const severityToUse = overrideSeverity ?? severity;

    if (!inputToUse) {
      onToast('error', 'Paste an alert, log snippet, or symptoms first.');
      return;
    }
    if (overrideText !== undefined) {
      setIncidentText(overrideText);
    }
    if (overrideSeverity !== undefined) {
      setSeverity(overrideSeverity);
    }

    setLoading(true);
    setStatusMessage('Searching incident memory...');
    setIsRateLimited(false);
    setTruncationNotice(null);
    setConfirmedRiskSteps({});
    setFeedbackVote(null);
    setFeedbackNotes('');
    setFeedbackSaved(false);

    try {
      const result = await streamTriage({
        incidentText: inputToUse,
        severity: severityToUse,
        onStatus: (phase, message) => {
          setStatusMessage(message);
          setIsRateLimited(phase === 'rate_limited_retrying');
          if (phase === 'truncated') {
            setTruncationNotice(message);
          }
        },
      });

      setTriage(result.triage);
      setCandidates(result.candidates);
      setAnalyzedSeverity(severityToUse);

      if (result.truncated) {
        setTruncationNotice(
          `Log input exceeded context limit and was truncated from ${result.originalLength.toLocaleString()} to ${result.keptLength.toLocaleString()} characters.`
        );
      }

      await addTimelineEntry({
        incident_id: null,
        action: `Ran AI triage (${severityToUse}): ${result.triage.likely_root_cause.summary.slice(0, 120)}`,
        actor: 'incident-agent',
      }).catch(() => {});
      await onRefreshTimeline();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Triage failed';
      onToast('error', msg);
    } finally {
      setLoading(false);
      setStatusMessage('');
      setIsRateLimited(false);
    }
  };

  const handleAddTimeline = async (actionText?: string) => {
    const action = (actionText ?? timelineAction).trim();
    if (!action) return;
    setAddingTimeline(true);
    try {
      await addTimelineEntry({
        incident_id: null,
        action,
        actor: timelineActor.trim() || 'oncall-engineer',
      });
      if (!actionText) setTimelineAction('');
      await onRefreshTimeline();
      onToast('success', 'Logged to incident timeline.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to log timeline entry.');
    } finally {
      setAddingTimeline(false);
    }
  };

  const handleClearTimeline = async () => {
    try {
      await clearActiveTimeline();
      await onRefreshTimeline();
      onToast('info', 'Active timeline cleared.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to clear timeline.');
    }
  };

  const handleGenerateDraftPm = async () => {
    setDraftingPm(true);
    try {
      const { draft } = await generateDraftPostmortem({
        incidentText: incidentText || 'Active production incident',
        severity: triage ? analyzedSeverity : severity,
        triage,
      });
      setDraftPm(draft);
      setDraftModalOpen(true);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to draft post-mortem.');
    } finally {
      setDraftingPm(false);
    }
  };

  const handleSubmitFeedback = async (worked: boolean) => {
    if (!triage) return;
    setFeedbackVote(worked);
    setSubmittingFeedback(true);
    try {
      const primaryIncidentId = triage.similar_incidents[0]?.incident_id || null;
      await recordOutcome({
        incident_id: primaryIncidentId,
        suggestion_id: triage.suggestion_id,
        worked,
        notes:
          feedbackNotes.trim() ||
          (worked ? 'Suggestion helped mitigate incident.' : 'Suggestion did not resolve issue.'),
      });
      setFeedbackSaved(true);
      onToast('success', 'Outcome saved. Future hybrid rankings will factor this feedback.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save outcome.');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const severitySegmentStyle = (sev: Severity, active: boolean) => {
    if (!active) {
      return 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent';
    }
    switch (sev) {
      case 'SEV1':
        return 'bg-red-500/15 text-red-200 border border-red-500/40';
      case 'SEV2':
        return 'bg-amber-500/15 text-amber-200 border border-amber-500/40';
      case 'SEV3':
        return 'bg-sky-500/15 text-sky-200 border border-sky-500/40';
      case 'SEV4':
        return 'bg-slate-700/60 text-slate-100 border border-slate-600';
    }
  };

  const severityTextTone = (sev: Severity) => {
    switch (sev) {
      case 'SEV1':
        return 'text-red-300';
      case 'SEV2':
        return 'text-amber-300';
      case 'SEV3':
        return 'text-sky-300';
      case 'SEV4':
        return 'text-slate-300';
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT PANE: Incident Input & Timeline */}
      <div className="lg:col-span-5 space-y-6">
        {/* Incident Input Panel */}
        <section className="surface-card rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-lg font-semibold text-slate-50">
                Incident Triage
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Paste production telemetry or alert logs to query historical memory.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSeverity('SEV1');
                setIncidentText(DEMO_DB_TIMEOUT_ALERT);
              }}
              className="text-xs font-medium text-[#F97316] hover:text-[#FB923C] transition-colors whitespace-nowrap shrink-0"
            >
              Load DB Demo
            </button>
          </div>

          {/* Severity Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Incident Severity</span>
              <span className="text-xs text-slate-400">{activeSeverityMeta.desc}</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-[#080D18] p-1.5 border border-slate-800/80">
              {SEVERITIES.map((sev) => (
                <button
                  key={sev.id}
                  type="button"
                  onClick={() => setSeverity(sev.id)}
                  className={`py-2 rounded-lg text-xs font-mono font-semibold transition-all duration-150 whitespace-nowrap shrink-0 ${severitySegmentStyle(
                    sev.id,
                    severity === sev.id
                  )}`}
                >
                  {sev.label}
                </button>
              ))}
            </div>
            {showSeverityMismatchHint && detectedSeverityInText && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-700/50 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                <span>
                  Alert text references <span className="font-mono font-semibold">{detectedSeverityInText}</span> while{' '}
                  <span className="font-mono font-semibold">{severity}</span> is selected.
                </span>
                <button
                  type="button"
                  onClick={() => setSeverity(detectedSeverityInText)}
                  className="font-semibold text-[#F97316] hover:text-[#FB923C] whitespace-nowrap shrink-0"
                >
                  Match {detectedSeverityInText}
                </button>
              </div>
            )}
          </div>

          {/* Alert / Log Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="incident-input" className="text-xs font-medium text-slate-300">
                Alert, Stack Trace, or Symptoms
              </label>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {incidentText.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              id="incident-input"
              rows={9}
              value={incidentText}
              onChange={(e) => setIncidentText(e.target.value)}
              placeholder="Paste PagerDuty alert, PostgreSQL/Kubernetes error logs, or symptom summary..."
              className="w-full rounded-xl border border-slate-800 bg-[#080D18] px-4 py-3 text-[13px] font-mono text-slate-100 placeholder:text-slate-500 focus:border-[#F97316]/70 focus:outline-none leading-relaxed transition-colors"
            />
            {incidentText.length > CLIENT_TRUNCATE_LIMIT && (
              <p className="text-xs text-amber-300">
                Input exceeds {CLIENT_TRUNCATE_LIMIT.toLocaleString()} characters; head and tail log lines will be preserved automatically.
              </p>
            )}
          </div>

          {/* Primary Action */}
          <button
            type="button"
            onClick={() => runAnalysis()}
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#F97316] px-5 py-3 text-sm font-semibold text-[#070B14] hover:bg-[#FB923C] disabled:opacity-60 transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316]/60"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            <span>{loading ? 'Analyzing Incident...' : 'Analyze Incident'}</span>
          </button>
        </section>

        {/* Compact Incident Timeline */}
        <section className="surface-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#F97316]" />
              <h2 className="font-display text-base font-semibold text-slate-100">
                Incident Timeline
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                · {timelineEntries.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {timelineEntries.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearTimeline}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-red-300 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleGenerateDraftPm}
                disabled={draftingPm}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#080D18] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800/80 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {draftingPm ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                )}
                <span>Draft Post-mortem</span>
              </button>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={timelineAction}
              onChange={(e) => setTimelineAction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddTimeline();
              }}
              placeholder="Record action or observation..."
              className="flex-1 rounded-lg border border-slate-800 bg-[#080D18] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#F97316]/70 focus:outline-none"
            />
            <input
              type="text"
              value={timelineActor}
              onChange={(e) => setTimelineActor(e.target.value)}
              aria-label="Timeline actor"
              className="w-28 rounded-lg border border-slate-800 bg-[#080D18] px-2.5 py-2 text-xs font-mono text-slate-300 focus:border-[#F97316]/70 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => handleAddTimeline()}
              disabled={addingTimeline || !timelineAction.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700/70 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Log</span>
            </button>
          </div>

          {timelineEntries.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              No actions logged yet. Triage runs and verified step logs appear here chronologically.
            </p>
          ) : (
            <div className="relative pl-4 space-y-3 max-h-72 overflow-y-auto pr-1 before:content-[''] before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-slate-800">
              {timelineEntries.map((entry) => (
                <div key={entry.id} className="relative flex items-start justify-between gap-3 text-xs">
                  <span
                    aria-hidden="true"
                    className="absolute -left-4 top-1.5 w-2.5 h-2.5 rounded-full bg-[#0D1322] border border-slate-600"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-slate-200 leading-snug">{entry.action}</p>
                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                      <span>{entry.actor}</span>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0 pt-0.5">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* RIGHT PANE: AI Investigation & Remediation */}
      <div className="lg:col-span-7 space-y-6">
        {truncationNotice && (
          <div className="rounded-xl border border-amber-700/60 bg-amber-950/30 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{truncationNotice}</span>
          </div>
        )}

        {loading && (
          <div className="space-y-5">
            <div
              className={`rounded-xl border px-4 py-3.5 text-xs flex items-center gap-3 ${
                isRateLimited
                  ? 'border-amber-600/60 bg-amber-950/40 text-amber-200'
                  : 'border-slate-800 bg-[#0D1322] text-slate-200'
              }`}
            >
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#F97316]" />
              <span>{statusMessage || 'Analyzing incident...'}</span>
            </div>

            <div className="surface-card rounded-2xl p-6 space-y-4 animate-pulse">
              <div className="h-5 w-1/3 rounded bg-slate-800/80" />
              <div className="h-4 w-full rounded bg-slate-800/80" />
              <div className="h-4 w-4/5 rounded bg-slate-800/80" />
              <div className="grid grid-cols-3 gap-4 pt-3">
                <div className="h-16 rounded-xl bg-slate-800/60" />
                <div className="h-16 rounded-xl bg-slate-800/60" />
                <div className="h-16 rounded-xl bg-slate-800/60" />
              </div>
            </div>

            <div className="surface-card rounded-2xl p-6 space-y-3 animate-pulse">
              <div className="h-5 w-1/4 rounded bg-slate-800/80" />
              <div className="h-24 w-full rounded-xl bg-slate-800/60" />
              <div className="h-24 w-full rounded-xl bg-slate-800/60" />
            </div>
          </div>
        )}

        {!loading && !triage && (
          <div className="surface-card rounded-2xl p-10 text-center space-y-5">
            <div className="mx-auto w-11 h-11 rounded-xl border border-slate-800 bg-[#080D18] flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-[#F97316]" />
            </div>
            <div className="space-y-2 max-w-lg mx-auto">
              <h2 className="font-display text-xl font-semibold text-slate-50">
                AI Investigation Workspace
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Paste an alert or log snippet to run hybrid PostgreSQL full-text and signature retrieval. IncidentMind AI surfaces matching historical outages, confidence-scored root cause analysis, and human-gated remediation steps.
              </p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => runAnalysis(DEMO_DB_TIMEOUT_ALERT, 'SEV1')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-5 py-2.5 text-xs font-semibold text-[#070B14] hover:bg-[#FB923C] transition-colors"
              >
                <span>Run Demo DB Connection Timeout Triage</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {!loading && triage && (
          <div className="space-y-6">
            {/* 1. AI INVESTIGATION PANEL */}
            <section className="surface-card rounded-2xl overflow-hidden">
              {/* Investigation Header */}
              <div className="border-b border-slate-800/90 bg-[#090E1B] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <Sparkles className="w-4 h-4 text-[#F97316]" />
                  <h2 className="font-display text-base font-semibold text-slate-50">
                    AI Investigation
                  </h2>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className={`font-mono font-semibold ${severityTextTone(analyzedSeverity)}`}>
                    {analyzedSeverity}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-slate-400">
                    {triage.likely_root_cause.from_history
                      ? `Grounded in ${triage.likely_root_cause.cited_incident_ids.length} historical citation(s)`
                      : 'Suggested, not from history'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={onOpenChat}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0D1322] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>Follow up in Chat</span>
                </button>
              </div>

              <div className="p-6 space-y-6">
                {/* Likely Root Cause + Confidence Level */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                  <div className="md:col-span-8 space-y-2">
                    <p className="text-xs font-medium text-slate-400">Likely Root Cause</p>
                    <p className="text-[15px] font-medium text-slate-50 leading-relaxed">
                      {triage.likely_root_cause.summary}
                    </p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {triage.likely_root_cause.uncertainty_note}
                    </p>
                  </div>

                  {/* Confidence Readout */}
                  <div className="md:col-span-4 rounded-xl bg-[#080D18] border border-slate-800/80 p-4 space-y-2.5">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs font-medium text-slate-400">Confidence</span>
                      <span className="font-mono text-lg font-semibold tabular-nums text-slate-50">
                        {triage.likely_root_cause.confidence_pct}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#F97316]"
                        style={{
                          width: `${Math.min(100, Math.max(0, triage.likely_root_cause.confidence_pct))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {triage.likely_root_cause.from_history
                        ? 'Supported by past incident records'
                        : 'No direct historical match'}
                    </p>
                  </div>
                </div>

                {/* Supporting Evidence & Runbook */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-5 border-t border-slate-800/80">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-400">Supporting Evidence</p>
                    {triage.likely_root_cause.cited_incident_ids.length > 0 ? (
                      <div className="space-y-1">
                        {triage.likely_root_cause.cited_incident_ids.map((id) => {
                          const cand = candidates.find((c) => c.id === id);
                          return (
                            <div key={id} className="text-xs">
                              {cand ? (
                                <button
                                  type="button"
                                  onClick={() => onInspectIncident(cand)}
                                  className="text-left font-mono text-[#F97316] hover:text-[#FB923C] transition-colors"
                                >
                                  {id.slice(0, 8)}… · {cand.severity}
                                </button>
                              ) : (
                                <span className="font-mono text-slate-300">{id.slice(0, 8)}…</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        No verified historical citations matched this signature.
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <p className="text-xs text-slate-400 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-slate-500" />
                      <span>Recommended Runbook</span>
                    </p>
                    <p className="text-sm font-semibold text-slate-100">
                      {triage.recommended_runbook.name}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-slate-400">
                      {triage.recommended_runbook.from_history &&
                      triage.recommended_runbook.historical_success_rate !== null
                        ? `Historical success rate: ${triage.recommended_runbook.historical_success_rate}%`
                        : 'Suggested, not from history'}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <p className="text-xs text-slate-400">Estimated Time to Resolve</p>
                    <p className="text-sm font-semibold font-mono tabular-nums text-slate-100">
                      {triage.estimated_ttr_minutes !== null
                        ? `~${triage.estimated_ttr_minutes} minutes`
                        : 'Insufficient history'}
                    </p>
                    <p className="text-xs text-slate-400 leading-snug">
                      {triage.estimated_ttr_basis}
                    </p>
                  </div>
                </div>

                {/* Recommended Investigation Summary (Rollback & Escalation) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-5 border-t border-slate-800/80">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-200">
                      Containment & Rollback Advice
                    </p>
                    <p className="text-xs text-slate-400 leading-relaxed">{triage.rollback_advice}</p>
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-200">Escalation Path</p>
                    <p className="text-xs text-slate-400 leading-relaxed">{triage.escalation_advice}</p>
                  </div>
                </div>

                {/* Historical Incidents Sub-section */}
                <div className="pt-5 border-t border-slate-800/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <History className="w-4 h-4 text-slate-400" />
                      <h3 className="text-sm font-semibold text-slate-100">
                        Matched Historical Incidents
                      </h3>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {triage.similar_incidents.length} matched
                    </span>
                  </div>

                  {triage.no_similar_match || triage.similar_incidents.length === 0 ? (
                    <p className="text-xs text-slate-400 rounded-xl bg-[#080D18] border border-slate-800/80 px-4 py-3">
                      No closely matching historical incidents were found in Supabase memory. Recommendations below are marked as suggested, not from history.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/80 rounded-xl bg-[#080D18] border border-slate-800/80 px-4">
                      {triage.similar_incidents.map((match) => {
                        const fullCandidate = candidates.find((c) => c.id === match.incident_id);
                        return (
                          <div key={match.incident_id} className="py-3.5 space-y-1.5">
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                  <span className="font-mono tabular-nums font-semibold text-[#F97316]">
                                    {match.similarity_score}% match
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono text-slate-400">
                                    {match.incident_id}
                                  </span>
                                  {fullCandidate && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className={`font-mono ${severityTextTone(fullCandidate.severity)}`}>
                                        {fullCandidate.severity}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono tabular-nums">
                                        TTR {fullCandidate.time_to_resolve}m
                                      </span>
                                    </>
                                  )}
                                </div>
                                <h4 className="text-sm font-semibold text-slate-100">{match.title}</h4>
                              </div>
                              {fullCandidate && (
                                <button
                                  type="button"
                                  onClick={() => onInspectIncident(fullCandidate)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-700/80 text-xs text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap shrink-0"
                                >
                                  Inspect
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-slate-300 leading-relaxed">
                              <span className="text-slate-500">Match evidence: </span>
                              {match.match_reason}
                            </p>
                            <p className="text-xs text-slate-300 leading-relaxed">
                              <span className="text-slate-500">Resolution: </span>
                              {match.resolution_summary}
                            </p>
                            {match.past_outcome_note && (
                              <p className="text-xs text-emerald-300/90">
                                Outcome history: {match.past_outcome_note}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* 2. REMEDIATION STEPS (Clean Numbered Cards + Mandatory Risk Authorization) */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-50">
                    Remediation Steps
                  </h2>
                  <p className="text-xs text-slate-400">
                    Ordered by fastest historical resolution · destructive actions require human authorization
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {triage.fix_steps.length} steps
                </span>
              </div>

              <div className="space-y-3.5">
                {triage.fix_steps.map((step) => {
                  const requiresAuthorization = isStepRiskyOrDestructive(step);
                  const isAuthorized = Boolean(confirmedRiskSteps[step.step_number]);
                  const stepUnlocked = !requiresAuthorization || isAuthorized;

                  return (
                    <article
                      key={step.step_number}
                      className={`rounded-2xl p-5 space-y-3.5 transition-colors duration-150 ${
                        requiresAuthorization
                          ? 'bg-[#160D13] border border-red-900/60 shadow-sm'
                          : 'surface-card'
                      }`}
                    >
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-mono font-semibold tabular-nums shrink-0 mt-0.5 ${
                              requiresAuthorization
                                ? 'bg-red-500/15 border border-red-500/40 text-red-200'
                                : 'bg-[#080D18] border border-slate-700/80 text-[#F97316]'
                            }`}
                          >
                            {String(step.step_number).padStart(2, '0')}
                          </span>
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                              <span>
                                {step.source === 'history'
                                  ? step.cited_incident_id
                                    ? `From history (${step.cited_incident_id.slice(0, 8)}…)`
                                    : 'From history'
                                  : 'Suggested, not from history'}
                              </span>
                              {requiresAuthorization && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-red-300 font-semibold">
                                    Risky / destructive action
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm font-semibold text-slate-50">{step.title}</h3>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={!stepUnlocked}
                            onClick={() => handleCopy(`step-${step.step_number}`, step.action)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#080D18] px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap"
                          >
                            {copiedKey === `step-${step.step_number}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <ClipboardCopy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === `step-${step.step_number}` ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={!stepUnlocked}
                            onClick={() =>
                              handleAddTimeline(`Authorized & executed Step ${step.step_number}: ${step.title}`)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#080D18] px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Log Step</span>
                          </button>
                        </div>
                      </div>

                      <p className="text-sm text-slate-200 leading-relaxed pl-10.5">
                        {step.action}
                      </p>

                      {/* Risky / Destructive Action Authorization Banner */}
                      {requiresAuthorization && (
                        <div className="ml-0 sm:ml-10.5 rounded-xl border border-red-800/60 bg-[#200D14]/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-2.5 text-xs text-red-100 leading-relaxed">
                            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                            <div className="space-y-0.5">
                              <p className="font-semibold text-red-200">
                                Human Review & Authorization Required
                              </p>
                              <p className="text-red-200/85">
                                {step.risk_warning ||
                                  'This step modifies live database connections, pods, or state. Review blast radius and verify target environment before authorizing.'}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmedRiskSteps((prev) => ({
                                ...prev,
                                [step.step_number]: !prev[step.step_number],
                              }))
                            }
                            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                              isAuthorized
                                ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-200'
                                : 'bg-red-500/20 border border-red-400/50 text-red-100 hover:bg-red-500/30'
                            }`}
                          >
                            {isAuthorized ? 'Authorized by Human' : 'Authorize Step'}
                          </button>
                        </div>
                      )}

                      {/* Verification Command Block */}
                      <div className="ml-0 sm:ml-10.5 rounded-xl border border-slate-800/80 bg-[#080D18] p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-400">Verification check</span>
                          {!stepUnlocked ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-red-300/90">
                              <Lock className="w-3 h-3" />
                              <span>Authorize step above to unlock copy</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                handleCopy(`cmd-${step.step_number}`, step.verification_command)
                              }
                              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 transition-colors"
                            >
                              {copiedKey === `cmd-${step.step_number}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <ClipboardCopy className="w-3 h-3" />
                              )}
                              <span>
                                {copiedKey === `cmd-${step.step_number}` ? 'Copied' : 'Copy command'}
                              </span>
                            </button>
                          )}
                        </div>
                        <pre className="text-xs font-mono text-emerald-300/95 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                          {step.verification_command}
                        </pre>
                        <p className="text-xs text-slate-400">
                          Expected: <span className="text-slate-300">{step.verification_expected}</span>
                        </p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            {/* 3. LEARNING LOOP OUTCOME FEEDBACK */}
            <section className="surface-card rounded-2xl p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Resolution Outcome Feedback
                  </h3>
                  <p className="text-xs text-slate-400">
                    Record whether these suggestions mitigated the outage to improve future hybrid search rankings.
                  </p>
                </div>
                {feedbackSaved && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Saved to outcomes</span>
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={feedbackNotes}
                  onChange={(e) => setFeedbackNotes(e.target.value)}
                  placeholder="Optional notes on what worked or failed..."
                  className="flex-1 rounded-xl border border-slate-800 bg-[#080D18] px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#F97316]/70 focus:outline-none"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={submittingFeedback}
                    onClick={() => handleSubmitFeedback(true)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      feedbackVote === true
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700/80 bg-[#080D18] text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    <span>Worked</span>
                  </button>
                  <button
                    type="button"
                    disabled={submittingFeedback}
                    onClick={() => handleSubmitFeedback(false)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      feedbackVote === false
                        ? 'border-red-500/50 bg-red-500/15 text-red-200'
                        : 'border-slate-700/80 bg-[#080D18] text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                    <span>Did not work</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>

      <DraftPostmortemModal
        open={draftModalOpen}
        draft={draftPm}
        runbooks={runbooks}
        onClose={() => setDraftModalOpen(false)}
        onSaveIncident={onSaveIncident}
      />
    </div>
  );
}
