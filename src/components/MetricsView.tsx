import { useMemo } from 'react';
import { BarChart3, Clock, Cpu, ShieldCheck, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { AnalyticsData, Incident, Outcome, Runbook, Severity } from '../shared/types';

interface MetricsViewProps {
  incidents: Incident[];
  runbooks: Runbook[];
  outcomes: Outcome[];
  analytics: AnalyticsData | null;
}

export function MetricsView({ incidents, runbooks, outcomes, analytics }: MetricsViewProps) {
  const mttrCoords = useMemo(() => {
    const trend = analytics?.mttrTrend || [];
    if (trend.length === 0) return { points: '', coords: [] as Array<{ x: number; y: number; label: string; ttr: number; sev: Severity }> };
    const maxTtr = Math.max(...trend.map((t) => t.time_to_resolve), 10);
    const width = 560;
    const height = 160;
    const padX = 20;
    const padY = 18;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const coords = trend.map((item, idx) => {
      const x = trend.length === 1 ? width / 2 : padX + (idx / (trend.length - 1)) * usableW;
      const y = padY + usableH - (item.time_to_resolve / maxTtr) * usableH;
      return { x, y, label: item.title, ttr: item.time_to_resolve, sev: item.severity };
    });

    const points = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    return { points, coords };
  }, [analytics]);

  const topServices = useMemo(() => {
    const map = new Map<string, { count: number; totalTtr: number }>();
    incidents.forEach((inc) => {
      (inc.services_affected || []).forEach((svc) => {
        const prev = map.get(svc) || { count: 0, totalTtr: 0 };
        prev.count += 1;
        prev.totalTtr += inc.time_to_resolve || 0;
        map.set(svc, prev);
      });
    });
    return Array.from(map.entries())
      .map(([service, stats]) => ({
        service,
        count: stats.count,
        avgTtr: Math.round(stats.totalTtr / stats.count),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [incidents]);

  const outcomeSummary = useMemo(() => {
    const worked = outcomes.filter((o) => o.worked).length;
    const failed = outcomes.length - worked;
    return { total: outcomes.length, worked, failed };
  }, [outcomes]);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold text-white">Metrics & Reliability Analytics</h1>
        <p className="text-sm text-zinc-400">
          Real metrics computed from stored Supabase incident records, runbooks, and verified AI triage outcomes.
        </p>
      </div>

      {/* Top 4 KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="resq-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Mean Time to Resolve</span>
            <Clock className="w-4 h-4 text-[#8B5CF6]" />
          </div>
          <p className="font-display text-3xl font-semibold tabular-nums text-white">
            {analytics?.avgMttrMinutes ?? 0}m
          </p>
          <p className="text-xs text-zinc-500 font-mono tabular-nums">
            MTTD {analytics?.avgMttdMinutes ?? 0}m average detection
          </p>
        </div>

        <div className="resq-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Total Stored Incidents</span>
            <BarChart3 className="w-4 h-4 text-[#38BDF8]" />
          </div>
          <p className="font-display text-3xl font-semibold tabular-nums text-white">
            {analytics?.totalIncidents ?? incidents.length}
          </p>
          <p className="text-xs text-zinc-500 font-mono tabular-nums">
            {analytics?.sev1Count ?? 0} SEV1 critical outages
          </p>
        </div>

        <div className="resq-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Runbook Library</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="font-display text-3xl font-semibold tabular-nums text-white">
            {runbooks.length}
          </p>
          <p className="text-xs text-zinc-500 font-mono tabular-nums">
            {runbooks.reduce((acc, r) => acc + (r.times_used || 0), 0)} total recorded executions
          </p>
        </div>

        <div className="resq-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Triage Outcomes Logged</span>
            <Cpu className="w-4 h-4 text-[#F472B6]" />
          </div>
          <p className="font-display text-3xl font-semibold tabular-nums text-white">
            {outcomeSummary.total}
          </p>
          <p className="text-xs text-zinc-500 font-mono tabular-nums">
            {outcomeSummary.worked} worked · {outcomeSummary.failed} did not work
          </p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* MTTR Trend */}
        <section className="lg:col-span-7 resq-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Time to Resolve Trend (Minutes)
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">Chronological resolution duration per incident</p>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#38BDF8]">
              {mttrCoords.coords.length} points
            </span>
          </div>

          {mttrCoords.coords.length > 0 ? (
            <div className="resq-inset rounded-xl p-4">
              <svg viewBox="0 0 560 160" className="w-full h-44 overflow-visible">
                <defs>
                  <linearGradient id="metricsLine" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#F472B6" />
                    <stop offset="50%" stopColor="#8B5CF6" />
                    <stop offset="100%" stopColor="#38BDF8" />
                  </linearGradient>
                </defs>
                <line x1="20" y1="142" x2="540" y2="142" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
                <line
                  x1="20"
                  y1="80"
                  x2="540"
                  y2="80"
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <polyline
                  fill="none"
                  stroke="url(#metricsLine)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={mttrCoords.points}
                />
                {mttrCoords.coords.map((pt, i) => (
                  <circle
                    key={i}
                    cx={pt.x}
                    cy={pt.y}
                    r="4"
                    fill={pt.sev === 'SEV1' ? '#F472B6' : '#38BDF8'}
                    stroke="#121217"
                    strokeWidth="2"
                  >
                    <title>{`${pt.label}: ${pt.ttr}m`}</title>
                  </circle>
                ))}
              </svg>
            </div>
          ) : (
            <p className="text-xs text-zinc-500 py-8 text-center">No MTTR trend records available.</p>
          )}
        </section>

        {/* Top Recurring Root Causes */}
        <section className="lg:col-span-5 resq-card rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-white">Recurring Root Causes</h2>
            <p className="text-xs text-zinc-400 mt-0.5">Grouped by primary tag across incident memory</p>
          </div>
          <div className="space-y-3">
            {(analytics?.recurringRootCauses || []).slice(0, 6).map((item) => {
              const maxCount = Math.max(
                ...(analytics?.recurringRootCauses || []).map((r) => r.count),
                1
              );
              const pct = Math.round((item.count / maxCount) * 100);
              return (
                <div key={item.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-zinc-200 truncate max-w-[65%]">{item.label}</span>
                    <span className="font-mono tabular-nums text-zinc-400">
                      {item.count}x · avg {item.avgTtr}m
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#F472B6] to-[#8B5CF6]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom Grid: Service Impact, Runbook Effectiveness, Outcome Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="resq-card rounded-2xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Most Impacted Services</h2>
          <div className="space-y-2.5">
            {topServices.map((s) => (
              <div
                key={s.service}
                className="resq-inset rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs"
              >
                <span className="font-mono text-zinc-200 truncate">{s.service}</span>
                <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                  {s.count} incidents · avg {s.avgTtr}m
                </span>
              </div>
            ))}
            {topServices.length === 0 && (
              <p className="text-xs text-zinc-500">No service data recorded.</p>
            )}
          </div>
        </section>

        <section className="resq-card rounded-2xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Runbook Effectiveness</h2>
          <div className="space-y-3">
            {(analytics?.runbookEffectiveness || runbooks).map((rb) => (
              <div key={rb.id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-200 truncate">{rb.name}</span>
                  <span className="font-mono tabular-nums text-emerald-300 shrink-0">
                    {Number(rb.success_rate).toFixed(0)}% · {rb.times_used}x
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#38BDF8]"
                    style={{ width: `${Math.min(100, Math.max(0, Number(rb.success_rate)))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="resq-card rounded-2xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Recent AI Outcome Logs</h2>
          {outcomes.length === 0 ? (
            <p className="text-xs text-zinc-500">
              No triage feedback recorded yet. Rate an investigation in AI Investigation to populate this feed.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {outcomes.slice(0, 8).map((o) => (
                <div key={o.id} className="resq-inset rounded-xl p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        o.worked ? 'text-emerald-300' : 'text-red-300'
                      }`}
                    >
                      {o.worked ? <ThumbsUp className="w-3 h-3" /> : <ThumbsDown className="w-3 h-3" />}
                      {o.worked ? 'Mitigated' : 'Ineffective'}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                      {new Date(o.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-zinc-300 leading-snug">{o.notes || 'No notes provided.'}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
