import { useMemo, useState, useEffect } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FileText,
  Layers,
  Loader2,
  Search,
  Send,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type {
  AnalyticsData,
  AppStatus,
  ChatMessage,
  HybridCandidate,
  Incident,
  Outcome,
  Runbook,
  Severity,
  TimelineEntry,
  TriageResult,
} from '../shared/types';
import { streamChat } from '../lib/api';

export type IncidentStage = 'Triage' | 'Investigating' | 'Fixing' | 'Resolved';

interface OverviewViewProps {
  status: AppStatus | null;
  incidents: Incident[];
  runbooks: Runbook[];
  outcomes: Outcome[];
  analytics: AnalyticsData | null;
  timelineEntries: TimelineEntry[];
  incidentText: string;
  severity: Severity;
  analyzedSeverity: Severity;
  triage: TriageResult | null;
  candidates: HybridCandidate[];
  activeStage: IncidentStage;
  activeDetectedAt: number | null;
  hasActiveIncident: boolean;
  onNavigate: (
    tab: 'overview' | 'incidents' | 'investigation' | 'metrics' | 'history' | 'knowledge' | 'postmortems'
  ) => void;
  onInspectIncident: (incident: Incident) => void;
  onLoadDemoAlert: () => void;
  onOpenSettings: () => void;
  onQuickPromptToChat: (prompt: string) => void;
  onToast: (type: 'error' | 'success' | 'info', message: string) => void;
}

type RangeWindow = 'all' | '90d' | '30d' | '7d';

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function extractServicesFromAlert(text: string): string[] {
  const lineMatch = text.match(/Service[s]?:\s*(.+)/i);
  if (lineMatch) {
    return lineMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
  }
  return [];
}

function buildDonutSegments(
  items: Array<{ label: string; value: number; color: string }>,
  radius: number
) {
  const total = items.reduce((acc, item) => acc + item.value, 0);
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return items.map((item) => {
    const fraction = total > 0 ? item.value / total : 0;
    const length = fraction * circumference;
    const dashArray = `${length.toFixed(2)} ${(circumference - length).toFixed(2)}`;
    const dashOffset = -offset;
    offset += length;
    return {
      ...item,
      fraction,
      dashArray,
      dashOffset,
    };
  });
}

export function OverviewView({
  status,
  incidents,
  runbooks,
  outcomes,
  analytics,
  timelineEntries,
  incidentText,
  severity,
  analyzedSeverity,
  triage,
  candidates,
  activeStage,
  activeDetectedAt,
  hasActiveIncident,
  onNavigate,
  onInspectIncident,
  onLoadDemoAlert,
  onOpenSettings,
  onQuickPromptToChat,
  onToast,
}: OverviewViewProps) {
  const [range, setRange] = useState<RangeWindow>('all');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Inline AI Assistant widget state
  const [assistantInput, setAssistantInput] = useState('');
  const [assistantReply, setAssistantReply] = useState('');
  const [assistantStreaming, setAssistantStreaming] = useState(false);

  useEffect(() => {
    if (!hasActiveIncident) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasActiveIncident]);

  const filteredIncidents = useMemo(() => {
    if (range === 'all') return incidents;
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return incidents.filter((inc) => new Date(inc.date).getTime() >= cutoff);
  }, [incidents, range]);

  const sevCounts = useMemo(() => {
    const counts: Record<Severity, number> = { SEV1: 0, SEV2: 0, SEV3: 0, SEV4: 0 };
    filteredIncidents.forEach((inc) => {
      counts[inc.severity] = (counts[inc.severity] || 0) + 1;
    });
    return counts;
  }, [filteredIncidents]);

  const allSevCounts = useMemo(() => {
    const counts: Record<Severity, number> = { SEV1: 0, SEV2: 0, SEV3: 0, SEV4: 0 };
    incidents.forEach((inc) => {
      counts[inc.severity] = (counts[inc.severity] || 0) + 1;
    });
    return counts;
  }, [incidents]);

  const effCounts = useMemo(() => {
    let yes = 0;
    let partial = 0;
    let no = 0;
    let unrated = 0;
    incidents.forEach((inc) => {
      if (inc.runbook_effective === 'yes') yes += 1;
      else if (inc.runbook_effective === 'partial') partial += 1;
      else if (inc.runbook_effective === 'no') no += 1;
      else unrated += 1;
    });
    return { yes, partial, no, unrated };
  }, [incidents]);

  const mttrDelta = useMemo(() => {
    const trend = analytics?.mttrTrend || [];
    if (trend.length < 4) return null;
    const mid = Math.floor(trend.length / 2);
    const early = trend.slice(0, mid);
    const recent = trend.slice(mid);
    const earlyAvg = early.reduce((a, b) => a + b.time_to_resolve, 0) / early.length;
    const recentAvg = recent.reduce((a, b) => a + b.time_to_resolve, 0) / recent.length;
    return Math.round(recentAvg - earlyAvg);
  }, [analytics]);

  const summaryCounts = useMemo(() => {
    return {
      Triage: hasActiveIncident && activeStage === 'Triage' ? 1 : 0,
      Investigating: hasActiveIncident && activeStage === 'Investigating' ? 1 : 0,
      Fixing: hasActiveIncident && activeStage === 'Fixing' ? 1 : 0,
      Resolved: incidents.length + (hasActiveIncident && activeStage === 'Resolved' ? 1 : 0),
    };
  }, [hasActiveIncident, activeStage, incidents.length]);

  const chartSeries = useMemo(() => {
    const ordered = [...filteredIncidents].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    if (ordered.length === 0) {
      return {
        coords: [] as Array<{
          x: number;
          y: number;
          ttr: number;
          ttd: number;
          title: string;
          date: string;
          severity: Severity;
        }>,
        linePath: '',
        areaPath: '',
        maxVal: 60,
      };
    }

    const w = 520;
    const h = 175;
    const padX = 18;
    const padTop = 18;
    const padBottom = 22;
    const usableW = w - padX * 2;
    const usableH = h - padTop - padBottom;
    const maxVal = Math.max(...ordered.map((i) => i.time_to_resolve), 15);

    const coords = ordered.map((inc, idx) => {
      const x = ordered.length === 1 ? w / 2 : padX + (idx / (ordered.length - 1)) * usableW;
      const y = padTop + usableH - (inc.time_to_resolve / maxVal) * usableH;
      return {
        x,
        y,
        ttr: inc.time_to_resolve,
        ttd: inc.time_to_detect,
        title: inc.title,
        date: new Date(inc.date).toLocaleDateString([], { month: 'short', day: 'numeric' }),
        severity: inc.severity,
      };
    });

    const linePath = coords
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');

    const baselineY = padTop + usableH;
    const areaPath =
      coords.length > 1
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY} L ${coords[0].x.toFixed(
            1
          )} ${baselineY} Z`
        : '';

    return { coords, linePath, areaPath, maxVal };
  }, [filteredIncidents]);

  const activeServices = useMemo(() => {
    const parsed = extractServicesFromAlert(incidentText);
    if (parsed.length > 0) return parsed;
    if (candidates[0]?.services_affected?.length) return candidates[0].services_affected.slice(0, 3);
    return ['Production service'];
  }, [incidentText, candidates]);

  const positiveOutcomeStats = useMemo(() => {
    if (outcomes.length === 0) return null;
    const worked = outcomes.filter((o) => o.worked).length;
    return {
      total: outcomes.length,
      worked,
      pct: Math.round((worked / outcomes.length) * 100),
    };
  }, [outcomes]);

  const severityDonut = useMemo(
    () =>
      buildDonutSegments(
        [
          { label: 'SEV1', value: allSevCounts.SEV1, color: '#F472B6' },
          { label: 'SEV2', value: allSevCounts.SEV2, color: '#F97316' },
          { label: 'SEV3', value: allSevCounts.SEV3, color: '#38BDF8' },
          { label: 'SEV4', value: allSevCounts.SEV4, color: '#8B5CF6' },
        ],
        38
      ),
    [allSevCounts]
  );

  const effectivenessDonut = useMemo(
    () =>
      buildDonutSegments(
        [
          { label: 'Effective', value: effCounts.yes, color: '#34D399' },
          { label: 'Partial', value: effCounts.partial, color: '#FBBF24' },
          { label: 'Ineffective', value: effCounts.no, color: '#FB7185' },
          { label: 'Unrated', value: effCounts.unrated, color: '#52525B' },
        ],
        38
      ),
    [effCounts]
  );

  const handleAssistantAsk = async (promptText?: string) => {
    const query = (promptText ?? assistantInput).trim();
    if (!query || assistantStreaming) return;

    if (!promptText) setAssistantInput('');
    setAssistantStreaming(true);
    setAssistantReply('');

    const userMsg: ChatMessage = {
      id: `ov-${Date.now()}`,
      role: 'user',
      content: query,
      timestamp: new Date().toISOString(),
    };

    try {
      let acc = '';
      await streamChat({
        messages: [userMsg],
        incidentText,
        triage,
        sessionId: null,
        onDelta: (delta) => {
          acc += delta;
          setAssistantReply(acc);
        },
        onDone: (_sid, msg) => {
          setAssistantReply(msg.content);
        },
      });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Assistant request failed.');
    } finally {
      setAssistantStreaming(false);
    }
  };

  const activeCount = hasActiveIncident && activeStage !== 'Resolved' ? 1 : 0;
  const criticalCount =
    (analytics?.sev1Count ?? allSevCounts.SEV1) +
    (activeCount > 0 && (triage ? analyzedSeverity : severity) === 'SEV1' ? 1 : 0);
  const avgMttr = analytics?.avgMttrMinutes ?? 0;
  const avgMttd = analytics?.avgMttdMinutes ?? 0;

  return (
    <div className="space-y-6">
      {/* TOP SECTION: Welcome & 4 KPI Cards */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Welcome to IncidentMind AI
            </h1>
            <p className="text-sm text-zinc-400">
              AI incident triage grounded in {incidents.length} resolved outage records and{' '}
              {runbooks.length} runbooks.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onLoadDemoAlert}
              className="px-4 py-2 rounded-xl border border-white/10 bg-[#18181D] text-xs font-medium text-zinc-200 hover:bg-[#22222A] transition-colors whitespace-nowrap"
            >
              Load Demo Alert
            </button>
            <button
              type="button"
              onClick={() => onNavigate('investigation')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#F472B6] via-[#8B5CF6] to-[#38BDF8] text-xs font-semibold text-white hover:opacity-95 transition-opacity whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Investigation</span>
            </button>
          </div>
        </div>

        {/* 4 Large Numerical KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* KPI 1: Active Incidents */}
          <button
            type="button"
            onClick={() => onNavigate('investigation')}
            className="resq-card-hover rounded-2xl p-5 text-left space-y-3 group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">Active incidents</span>
              <Activity className="w-4 h-4 text-[#F472B6]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-display text-3xl font-semibold tabular-nums text-white">
                {activeCount}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-zinc-400">
                {activeCount > 0 ? (
                  <span className="text-[#F472B6] font-medium">
                    {activeStage} · {triage ? analyzedSeverity : severity}
                  </span>
                ) : (
                  <span>No live alert active</span>
                )}
              </span>
            </div>
          </button>

          {/* KPI 2: Critical Incidents */}
          <button
            type="button"
            onClick={() => onNavigate('incidents')}
            className="resq-card-hover rounded-2xl p-5 text-left space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">Critical incidents</span>
              <AlertOctagon className="w-4 h-4 text-[#F97316]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-display text-3xl font-semibold tabular-nums text-white">
                {criticalCount}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-orange-300/90">
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>
                  SEV1 · {incidents.length > 0 ? Math.round((allSevCounts.SEV1 / incidents.length) * 100) : 0}% of memory
                </span>
              </span>
            </div>
          </button>

          {/* KPI 3: Resolved Incidents */}
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="resq-card-hover rounded-2xl p-5 text-left space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">Resolved incidents</span>
              <CheckCircle2 className="w-4 h-4 text-[#38BDF8]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-display text-3xl font-semibold tabular-nums text-white">
                {incidents.length}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-sky-300/90">
                <span>{runbooks.length} runbooks linked</span>
              </span>
            </div>
          </button>

          {/* KPI 4: Average Resolution Time */}
          <button
            type="button"
            onClick={() => onNavigate('metrics')}
            className="resq-card-hover rounded-2xl p-5 text-left space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">Average resolution time</span>
              <Clock className="w-4 h-4 text-[#8B5CF6]" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-display text-3xl font-semibold tabular-nums text-white">
                {avgMttr}m
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-violet-300/90">
                {mttrDelta !== null ? (
                  <>
                    {mttrDelta <= 0 ? (
                      <ArrowDownRight className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 text-orange-400" />
                    )}
                    <span className={mttrDelta <= 0 ? 'text-emerald-300' : 'text-orange-300'}>
                      {mttrDelta > 0 ? `+${mttrDelta}m` : `${mttrDelta}m`} recent split
                    </span>
                  </>
                ) : (
                  <span>MTTD {avgMttd}m avg</span>
                )}
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* MIDDLE SECTION: A. Incident Summary | B. Incident Frequency | C. AI Memory Insights */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* A. Incident Summary */}
        <div className="lg:col-span-3 resq-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">Incident Summary</h2>
              <p className="text-xs text-zinc-400 mt-0.5">Response pipeline status</p>
            </div>
            <Layers className="w-4 h-4 text-zinc-500" />
          </div>

          <div className="space-y-2.5">
            {(
              [
                {
                  stage: 'Triage' as const,
                  count: summaryCounts.Triage,
                  desc: 'Alert intake & hybrid recall',
                  accent: 'bg-[#F472B6]',
                  textAccent: 'text-[#F472B6]',
                  target: 'investigation' as const,
                },
                {
                  stage: 'Investigating' as const,
                  count: summaryCounts.Investigating,
                  desc: 'Hypothesis & evidence review',
                  accent: 'bg-[#8B5CF6]',
                  textAccent: 'text-[#A78BFA]',
                  target: 'investigation' as const,
                },
                {
                  stage: 'Fixing' as const,
                  count: summaryCounts.Fixing,
                  desc: 'Authorized mitigation steps',
                  accent: 'bg-[#F97316]',
                  textAccent: 'text-[#FB923C]',
                  target: 'investigation' as const,
                },
                {
                  stage: 'Resolved' as const,
                  count: summaryCounts.Resolved,
                  desc: 'Stored in Supabase memory',
                  accent: 'bg-[#38BDF8]',
                  textAccent: 'text-[#38BDF8]',
                  target: 'history' as const,
                },
              ]
            ).map((row) => {
              const isCurrent = hasActiveIncident && activeStage === row.stage;
              return (
                <button
                  key={row.stage}
                  type="button"
                  onClick={() => onNavigate(row.target)}
                  className={`w-full rounded-xl px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
                    isCurrent
                      ? 'bg-[#21212B] border border-white/15'
                      : 'resq-inset hover:bg-[#1B1B23]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`w-1.5 h-7 rounded-full shrink-0 ${row.accent}`} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-100">{row.stage}</p>
                      <p className="text-[11px] text-zinc-500 truncate">{row.desc}</p>
                    </div>
                  </div>
                  <span className={`font-display text-xl font-semibold tabular-nums ${row.textAccent}`}>
                    {row.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-xs text-zinc-400">
            <span>Timeline events logged</span>
            <span className="font-mono tabular-nums text-zinc-200">{timelineEntries.length}</span>
          </div>
        </div>

        {/* B. Incident Frequency & Resolution Trend */}
        <div className="lg:col-span-5 resq-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">Incident Frequency</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Resolution duration (TTR min) across recorded incidents
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-xl bg-[#121217] p-1 border border-white/[0.06]">
              {(['all', '90d', '30d', '7d'] as RangeWindow[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                    range === r ? 'bg-[#262632] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {r === 'all' ? 'All' : r}
                </button>
              ))}
            </div>
          </div>

          {chartSeries.coords.length > 0 ? (
            <div className="relative resq-inset rounded-xl p-3.5">
              {hoveredIdx !== null && chartSeries.coords[hoveredIdx] && (
                <div className="mb-2 flex items-center justify-between text-xs bg-[#1C1C25] border border-white/10 rounded-lg px-3 py-1.5">
                  <span className="text-zinc-200 truncate max-w-[65%]">
                    {chartSeries.coords[hoveredIdx].title}
                  </span>
                  <span className="font-mono tabular-nums text-[#F472B6] shrink-0">
                    {chartSeries.coords[hoveredIdx].severity} · {chartSeries.coords[hoveredIdx].ttr}m TTR
                  </span>
                </div>
              )}

              <svg
                viewBox="0 0 520 175"
                className="w-full h-44 overflow-visible"
                role="img"
                aria-label="Incident resolution time trend chart"
              >
                <defs>
                  <linearGradient id="resqLineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#F472B6" />
                    <stop offset="50%" stopColor="#8B5CF6" />
                    <stop offset="100%" stopColor="#38BDF8" />
                  </linearGradient>
                  <linearGradient id="resqAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#18181D" stopOpacity="0" />
                  </linearGradient>
                </defs>

                {[0.25, 0.5, 0.75, 1].map((step) => {
                  const yPos = 18 + (175 - 40) * step;
                  return (
                    <line
                      key={step}
                      x1="18"
                      y1={yPos}
                      x2="502"
                      y2={yPos}
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray="3 4"
                      strokeWidth="1"
                    />
                  );
                })}

                {chartSeries.areaPath && (
                  <path d={chartSeries.areaPath} fill="url(#resqAreaGrad)" />
                )}

                {chartSeries.linePath && (
                  <path
                    d={chartSeries.linePath}
                    fill="none"
                    stroke="url(#resqLineGrad)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {chartSeries.coords.map((pt, idx) => (
                  <g
                    key={idx}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={hoveredIdx === idx ? 5.5 : 3.8}
                      fill={
                        pt.severity === 'SEV1'
                          ? '#F472B6'
                          : pt.severity === 'SEV2'
                          ? '#F97316'
                          : '#38BDF8'
                      }
                      stroke="#121217"
                      strokeWidth="2"
                    >
                      <title>{`${pt.date} — ${pt.title} (${pt.ttr}m)`}</title>
                    </circle>
                  </g>
                ))}
              </svg>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 mt-1 px-1">
                <span>{chartSeries.coords[0]?.date}</span>
                <span>{filteredIncidents.length} incidents in range</span>
                <span>{chartSeries.coords[chartSeries.coords.length - 1]?.date}</span>
              </div>
            </div>
          ) : (
            <div className="resq-inset rounded-xl p-8 text-center text-xs text-zinc-500">
              No incidents found in the selected {range} time window.
            </div>
          )}

          {/* Severity Distribution Strip */}
          <div className="grid grid-cols-4 gap-2 pt-1">
            {(
              [
                ['SEV1', sevCounts.SEV1, 'bg-[#F472B6]', 'text-[#F472B6]'],
                ['SEV2', sevCounts.SEV2, 'bg-[#F97316]', 'text-[#FB923C]'],
                ['SEV3', sevCounts.SEV3, 'bg-[#38BDF8]', 'text-[#38BDF8]'],
                ['SEV4', sevCounts.SEV4, 'bg-[#8B5CF6]', 'text-[#A78BFA]'],
              ] as Array<[Severity, number, string, string]>
            ).map(([label, count, bar, txt]) => {
              const pct =
                filteredIncidents.length > 0 ? Math.round((count / filteredIncidents.length) * 100) : 0;
              return (
                <div key={label} className="resq-inset rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className={txt}>{label}</span>
                    <span className="text-zinc-200 font-semibold">{count}</span>
                  </div>
                  <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
                    <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* C. AI Memory Insights */}
        <div className="lg:col-span-4 resq-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">AI Memory Insights</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {status?.supabaseConfigured ? 'Supabase PostgreSQL' : 'Demo memory'} · Hindsight:{' '}
                <span
                  className={
                    status?.hindsight.state === 'Connection Error'
                      ? 'text-red-300'
                      : status?.hindsight.configured
                      ? 'text-emerald-300'
                      : 'text-zinc-400'
                  }
                >
                  {status?.hindsight.state || 'Not Connected'}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              title="Configure memory connectors"
              className="p-1.5 rounded-lg hover:bg-white/[0.06] transition-colors"
            >
              <Database className="w-4 h-4 text-[#8B5CF6]" />
            </button>
          </div>

          {/* Learned Incidents */}
          <div className="resq-inset rounded-xl p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400">Previously learned incidents</span>
              <span className="font-mono tabular-nums font-semibold text-[#38BDF8]">
                {incidents.length} indexed
              </span>
            </div>
            {incidents[0] ? (
              <button
                type="button"
                onClick={() => onInspectIncident(incidents[0])}
                className="text-left text-xs font-medium text-zinc-100 hover:text-[#F472B6] transition-colors line-clamp-1"
              >
                Latest: {incidents[0].title}
              </button>
            ) : (
              <p className="text-xs text-zinc-500">No historical records stored yet.</p>
            )}
          </div>

          {/* Frequently Recurring Problems */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400">Frequently recurring problems</p>
            <div className="space-y-2">
              {(analytics?.recurringRootCauses || []).slice(0, 3).map((cause) => (
                <div
                  key={cause.label}
                  className="resq-inset rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="font-mono text-zinc-200 truncate">{cause.label}</span>
                  <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                    {cause.count}x · avg {cause.avgTtr}m
                  </span>
                </div>
              ))}
              {(analytics?.recurringRootCauses || []).length === 0 && (
                <p className="text-xs text-zinc-500">No recurring patterns identified yet.</p>
              )}
            </div>
          </div>

          {/* Successful Historical Resolutions */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-400">Successful historical resolutions</span>
              {positiveOutcomeStats && (
                <span className="font-mono tabular-nums text-emerald-300">
                  {positiveOutcomeStats.worked}/{positiveOutcomeStats.total} outcomes worked
                </span>
              )}
            </div>
            <div className="space-y-2">
              {runbooks.slice(0, 2).map((rb) => (
                <div
                  key={rb.id}
                  className="resq-inset rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="text-zinc-200 truncate">{rb.name}</span>
                  <span className="font-mono tabular-nums text-emerald-300 shrink-0">
                    {Number(rb.success_rate).toFixed(0)}% · {rb.times_used}x
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* BOTTOM SECTION: A. Active Incidents | B. Incident Statistics | C. AI Assistant */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* A. Active Incidents */}
        <div className="lg:col-span-4 resq-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">Active Incidents</h2>
              <p className="text-xs text-zinc-400 mt-0.5">Live session & recent memory</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('incidents')}
              className="text-xs text-zinc-400 hover:text-white transition-colors"
            >
              Manage all
            </button>
          </div>

          <div className="space-y-3 flex-1">
            {hasActiveIncident ? (
              <button
                type="button"
                onClick={() => onNavigate('investigation')}
                className="w-full text-left rounded-xl border border-[#F472B6]/35 bg-gradient-to-br from-[#231722] to-[#18181D] p-4 space-y-2.5 hover:border-[#F472B6]/60 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                  <span className="text-zinc-300">
                    {triage ? triage.suggestion_id.slice(0, 12) : 'ACTIVE-ALERT'}
                  </span>
                  <span className="font-semibold text-[#F472B6]">
                    {triage ? analyzedSeverity : severity} · {activeStage}
                  </span>
                </div>
                <p className="text-sm font-medium text-white line-clamp-2 leading-snug">
                  {triage?.likely_root_cause.summary ||
                    incidentText.split('\n')[0]?.slice(0, 100) ||
                    'Active alert under investigation'}
                </p>
                <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-1 border-t border-white/[0.06]">
                  <span className="font-mono truncate max-w-[65%]">
                    {activeServices.join(' · ')}
                  </span>
                  <span className="font-mono tabular-nums text-zinc-300 shrink-0">
                    {activeDetectedAt ? formatElapsed(nowTick - activeDetectedAt) : '0m 00s'} elapsed
                  </span>
                </div>
              </button>
            ) : (
              <div className="resq-inset rounded-xl p-4 space-y-2.5">
                <p className="text-xs font-medium text-zinc-200">No active incident in triage</p>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Load the demo production alert or paste your own logs in AI Investigation to begin real-time triage.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onLoadDemoAlert}
                    className="px-3 py-1.5 rounded-lg bg-[#F97316] text-[#111114] text-xs font-semibold hover:bg-[#FB923C] transition-colors"
                  >
                    Load Demo Alert
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('investigation')}
                    className="px-3 py-1.5 rounded-lg border border-white/10 text-xs text-zinc-200 hover:bg-white/[0.05] transition-colors"
                  >
                    Open Workspace
                  </button>
                </div>
              </div>
            )}

            {/* Latest 2 Stored Records (explicitly marked Resolved) */}
            <div className="space-y-2 pt-1">
              <p className="text-[11px] font-medium text-zinc-500">Recent resolved in memory</p>
              {incidents.slice(0, 2).map((inc) => (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => onInspectIncident(inc)}
                  className="w-full text-left resq-inset rounded-xl p-3 space-y-1.5 hover:bg-[#1B1B23] transition-colors"
                >
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="text-zinc-500">{inc.id.slice(0, 8)}</span>
                    <span className="text-zinc-300">
                      {inc.severity} · Resolved in {inc.time_to_resolve}m
                    </span>
                  </div>
                  <p className="text-xs font-medium text-zinc-100 truncate">{inc.title}</p>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">
                    {(inc.services_affected || []).join(' · ') || 'Unspecified service'}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* B. Incident Statistics (Circular / Donut Charts) */}
        <div className="lg:col-span-4 resq-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">Incident Statistics</h2>
              <p className="text-xs text-zinc-400 mt-0.5">Distribution by severity and outcome</p>
            </div>
            <Cpu className="w-4 h-4 text-[#38BDF8]" />
          </div>

          <div className="grid grid-cols-2 gap-4 items-center">
            {/* Donut 1: Severity Distribution */}
            <div className="resq-inset rounded-xl p-3.5 flex flex-col items-center space-y-3">
              <div className="relative w-24 h-24">
                <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r="38"
                    fill="none"
                    stroke="rgba(255,255,255,0.06)"
                    strokeWidth="10"
                  />
                  {severityDonut.map((seg) =>
                    seg.value > 0 ? (
                      <circle
                        key={seg.label}
                        cx="50"
                        cy="50"
                        r="38"
                        fill="none"
                        stroke={seg.color}
                        strokeWidth="10"
                        strokeDasharray={seg.dashArray}
                        strokeDashoffset={seg.dashOffset}
                        strokeLinecap="butt"
                      />
                    ) : null
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-display text-lg font-semibold tabular-nums text-white">
                    {incidents.length}
                  </span>
                  <span className="text-[10px] text-zinc-500">Severity</span>
                </div>
              </div>
              <div className="w-full space-y-1 text-[11px]">
                {severityDonut.map((seg) => (
                  <div key={seg.label} className="flex items-center justify-between font-mono tabular-nums">
                    <span className="flex items-center gap-1.5 text-zinc-300">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: seg.color }}
                      />
                      {seg.label}
                    </span>
                    <span className="text-zinc-400">{seg.value}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Donut 2: Runbook Effectiveness */}
            <div className="resq-inset rounded-xl p-3.5 flex flex-col items-center space-y-3">
              <div className="relative w-24 h-24">
                <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r="38"
                    fill="none"
                    stroke="rgba(255,255,255,0.06)"
                    strokeWidth="10"
                  />
                  {effectivenessDonut.map((seg) =>
                    seg.value > 0 ? (
                      <circle
                        key={seg.label}
                        cx="50"
                        cy="50"
                        r="38"
                        fill="none"
                        stroke={seg.color}
                        strokeWidth="10"
                        strokeDasharray={seg.dashArray}
                        strokeDashoffset={seg.dashOffset}
                        strokeLinecap="butt"
                      />
                    ) : null
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-display text-lg font-semibold tabular-nums text-white">
                    {incidents.length > 0
                      ? `${Math.round((effCounts.yes / incidents.length) * 100)}%`
                      : '0%'}
                  </span>
                  <span className="text-[10px] text-zinc-500">Effective</span>
                </div>
              </div>
              <div className="w-full space-y-1 text-[11px]">
                {effectivenessDonut.map((seg) => (
                  <div key={seg.label} className="flex items-center justify-between font-mono tabular-nums">
                    <span className="flex items-center gap-1.5 text-zinc-300">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: seg.color }}
                      />
                      {seg.label}
                    </span>
                    <span className="text-zinc-400">{seg.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('metrics')}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#121217] py-2 text-xs font-medium text-zinc-300 hover:text-white hover:bg-[#1E1E26] transition-colors"
          >
            <span>Open full analytics</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* C. AI Assistant Card */}
        <div className="lg:col-span-4 resq-card rounded-2xl overflow-hidden flex flex-col justify-between">
          <div className="h-[2px] w-full bg-gradient-to-r from-[#F472B6] via-[#8B5CF6] to-[#38BDF8]" />
          <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#F472B6]/20 via-[#8B5CF6]/20 to-[#38BDF8]/20 border border-white/10 flex items-center justify-center">
                    <Bot className="w-4 h-4 text-[#A78BFA]" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-white">AI Assistant</h2>
                    <p className="text-[11px] text-zinc-400">Groq streaming · incident grounded</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('investigation')}
                  className="text-xs text-[#38BDF8] hover:text-sky-300 transition-colors"
                >
                  Full chat
                </button>
              </div>

              <p className="font-display text-lg font-medium text-zinc-100 leading-snug">
                How can I help investigate today?
              </p>

              {/* Quick Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('investigation')}
                  className="resq-inset rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-[#1E1E26] hover:border-white/15 transition-colors flex items-center gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
                  <span className="truncate">Investigate Incident</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onQuickPromptToChat(
                      'Find the closest historical incidents matching the current symptoms and explain how they were mitigated.'
                    )
                  }
                  className="resq-inset rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-[#1E1E26] hover:border-white/15 transition-colors flex items-center gap-2"
                >
                  <Search className="w-3.5 h-3.5 text-[#8B5CF6] shrink-0" />
                  <span className="truncate">Find Similar Incidents</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleAssistantAsk(
                      incidentText.trim()
                        ? 'Explain the key error signatures in the active alert log and identify the most likely bottleneck.'
                        : 'Explain what log signatures indicate database connection pool exhaustion vs deadlocks.'
                    )
                  }
                  className="resq-inset rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-[#1E1E26] hover:border-white/15 transition-colors flex items-center gap-2"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                  <span className="truncate">Explain Logs</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('postmortems')}
                  className="resq-inset rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-[#1E1E26] hover:border-white/15 transition-colors flex items-center gap-2"
                >
                  <FileText className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                  <span className="truncate">Generate Post-mortem</span>
                </button>
              </div>
            </div>

            {(assistantReply || assistantStreaming) && (
              <div className="resq-inset rounded-xl p-3 text-xs text-zinc-200 max-h-36 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                {assistantReply || (
                  <span className="inline-flex items-center gap-2 text-zinc-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#A78BFA]" />
                    Streaming response...
                  </span>
                )}
              </div>
            )}

            {/* Chat Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAssistantAsk();
              }}
              className="flex gap-2 pt-1"
            >
              <input
                type="text"
                value={assistantInput}
                onChange={(e) => setAssistantInput(e.target.value)}
                placeholder="Ask AI to inspect logs or suggest next step..."
                className="flex-1 rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
              <button
                type="submit"
                disabled={assistantStreaming || !assistantInput.trim()}
                aria-label="Send assistant message"
                className="px-3.5 py-2.5 rounded-xl bg-[#F97316] text-[#111114] text-xs font-semibold hover:bg-[#FB923C] disabled:opacity-45 transition-colors shrink-0"
              >
                {assistantStreaming ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
              </button>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
