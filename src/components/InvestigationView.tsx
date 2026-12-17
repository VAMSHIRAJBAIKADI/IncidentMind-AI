import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Database,
  FileText,
  History,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type {
  AppStatus,
  ChatMessage,
  DraftPostmortem,
  ExtractedIncidentInput,
  FixStep,
  HindsightRecallSummary,
  HindsightReflectResponse,
  HindsightRetainResponse,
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
  reflectHindsight,
  retainHindsightMemory,
  streamChat,
  streamTriage,
} from '../lib/api';
import { DraftPostmortemModal } from './DraftPostmortemModal';
import type { IncidentStage } from './OverviewView';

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

interface InvestigationViewProps {
  status: AppStatus | null;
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
  hindsightRecall: HindsightRecallSummary | null;
  setHindsightRecall: (val: HindsightRecallSummary | null) => void;
  timelineEntries: TimelineEntry[];
  onRefreshTimeline: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onOpenSettings: () => void;
  runbooks: Runbook[];
  activeStage: IncidentStage;
  setActiveStage: (stage: IncidentStage) => void;
  humanVerified: boolean;
  setHumanVerified: (val: boolean) => void;
  onMarkDetected: () => void;
  defaultActor: string;
  pendingChatPrompt: string | null;
  onConsumePendingChatPrompt: () => void;
  onSaveIncident: (input: ExtractedIncidentInput) => Promise<void>;
  onInspectIncident: (incident: Incident) => void;
  onRefreshKnowledgeBase: () => Promise<void>;
  onToast: (type: 'error' | 'success' | 'info', message: string) => void;
}

const SEVERITIES: Array<{ id: Severity; label: string; desc: string }> = [
  { id: 'SEV1', label: 'SEV1', desc: 'Critical production outage' },
  { id: 'SEV2', label: 'SEV2', desc: 'Major service degradation' },
  { id: 'SEV3', label: 'SEV3', desc: 'Moderate scoped impact' },
  { id: 'SEV4', label: 'SEV4', desc: 'Minor or non-urgent issue' },
];

const STAGES: IncidentStage[] = ['Triage', 'Investigating', 'Fixing', 'Resolved'];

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

const SUGGESTED_CHAT_PROMPTS = [
  'Which remediation step should I run first and what is the blast radius?',
  'Walk me through a safe rollback plan if mitigation does not hold.',
  'Compare current symptoms against the cited historical outage.',
  'Which verification metrics confirm full service recovery?',
];

export function InvestigationView({
  status,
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
  hindsightRecall,
  setHindsightRecall,
  timelineEntries,
  onRefreshTimeline,
  onRefreshStatus,
  onOpenSettings,
  runbooks,
  activeStage,
  setActiveStage,
  humanVerified,
  setHumanVerified,
  onMarkDetected,
  defaultActor,
  pendingChatPrompt,
  onConsumePendingChatPrompt,
  onSaveIncident,
  onInspectIncident,
  onRefreshKnowledgeBase,
  onToast,
}: InvestigationViewProps) {
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [truncationNotice, setTruncationNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmedRiskSteps, setConfirmedRiskSteps] = useState<Record<number, boolean>>({});
  const [composerOpen, setComposerOpen] = useState(!triage);

  // Learning loop & Hindsight retention state
  const [feedbackVote, setFeedbackVote] = useState<boolean | null>(null);
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [retainingHindsight, setRetainingHindsight] = useState(false);
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [retainResult, setRetainResult] = useState<HindsightRetainResponse | null>(null);

  // Hindsight Reflect state
  const [reflectLoading, setReflectLoading] = useState(false);
  const [reflectResult, setReflectResult] = useState<HindsightReflectResponse | null>(null);

  // Timeline state
  const [timelineAction, setTimelineAction] = useState('');
  const [timelineActor, setTimelineActor] = useState(defaultActor || 'oncall-engineer');
  const [addingTimeline, setAddingTimeline] = useState(false);

  // Draft post-mortem modal
  const [draftingPm, setDraftingPm] = useState(false);
  const [draftPm, setDraftPm] = useState<DraftPostmortem | null>(null);
  const [draftModalOpen, setDraftModalOpen] = useState(false);

  // Embedded Follow-up Streaming Chat
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatStreamingText, setChatStreamingText] = useState('');
  const [chatStreaming, setChatStreaming] = useState(false);
  const [chatStatusNote, setChatStatusNote] = useState<string | null>(null);
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTimelineActor(defaultActor || 'oncall-engineer');
  }, [defaultActor]);

  useEffect(() => {
    chatScrollRef.current?.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [chatMessages, chatStreamingText]);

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
    if (overrideText !== undefined) setIncidentText(overrideText);
    if (overrideSeverity !== undefined) setSeverity(overrideSeverity);

    onMarkDetected();
    setActiveStage('Triage');
    setHumanVerified(false);
    setLoading(true);
    setStatusMessage('Searching incident memory...');
    setIsRateLimited(false);
    setTruncationNotice(null);
    setConfirmedRiskSteps({});
    setFeedbackVote(null);
    setFeedbackNotes('');
    setFeedbackSaved(false);
    setRetainingHindsight(false);
    setRetainResult(null);
    setReflectResult(null);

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
      setHindsightRecall(result.hindsightRecall ?? null);
      setAnalyzedSeverity(severityToUse);
      setActiveStage('Investigating');
      setComposerOpen(false);
      await onRefreshStatus();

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

  const handleAddTimeline = async (actionText?: string, silentToast = false) => {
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
      if (!silentToast) {
        onToast('success', 'Logged to incident timeline.');
      }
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

  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const getLinkedIncidentUuid = (): string | null => {
    const raw = triage?.similar_incidents[0]?.incident_id;
    return raw && UUID_REGEX.test(raw) ? raw : null;
  };

  const getActiveSuggestionId = (): string => {
    const raw = triage?.suggestion_id?.trim();
    return raw || `triage-${Date.now().toString(36)}`;
  };

  const buildIncidentSnapshot = () => {
    const firstLine =
      incidentText
        .split('\n')
        .map((l) => l.trim())
        .find(Boolean)
        ?.replace(/^\[ALERT\]\s*/i, '') || `${analyzedSeverity} Production Incident`;
    const serviceLineMatch = incidentText.match(/Service[s]?:\s*(.+)/i);
    const services = (
      serviceLineMatch
        ? serviceLineMatch[1]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : candidates[0]?.services_affected || []
    )
      .slice(0, 20)
      .map((s) => s.slice(0, 100));

    const evidenceText =
      feedbackNotes.trim() ||
      (triage?.fix_steps || [])
        .map((s) => s.verification_expected)
        .filter(Boolean)
        .slice(0, 2)
        .join(' | ');

    return {
      title: firstLine.slice(0, 280),
      severity: triage ? analyzedSeverity : severity,
      services_affected: services,
      observed_symptoms: incidentText.slice(0, 3500),
      confirmed_root_cause: (triage?.likely_root_cause.summary || '').slice(0, 3500),
      verified_resolution_steps: (triage?.fix_steps || [])
        .slice(0, 25)
        .map((s) => `${s.step_number}. ${s.title}: ${s.action}`.slice(0, 900)),
      verification_evidence: evidenceText.slice(0, 3500),
      what_worked: (
        feedbackNotes.trim() || `Verified remediation steps resolved ${analyzedSeverity} outage.`
      ).slice(0, 3500),
      what_failed: '',
      postmortem_lessons: (triage?.rollback_advice || '').slice(0, 3500),
    };
  };

  const retainVerifiedExperience = async () => {
    if (!triage) return;
    setRetainingHindsight(true);
    try {
      const res = await retainHindsightMemory({
        incident_id: getLinkedIncidentUuid(),
        suggestion_id: getActiveSuggestionId(),
        human_verified: true,
        worked: true,
        notes: (feedbackNotes.trim() || 'Engineer verified root cause and remediation.').slice(0, 3500),
        incident_snapshot: buildIncidentSnapshot(),
      });
      setRetainResult(res);
      await onRefreshStatus();
      if (res.ok && res.retained) {
        setActiveStage('Resolved');
        onToast('success', res.message);
      } else if (res.ok && res.deduplicated) {
        onToast('info', res.message);
      } else {
        onToast('error', `Hindsight storage failed: ${res.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to store memory in Hindsight.';
      setRetainResult({
        ok: false,
        retained: false,
        state: 'Connection Error',
        message: msg,
      });
      onToast('error', `Hindsight storage failed: ${msg}`);
    } finally {
      setRetainingHindsight(false);
    }
  };

  const handleToggleHumanVerified = async () => {
    const next = !humanVerified;
    setHumanVerified(next);
    if (!next) return;

    await handleAddTimeline(
      `Human verification confirmed root cause (${analyzedSeverity}): ${
        triage?.likely_root_cause.summary.slice(0, 100) || 'Active incident hypothesis'
      }`,
      true
    );

    if (feedbackVote === true && triage) {
      await retainVerifiedExperience();
    } else if (feedbackVote === false) {
      onToast(
        'info',
        'Finding verified in timeline. Failed resolutions are not stored as verified fixes in Hindsight.'
      );
    } else {
      onToast(
        'info',
        "Finding marked verified in timeline. Click 'Worked & Retain' below once remediation succeeds to store in Hindsight."
      );
    }
  };

  const handleSubmitFeedback = async (worked: boolean) => {
    if (!triage) return;
    setFeedbackVote(worked);
    setSubmittingFeedback(true);
    setRetainResult(null);
    const shouldRetain = worked && humanVerified;
    try {
      const notes = (
        feedbackNotes.trim() ||
        (worked ? 'Suggestion helped mitigate incident.' : 'Suggestion did not resolve issue.')
      ).slice(0, 3500);

      const res = await recordOutcome({
        incident_id: getLinkedIncidentUuid(),
        suggestion_id: getActiveSuggestionId(),
        worked,
        notes,
        human_verified: humanVerified,
        retain_in_hindsight: shouldRetain,
        incident_snapshot: shouldRetain ? buildIncidentSnapshot() : undefined,
      });

      setFeedbackSaved(true);

      if (shouldRetain) {
        const retention = res.hindsightRetention ?? {
          ok: false,
          retained: false,
          state: 'Connection Error' as const,
          message: 'Server did not return Hindsight storage confirmation.',
        };
        setRetainResult(retention);
        if (retention.ok && retention.retained) {
          setActiveStage('Resolved');
        }
        await Promise.all([onRefreshKnowledgeBase(), onRefreshStatus()]);
        if (retention.ok && retention.retained) {
          onToast('success', retention.message);
        } else if (retention.ok && retention.deduplicated) {
          onToast('info', retention.message);
        } else {
          onToast(
            'error',
            `Outcome saved in Supabase, but Hindsight storage failed: ${retention.message}`
          );
        }
      } else {
        await Promise.all([onRefreshKnowledgeBase(), onRefreshStatus()]);
        if (worked && !humanVerified) {
          onToast(
            'info',
            "Outcome saved in Supabase only. Click 'Verify Finding' to confirm verification and retain in Hindsight."
          );
        } else {
          onToast(
            'info',
            'Outcome saved in Supabase. Failed resolutions are not retained as verified experiences in Hindsight.'
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save outcome.';
      if (shouldRetain) {
        setRetainResult({
          ok: false,
          retained: false,
          state: 'Connection Error',
          message: msg,
        });
      }
      onToast('error', msg);
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const handleReflect = async () => {
    setReflectLoading(true);
    try {
      const query = incidentText.trim()
        ? `What recurring root causes, pitfalls, and verified remediation lessons apply to an outage with these symptoms?\n${incidentText.slice(0, 900)}`
        : 'Synthesize recurring root causes, verified fixes, and postmortem lessons across stored production incidents.';
      const res = await reflectHindsight({
        query,
        context: triage ? `Current AI hypothesis: ${triage.likely_root_cause.summary}` : undefined,
      });
      setReflectResult(res);
      await onRefreshStatus();
      if (!res.ok) {
        onToast('info', res.message);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to run Hindsight reflection.');
    } finally {
      setReflectLoading(false);
    }
  };

  const handleSendChat = async (promptOverride?: string) => {
    const content = (promptOverride ?? chatInput).trim();
    if (!content || chatStreaming) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now().toString(36)}`,
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
    };

    const nextMessages = [...chatMessages, userMsg];
    setChatMessages(nextMessages);
    if (!promptOverride) setChatInput('');
    setChatStreaming(true);
    setChatStreamingText('');
    setChatStatusNote(null);

    try {
      let accumulated = '';
      await streamChat({
        messages: nextMessages,
        incidentText,
        triage,
        sessionId: chatSessionId,
        onStatus: (msg) => setChatStatusNote(msg),
        onDelta: (delta) => {
          accumulated += delta;
          setChatStreamingText(accumulated);
          setChatStatusNote(null);
        },
        onDone: (nextSessionId, assistantMsg) => {
          setChatSessionId(nextSessionId);
          setChatMessages((prev) => [...prev, assistantMsg]);
          setChatStreamingText('');
        },
      });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Chat stream failed');
      setChatStreamingText('');
    } finally {
      setChatStreaming(false);
      setChatStatusNote(null);
    }
  };

  useEffect(() => {
    if (pendingChatPrompt) {
      handleSendChat(pendingChatPrompt);
      onConsumePendingChatPrompt();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingChatPrompt]);

  const severityTone = (sev: Severity) => {
    switch (sev) {
      case 'SEV1':
        return 'text-[#F472B6] border-[#F472B6]/40 bg-[#F472B6]/10';
      case 'SEV2':
        return 'text-[#FB923C] border-[#F97316]/40 bg-[#F97316]/10';
      case 'SEV3':
        return 'text-[#38BDF8] border-[#38BDF8]/40 bg-[#38BDF8]/10';
      case 'SEV4':
        return 'text-[#A78BFA] border-[#8B5CF6]/40 bg-[#8B5CF6]/10';
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. INVESTIGATION HEADER & STAGE BAR */}
      <section className="resq-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <Sparkles className="w-4 h-4 text-[#F472B6]" />
              <h1 className="font-display text-xl font-semibold text-white">
                AI Investigation Workspace
              </h1>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span className={`font-mono font-semibold px-2 py-0.5 rounded-md border ${severityTone(triage ? analyzedSeverity : severity)}`}>
                {triage ? analyzedSeverity : severity}
              </span>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span
                className={`inline-flex items-center gap-1.5 font-medium ${
                  humanVerified ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {humanVerified ? 'Human Verification: Confirmed' : 'Human Verification: Pending Review'}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Separates model-generated hypotheses from verified historical evidence and enforces explicit human authorization for risky actions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Stage Selector */}
            <div className="flex items-center gap-1 rounded-xl bg-[#121217] p-1 border border-white/[0.06]">
              {STAGES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setActiveStage(st)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                    activeStage === st
                      ? 'bg-[#262632] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#121217] text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] transition-colors whitespace-nowrap"
            >
              {composerOpen ? 'Hide Alert Input' : 'Edit Alert / Logs'}
            </button>

            <button
              type="button"
              onClick={handleGenerateDraftPm}
              disabled={draftingPm}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-white/10 bg-[#121217] text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {draftingPm ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
              )}
              <span>Draft Post-mortem</span>
            </button>
          </div>
        </div>

        {/* Collapsible / Primary Alert Intake Composer */}
        {composerOpen && (
          <div className="pt-4 border-t border-white/[0.07] grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-4 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300">Severity</span>
                  <span className="text-[11px] text-zinc-400">{activeSeverityMeta.desc}</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-[#121217] p-1.5 border border-white/[0.06]">
                  {SEVERITIES.map((sev) => (
                    <button
                      key={sev.id}
                      type="button"
                      onClick={() => setSeverity(sev.id)}
                      className={`py-2 rounded-lg text-xs font-mono font-semibold transition-colors whitespace-nowrap ${
                        severity === sev.id
                          ? severityTone(sev.id)
                          : 'text-zinc-400 hover:text-zinc-100 border border-transparent'
                      }`}
                    >
                      {sev.label}
                    </button>
                  ))}
                </div>

                {showSeverityMismatchHint && detectedSeverityInText && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-600/40 bg-amber-950/25 px-3 py-2 text-xs text-amber-200">
                    <span>
                      Alert mentions <span className="font-mono font-semibold">{detectedSeverityInText}</span> while{' '}
                      <span className="font-mono font-semibold">{severity}</span> is selected.
                    </span>
                    <button
                      type="button"
                      onClick={() => setSeverity(detectedSeverityInText)}
                      className="font-semibold text-[#FB923C] hover:text-orange-200 whitespace-nowrap shrink-0"
                    >
                      Match {detectedSeverityInText}
                    </button>
                  </div>
                )}
              </div>

              <div className="resq-inset rounded-xl p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Primary Store</span>
                  <span className="font-mono text-[#38BDF8]">
                    {status?.supabaseConfigured ? 'Supabase Hybrid FTS' : 'Demo Memory Fallback'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-400">Hindsight Memory</span>
                  <span
                    className={`font-mono ${
                      status?.hindsight.state === 'Connection Error'
                        ? 'text-red-300'
                        : status?.hindsight.configured
                        ? 'text-emerald-300'
                        : 'text-zinc-400'
                    }`}
                  >
                    {status?.hindsight.state || 'Not Connected'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => runAnalysis()}
                  disabled={loading}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#F97316] px-4 py-2.5 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>{loading ? 'Analyzing Incident...' : 'Analyze Incident'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSeverity('SEV1');
                    setIncidentText(DEMO_DB_TIMEOUT_ALERT);
                    onMarkDetected();
                  }}
                  className="px-3.5 py-2.5 rounded-xl border border-white/10 bg-[#121217] text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] transition-colors whitespace-nowrap"
                >
                  Demo Alert
                </button>
              </div>
            </div>

            <div className="lg:col-span-8 space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="investigation-alert-input" className="text-xs font-medium text-zinc-300">
                  Incident Alert, Stack Trace, or Telemetry Snippet
                </label>
                <span className="text-xs font-mono tabular-nums text-zinc-500">
                  {incidentText.length.toLocaleString()} chars
                </span>
              </div>
              <textarea
                id="investigation-alert-input"
                rows={7}
                value={incidentText}
                onChange={(e) => {
                  setIncidentText(e.target.value);
                  if (e.target.value.trim()) onMarkDetected();
                }}
                placeholder="Paste PagerDuty alert, PostgreSQL/Kubernetes logs, or symptom summary..."
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-4 py-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none leading-relaxed"
              />
              {incidentText.length > CLIENT_TRUNCATE_LIMIT && (
                <p className="text-xs text-amber-300">
                  Input exceeds {CLIENT_TRUNCATE_LIMIT.toLocaleString()} characters; head and tail log lines will be preserved automatically.
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {truncationNotice && (
        <div className="rounded-xl border border-amber-700/50 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{truncationNotice}</span>
        </div>
      )}

      {loading && (
        <div className="space-y-4">
          <div
            className={`rounded-xl border px-4 py-3.5 text-xs flex items-center gap-3 ${
              isRateLimited
                ? 'border-amber-600/50 bg-amber-950/30 text-amber-200'
                : 'border-white/10 bg-[#18181D] text-zinc-200'
            }`}
          >
            <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#F472B6]" />
            <span>{statusMessage || 'Running hybrid retrieval and Groq analysis...'}</span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 resq-card rounded-2xl p-6 space-y-4 animate-pulse">
              <div className="h-5 w-1/3 rounded bg-white/10" />
              <div className="h-4 w-full rounded bg-white/10" />
              <div className="h-4 w-4/5 rounded bg-white/10" />
              <div className="h-24 rounded-xl bg-white/5" />
            </div>
            <div className="lg:col-span-5 resq-card rounded-2xl p-6 space-y-4 animate-pulse">
              <div className="h-5 w-1/2 rounded bg-white/10" />
              <div className="h-20 rounded-xl bg-white/5" />
              <div className="h-20 rounded-xl bg-white/5" />
            </div>
          </div>
        </div>
      )}

      {!loading && !triage && (
        <section className="resq-card rounded-2xl p-10 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-gradient-to-br from-[#F472B6]/15 via-[#8B5CF6]/15 to-[#38BDF8]/15 border border-white/10 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-[#A78BFA]" />
          </div>
          <div className="space-y-2 max-w-xl mx-auto">
            <h2 className="font-display text-xl font-semibold text-white">
              Ready to investigate an outage
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Paste production logs above or run the demo database timeout alert. IncidentMind AI searches Supabase memory using hybrid full-text and signature scoring, then separates AI hypotheses from verified citations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runAnalysis(DEMO_DB_TIMEOUT_ALERT, 'SEV1')}
            className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-5 py-2.5 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] transition-colors"
          >
            <span>Run Demo SEV1 DB Timeout Analysis</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {!loading && triage && (
        <div className="space-y-6">
          {/* 2. AI SUMMARY + HYPOTHESES VS VERIFIED FINDINGS + SIMILAR HISTORICAL INCIDENTS */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left 7 cols: AI Investigation Summary & Evidence */}
            <section className="xl:col-span-7 resq-card rounded-2xl overflow-hidden">
              <div className="h-[2px] w-full bg-gradient-to-r from-[#F472B6] via-[#8B5CF6] to-[#38BDF8]" />
              <div className="p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-white">
                      AI Investigation Summary
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {triage.likely_root_cause.from_history
                        ? `Hypothesis grounded in ${triage.likely_root_cause.cited_incident_ids.length} historical citation(s)`
                        : 'AI hypothesis only — no matching historical record verified'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleHumanVerified}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      humanVerified
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#121217] text-zinc-200 hover:bg-[#1E1E26]'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{humanVerified ? 'Verified by Engineer' : 'Mark Finding Verified'}</span>
                  </button>
                </div>

                {/* Possible Root Cause (AI Hypothesis) + Confidence */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                  <div className="md:col-span-8 resq-inset rounded-xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#A78BFA]">
                        {humanVerified ? 'Verified Root Cause Finding' : 'AI Root Cause Hypothesis'}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">
                        {triage.likely_root_cause.from_history ? 'History-backed' : 'Unverified'}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-white leading-relaxed">
                      {triage.likely_root_cause.summary}
                    </p>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      {triage.likely_root_cause.uncertainty_note}
                    </p>
                  </div>

                  <div className="md:col-span-4 resq-inset rounded-xl p-4 flex flex-col justify-between space-y-3">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs text-zinc-400">Confidence</span>
                      <span className="font-display text-2xl font-semibold tabular-nums text-white">
                        {triage.likely_root_cause.confidence_pct}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#F472B6] via-[#8B5CF6] to-[#38BDF8]"
                        style={{
                          width: `${Math.min(100, Math.max(0, triage.likely_root_cause.confidence_pct))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      {triage.likely_root_cause.from_history
                        ? 'Cross-referenced with Supabase records'
                        : 'Treat as provisional until logs verify'}
                    </p>
                  </div>
                </div>

                {/* Verified Evidence vs Suggested Guidance */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-white/[0.06]">
                  <div className="resq-inset rounded-xl p-3.5 space-y-1.5">
                    <p className="text-xs text-zinc-400">Supporting Citations</p>
                    {triage.likely_root_cause.cited_incident_ids.length > 0 ? (
                      <div className="space-y-1.5">
                        {triage.likely_root_cause.cited_incident_ids.map((id) => {
                          const cand = candidates.find((c) => c.id === id);
                          return (
                            <div key={id} className="text-xs">
                              {cand ? (
                                <button
                                  type="button"
                                  onClick={() => onInspectIncident(cand)}
                                  className="text-left font-mono text-[#38BDF8] hover:text-sky-200 transition-colors"
                                >
                                  {id.slice(0, 8)}… · {cand.severity}
                                </button>
                              ) : (
                                <span className="font-mono text-zinc-300">{id.slice(0, 8)}…</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-500">No historical citations matched.</p>
                    )}
                  </div>

                  <div className="resq-inset rounded-xl p-3.5 space-y-1.5">
                    <p className="text-xs text-zinc-400 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-[#F472B6]" />
                      <span>Recommended Runbook</span>
                    </p>
                    <p className="text-xs font-semibold text-white">
                      {triage.recommended_runbook.name}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-zinc-400">
                      {triage.recommended_runbook.from_history &&
                      triage.recommended_runbook.historical_success_rate !== null
                        ? `Verified success: ${triage.recommended_runbook.historical_success_rate}%`
                        : 'Suggested, not from history'}
                    </p>
                  </div>

                  <div className="resq-inset rounded-xl p-3.5 space-y-1.5">
                    <p className="text-xs text-zinc-400">Estimated Resolution</p>
                    <p className="text-xs font-semibold font-mono tabular-nums text-white">
                      {triage.estimated_ttr_minutes !== null
                        ? `~${triage.estimated_ttr_minutes} minutes`
                        : 'Insufficient history'}
                    </p>
                    <p className="text-[11px] text-zinc-400 leading-snug">
                      {triage.estimated_ttr_basis}
                    </p>
                  </div>
                </div>

                {/* Containment / Rollback & Escalation */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/[0.06]">
                  <div className="resq-inset rounded-xl p-3.5 space-y-1">
                    <p className="text-xs font-semibold text-zinc-200">Containment & Rollback Advice</p>
                    <p className="text-xs text-zinc-400 leading-relaxed">{triage.rollback_advice}</p>
                  </div>
                  <div className="resq-inset rounded-xl p-3.5 space-y-1">
                    <p className="text-xs font-semibold text-zinc-200">Escalation Path</p>
                    <p className="text-xs text-zinc-400 leading-relaxed">{triage.escalation_advice}</p>
                  </div>
                </div>
              </div>
            </section>

            {/* Right 5 cols: Similar Historical Incidents + Memory Status */}
            <section className="xl:col-span-5 resq-card rounded-2xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-[#8B5CF6]" />
                    <h2 className="font-display text-lg font-semibold text-white">
                      Similar Historical Incidents
                    </h2>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Retrieved via PostgreSQL hybrid FTS + Groq re-ranking
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-zinc-300">
                  {triage.similar_incidents.length} matched
                </span>
              </div>

              {/* Hindsight Long-Term Memory Status & Recall */}
              <div className="resq-inset rounded-xl p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-zinc-300 font-medium">
                    <Brain className="w-3.5 h-3.5 text-[#A78BFA]" />
                    <span>Hindsight Long-Term Memory</span>
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      (hindsightRecall?.status || status?.hindsight.state) === 'Connection Error'
                        ? 'text-red-300'
                        : hindsightRecall?.status === 'Memory Recall Successful' ||
                          status?.hindsight.configured
                        ? 'text-emerald-300'
                        : 'text-zinc-400'
                    }`}
                  >
                    {hindsightRecall?.status || status?.hindsight.state || 'Not Connected'}
                  </span>
                </div>

                {hindsightRecall && hindsightRecall.memories.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                      <span>{hindsightRecall.count} recalled experience(s)</span>
                      {hindsightRecall.latencyMs !== undefined && (
                        <span>{hindsightRecall.latencyMs}ms</span>
                      )}
                    </div>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {hindsightRecall.memories.map((mem) => (
                        <div
                          key={mem.id}
                          className="rounded-lg border border-white/[0.06] bg-[#121217] p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400">
                            <span className="text-[#A78BFA] uppercase">{mem.type}</span>
                            <span>
                              {mem.relevance_score !== null
                                ? `${mem.relevance_score}% relevance`
                                : mem.document_id || mem.id.slice(0, 8)}
                            </span>
                          </div>
                          {mem.context && (
                            <p className="text-[11px] font-medium text-zinc-200">{mem.context}</p>
                          )}
                          <p className="text-[11px] text-zinc-400 line-clamp-3 leading-relaxed">
                            {mem.text}
                          </p>
                          {mem.entities.length > 0 && (
                            <p className="text-[10px] font-mono text-zinc-500 truncate">
                              Entities: {mem.entities.join(', ')}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 leading-snug">
                    <span>
                      {hindsightRecall?.message ||
                        status?.hindsight.lastError ||
                        'Hindsight is not configured; Supabase PostgreSQL fallback active.'}
                    </span>
                    {!status?.hindsight.configured && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="text-[#38BDF8] hover:text-sky-200 font-medium whitespace-nowrap shrink-0"
                      >
                        Settings
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                  <span className="text-[11px] text-zinc-500">
                    Synthesize patterns across past experiences
                  </span>
                  <button
                    type="button"
                    onClick={handleReflect}
                    disabled={reflectLoading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121217] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-[#1E1E26] disabled:opacity-50 transition-colors shrink-0"
                  >
                    {reflectLoading ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3 text-[#A78BFA]" />
                    )}
                    <span>Reflect</span>
                  </button>
                </div>

                {reflectResult && (
                  <div className="rounded-lg border border-[#8B5CF6]/30 bg-[#161522] p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#A78BFA]">
                        Hindsight Reflection (AI Synthesis)
                      </span>
                      <span className="font-mono text-zinc-400">{reflectResult.state}</span>
                    </div>
                    {reflectResult.ok ? (
                      <>
                        <p className="text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed">
                          {reflectResult.synthesis}
                        </p>
                        {reflectResult.sourceFacts.length > 0 && (
                          <div className="pt-1.5 border-t border-white/[0.06] space-y-1">
                            <p className="text-[10px] font-mono text-zinc-400 uppercase">
                              Verified Source Facts ({reflectResult.sourceFacts.length})
                            </p>
                            {reflectResult.sourceFacts.slice(0, 3).map((fact) => (
                              <p
                                key={fact.id}
                                className="text-[11px] text-zinc-400 leading-snug line-clamp-2"
                              >
                                • {fact.text}
                              </p>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-[11px] text-zinc-400">{reflectResult.message}</p>
                    )}
                  </div>
                )}
              </div>

              {triage.no_similar_match || triage.similar_incidents.length === 0 ? (
                <p className="resq-inset rounded-xl p-4 text-xs text-zinc-400 leading-relaxed">
                  No closely matching historical incidents were found in Supabase memory. Troubleshooting steps are clearly marked as suggested rather than verified history.
                </p>
              ) : (
                <div className="space-y-3 max-h-[430px] overflow-y-auto pr-1">
                  {triage.similar_incidents.map((match) => {
                    const fullCandidate = candidates.find((c) => c.id === match.incident_id);
                    return (
                      <div key={match.incident_id} className="resq-inset rounded-xl p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
                              <span className="font-semibold text-[#F472B6]">
                                {match.similarity_score}% match
                              </span>
                              <span className="text-zinc-600">·</span>
                              <span className="text-zinc-400">{match.incident_id.slice(0, 8)}</span>
                              {fullCandidate && (
                                <>
                                  <span className="text-zinc-600">·</span>
                                  <span className="text-zinc-300">
                                    {fullCandidate.severity} · {fullCandidate.time_to_resolve}m TTR
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm font-semibold text-white leading-snug">
                              {match.title}
                            </h3>
                          </div>
                          {fullCandidate && (
                            <button
                              type="button"
                              onClick={() => onInspectIncident(fullCandidate)}
                              className="px-2.5 py-1 rounded-lg border border-white/10 text-xs text-zinc-300 hover:bg-white/[0.06] hover:text-white transition-colors whitespace-nowrap shrink-0"
                            >
                              Inspect
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-zinc-300 leading-relaxed">
                          <span className="text-zinc-500">Evidence: </span>
                          {match.match_reason}
                        </p>
                        <p className="text-xs text-zinc-300 leading-relaxed">
                          <span className="text-zinc-500">Resolution: </span>
                          {match.resolution_summary}
                        </p>
                        {match.past_outcome_note && (
                          <p className="text-xs text-emerald-300/90">
                            Outcome log: {match.past_outcome_note}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* 3. RECOMMENDED TROUBLESHOOTING & REMEDIATION STEPS */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Recommended Troubleshooting & Remediation Steps
                </h2>
                <p className="text-xs text-zinc-400">
                  Distinguishes history-verified fixes from AI suggestions · destructive database & infra commands require explicit human authorization
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-zinc-400">
                {triage.fix_steps.length} steps
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {triage.fix_steps.map((step) => {
                const requiresAuthorization = isStepRiskyOrDestructive(step);
                const isAuthorized = Boolean(confirmedRiskSteps[step.step_number]);
                const stepUnlocked = !requiresAuthorization || isAuthorized;

                return (
                  <article
                    key={step.step_number}
                    className={`rounded-2xl p-5 flex flex-col justify-between space-y-4 transition-colors ${
                      requiresAuthorization
                        ? 'bg-[#1D1216] border border-red-500/35'
                        : 'resq-card'
                    }`}
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-xl flex items-center justify-center text-xs font-mono font-semibold tabular-nums shrink-0 ${
                              requiresAuthorization
                                ? 'bg-red-500/15 border border-red-500/40 text-red-200'
                                : 'bg-[#121217] border border-white/10 text-[#F472B6]'
                            }`}
                          >
                            {String(step.step_number).padStart(2, '0')}
                          </span>
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span
                                className={
                                  step.source === 'history'
                                    ? 'text-[#38BDF8] font-medium'
                                    : 'text-[#A78BFA] font-medium'
                                }
                              >
                                {step.source === 'history'
                                  ? step.cited_incident_id
                                    ? `Verified History (${step.cited_incident_id.slice(0, 8)}…)`
                                    : 'Verified History'
                                  : 'AI Hypothesis (Not from history)'}
                              </span>
                              {requiresAuthorization && (
                                <>
                                  <span className="text-zinc-600">·</span>
                                  <span className="text-red-300 font-semibold">
                                    Risky / Destructive Action
                                  </span>
                                </>
                              )}
                            </div>
                            <h3 className="text-sm font-semibold text-white leading-snug">
                              {step.title}
                            </h3>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={!stepUnlocked}
                            onClick={() => handleCopy(`step-${step.step_number}`, step.action)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#121217] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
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
                            onClick={() => {
                              setActiveStage('Fixing');
                              handleAddTimeline(
                                `Authorized & executed Step ${step.step_number}: ${step.title}`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#121217] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Log</span>
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-zinc-300 leading-relaxed">{step.action}</p>

                      {requiresAuthorization && (
                        <div className="rounded-xl border border-red-500/40 bg-[#271218] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-2.5 text-xs text-red-100 leading-relaxed">
                            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                            <div className="space-y-0.5">
                              <p className="font-semibold text-red-200">
                                Human Review & Authorization Required
                              </p>
                              <p className="text-red-200/80">
                                {step.risk_warning ||
                                  'This command modifies live database connections, state, or running workloads. Verify target environment before authorizing.'}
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
                    </div>

                    <div className="resq-inset rounded-xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-zinc-400">Verification command</span>
                        {!stepUnlocked ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-red-300">
                            <Lock className="w-3 h-3" />
                            <span>Authorize step to unlock</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`cmd-${step.step_number}`, step.verification_command)
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white transition-colors"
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
                      <pre className="text-xs font-mono text-emerald-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                        {step.verification_command}
                      </pre>
                      <p className="text-[11px] text-zinc-400">
                        Expected: <span className="text-zinc-200">{step.verification_expected}</span>
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* 4. INCIDENT TIMELINE + STREAMING FOLLOW-UP CHAT + OUTCOME LEARNING LOOP */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Timeline + Feedback (6 cols) */}
            <div className="xl:col-span-6 space-y-6">
              <section className="resq-card rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#F97316]" />
                    <h2 className="font-display text-base font-semibold text-white">
                      Incident Timeline
                    </h2>
                    <span className="text-xs font-mono tabular-nums text-zinc-500">
                      · {timelineEntries.length}
                    </span>
                  </div>
                  {timelineEntries.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearTimeline}
                      className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-red-300 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={timelineAction}
                    onChange={(e) => setTimelineAction(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddTimeline();
                    }}
                    placeholder="Record mitigation action or observation..."
                    className="flex-1 rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={timelineActor}
                    onChange={(e) => setTimelineActor(e.target.value)}
                    aria-label="Timeline actor"
                    className="w-32 rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-xs font-mono text-zinc-300 focus:border-[#8B5CF6]/70 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddTimeline()}
                    disabled={addingTimeline || !timelineAction.trim()}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#F97316] px-3.5 py-2 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Log</span>
                  </button>
                </div>

                {timelineEntries.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-2">
                    No actions logged yet. Triage runs, verifications, and step logs appear here chronologically.
                  </p>
                ) : (
                  <div className="relative pl-4 space-y-3 max-h-64 overflow-y-auto pr-1 before:content-[''] before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-white/10">
                    {timelineEntries.map((entry) => (
                      <div key={entry.id} className="relative flex items-start justify-between gap-3 text-xs">
                        <span
                          aria-hidden="true"
                          className="absolute -left-4 top-1.5 w-2.5 h-2.5 rounded-full bg-[#18181D] border border-[#8B5CF6]"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-zinc-200 leading-snug">{entry.action}</p>
                          <span className="text-[11px] font-mono text-zinc-500">{entry.actor}</span>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-zinc-500 shrink-0 pt-0.5">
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

              {/* Outcome Learning Loop + Verified Hindsight Retention */}
              <section className="resq-card rounded-2xl p-6 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-white">
                      Resolution Outcome Feedback
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Save outcome telemetry to Supabase and retain engineer-verified resolutions in Hindsight.
                    </p>
                  </div>
                  {feedbackSaved && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#38BDF8] font-medium">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Saved in Supabase</span>
                    </span>
                  )}
                </div>

                {!humanVerified ? (
                  <div className="rounded-xl border border-amber-600/35 bg-amber-950/20 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-200">
                    <span>
                      {feedbackVote === true
                        ? 'Outcome marked worked in Supabase. Click Verify Finding to confirm and retain this verified resolution in Hindsight.'
                        : 'Human verification is pending — confirm the root cause before marking Worked & Retain to store in Hindsight long-term memory.'}
                    </span>
                    <button
                      type="button"
                      disabled={retainingHindsight || submittingFeedback}
                      onClick={handleToggleHumanVerified}
                      className="font-semibold text-[#F97316] hover:text-[#FB923C] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {retainingHindsight ? 'Retaining...' : 'Verify Finding'}
                    </button>
                  </div>
                ) : !retainResult && !submittingFeedback && !retainingHindsight && feedbackVote !== false ? (
                  <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-zinc-200">
                    <span>
                      Finding verified in timeline — not yet stored in Hindsight. Click{' '}
                      <strong className="text-white">Worked &amp; Retain</strong> below once remediation succeeds.
                    </span>
                  </div>
                ) : null}

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={feedbackNotes}
                    onChange={(e) => setFeedbackNotes(e.target.value)}
                    placeholder="Verification evidence & notes on what worked or failed..."
                    className="flex-1 rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={submittingFeedback || retainingHindsight}
                      onClick={() => handleSubmitFeedback(true)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                        feedbackVote === true
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#121217] text-zinc-200 hover:bg-white/[0.06]'
                      }`}
                    >
                      {submittingFeedback || retainingHindsight ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ThumbsUp className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {submittingFeedback || retainingHindsight
                          ? humanVerified || retainingHindsight
                            ? 'Retaining...'
                            : 'Saving...'
                          : humanVerified
                          ? 'Worked & Retain'
                          : 'Worked'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={submittingFeedback || retainingHindsight}
                      onClick={() => handleSubmitFeedback(false)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                        feedbackVote === false
                          ? 'border-red-500/50 bg-red-500/15 text-red-200'
                          : 'border-white/10 bg-[#121217] text-zinc-200 hover:bg-white/[0.06]'
                      }`}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>Did not work</span>
                    </button>
                  </div>
                </div>

                {retainResult && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 ${
                      retainResult.ok && (retainResult.retained || retainResult.deduplicated)
                        ? 'border-emerald-700/50 bg-emerald-950/30 text-emerald-200'
                        : 'border-red-700/50 bg-red-950/30 text-red-200'
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <Brain
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          retainResult.ok && (retainResult.retained || retainResult.deduplicated)
                            ? 'text-emerald-300'
                            : 'text-red-300'
                        }`}
                      />
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-semibold">{retainResult.state}</p>
                        <p className="text-[11px] opacity-90 break-words">{retainResult.message}</p>
                      </div>
                    </div>
                    {(!retainResult.ok || (!retainResult.retained && !retainResult.deduplicated)) &&
                      humanVerified &&
                      feedbackVote === true && (
                        <button
                          type="button"
                          disabled={retainingHindsight}
                          onClick={retainVerifiedExperience}
                          className="font-semibold text-red-200 hover:text-white underline whitespace-nowrap shrink-0"
                        >
                          {retainingHindsight ? 'Retrying...' : 'Retry Retain'}
                        </button>
                      )}
                  </div>
                )}
              </section>
            </div>

            {/* Embedded Streaming Investigation Chat (6 cols) */}
            <section className="xl:col-span-6 resq-card rounded-2xl overflow-hidden flex flex-col h-[470px]">
              <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141419] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <Bot className="w-4 h-4 text-[#A78BFA]" />
                  <div>
                    <h2 className="font-display text-sm font-semibold text-white">
                      Interactive AI Follow-up
                    </h2>
                    <p className="text-[11px] text-zinc-400">
                      Streaming assistant grounded in current triage & historical citations
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {chatStatusNote && (
                    <span className="text-[11px] font-mono text-amber-300">{chatStatusNote}</span>
                  )}
                  {chatMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setChatMessages([]);
                        setChatSessionId(null);
                        setChatStreamingText('');
                      }}
                      className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-5 space-y-3.5">
                {chatMessages.length === 0 && !chatStreamingText && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <MessageSquare className="w-3.5 h-3.5 text-[#F472B6]" />
                      <span>Ask a follow-up question or pick a quick prompt:</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {SUGGESTED_CHAT_PROMPTS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          disabled={chatStreaming}
                          onClick={() => handleSendChat(p)}
                          className="text-left resq-inset rounded-xl px-3.5 py-2.5 text-xs text-zinc-300 hover:bg-[#1E1E26] hover:text-white transition-colors leading-snug"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-[#8B5CF6]/15 border border-[#8B5CF6]/35 text-zinc-100'
                          : 'resq-inset text-zinc-200'
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                ))}

                {chatStreamingText && (
                  <div className="flex flex-col items-start">
                    <div className="max-w-[90%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap resq-inset text-zinc-200">
                      {chatStreamingText}
                    </div>
                  </div>
                )}

                {chatStreaming && !chatStreamingText && (
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F472B6]" />
                    <span>{chatStatusNote || 'Streaming response...'}</span>
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendChat();
                }}
                className="border-t border-white/[0.07] bg-[#141419] p-3.5 flex gap-2.5"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask about rollback safety, query lock diagnosis, or citations..."
                  className="flex-1 rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={chatStreaming || !chatInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  {chatStreaming ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Send</span>
                </button>
              </form>
            </section>
          </div>
        </div>
      )}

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
