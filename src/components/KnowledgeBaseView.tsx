import { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Search, Trash2, BookOpen, Check, X } from 'lucide-react';
import type { AnalyticsData, Incident, Runbook, Severity } from '../shared/types';

interface KnowledgeBaseViewProps {
  incidents: Incident[];
  runbooks: Runbook[];
  analytics: AnalyticsData | null;
  loading: boolean;
  onInspectIncident: (incident: Incident) => void;
  onNewIncident: () => void;
  onDeleteIncident: (id: string) => Promise<void>;
  onCreateRunbook: (input: { name: string; steps: string[] }) => Promise<void>;
  onUpdateRunbook: (id: string, patch: Partial<Runbook>) => Promise<void>;
}

export function KnowledgeBaseView({
  incidents,
  runbooks,
  analytics,
  loading,
  onInspectIncident,
  onNewIncident,
  onDeleteIncident,
  onCreateRunbook,
  onUpdateRunbook,
}: KnowledgeBaseViewProps) {
  const [subTab, setSubTab] = useState<'incidents' | 'runbooks'>('incidents');
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | Severity>('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [tagFilter, setTagFilter] = useState('ALL');
  const [dateWindow, setDateWindow] = useState<'all' | '7d' | '30d' | '90d'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Runbook modal / inline creator
  const [editingRunbookId, setEditingRunbookId] = useState<string | null>(null);
  const [newRunbookOpen, setNewRunbookOpen] = useState(false);
  const [rbName, setRbName] = useState('');
  const [rbStepsText, setRbStepsText] = useState('');

  const allServices = useMemo(() => {
    const set = new Set<string>();
    incidents.forEach((i) => i.services_affected?.forEach((s) => set.add(s)));
    return Array.from(set).sort();
  }, [incidents]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    incidents.forEach((i) => i.tags?.forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [incidents]);

  const filteredIncidents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const windowDays = dateWindow === '7d' ? 7 : dateWindow === '30d' ? 30 : dateWindow === '90d' ? 90 : null;

    return incidents.filter((inc) => {
      if (severityFilter !== 'ALL' && inc.severity !== severityFilter) return false;
      if (serviceFilter !== 'ALL' && !inc.services_affected?.includes(serviceFilter)) return false;
      if (tagFilter !== 'ALL' && !inc.tags?.includes(tagFilter)) return false;
      if (windowDays !== null) {
        const diffDays = (now - new Date(inc.date).getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays > windowDays) return false;
      }
      if (q) {
        const hay = [
          inc.title,
          inc.symptoms,
          inc.root_cause,
          ...inc.services_affected,
          ...inc.tags,
          ...inc.error_signatures,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [incidents, search, severityFilter, serviceFilter, tagFilter, dateWindow]);

  // SVG MTTR chart scaling
  const mttrPoints = useMemo(() => {
    const trend = analytics?.mttrTrend || [];
    if (trend.length === 0) return { points: '', coords: [] as Array<{ x: number; y: number; label: string; ttr: number }> };
    const maxTtr = Math.max(...trend.map((t) => t.time_to_resolve), 10);
    const width = 320;
    const height = 110;
    const padX = 14;
    const padY = 14;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const coords = trend.map((item, idx) => {
      const x = trend.length === 1 ? width / 2 : padX + (idx / (trend.length - 1)) * usableW;
      const y = padY + usableH - (item.time_to_resolve / maxTtr) * usableH;
      return { x, y, label: item.title, ttr: item.time_to_resolve };
    });

    const points = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    return { points, coords };
  }, [analytics]);

  const handleSaveNewRunbook = async (e: React.FormEvent) => {
    e.preventDefault();
    const steps = rbStepsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!rbName.trim() || steps.length === 0) return;

    if (editingRunbookId) {
      await onUpdateRunbook(editingRunbookId, { name: rbName.trim(), steps });
      setEditingRunbookId(null);
    } else {
      await onCreateRunbook({ name: rbName.trim(), steps });
      setNewRunbookOpen(false);
    }
    setRbName('');
    setRbStepsText('');
  };

  const startEditRunbook = (rb: Runbook) => {
    setEditingRunbookId(rb.id);
    setNewRunbookOpen(true);
    setRbName(rb.name);
    setRbStepsText((rb.steps || []).join('\n'));
  };

  return (
    <div className="space-y-6">
      {/* Analytics Overview */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Chart 1: Recurring Root Causes */}
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Recurring Root Causes</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {analytics?.totalIncidents ?? incidents.length} total
            </span>
          </div>
          <div className="space-y-2.5">
            {(analytics?.recurringRootCauses || []).slice(0, 5).map((item) => {
              const maxCount = Math.max(
                ...(analytics?.recurringRootCauses || []).map((r) => r.count),
                1
              );
              const pct = Math.round((item.count / maxCount) * 100);
              return (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-200 truncate max-w-[170px]">{item.label}</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {item.count}x · avg {item.avgTtr}m
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-500/80"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {(analytics?.recurringRootCauses || []).length === 0 && (
              <p className="text-xs text-slate-500">No incident categories recorded yet.</p>
            )}
          </div>
        </div>

        {/* Chart 2: MTTR Trend */}
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">MTTR Trend (Minutes)</h3>
            <span className="text-xs font-mono tabular-nums text-amber-300">
              Avg {analytics?.avgMttrMinutes ?? 0}m · MTTD {analytics?.avgMttdMinutes ?? 0}m
            </span>
          </div>
          {mttrPoints.coords.length > 0 ? (
            <div className="pt-1">
              <svg
                viewBox="0 0 320 110"
                className="w-full h-28 overflow-visible"
                role="img"
                aria-label="Mean time to resolve trend chart"
              >
                <line x1="14" y1="96" x2="306" y2="96" stroke="#1e293b" strokeWidth="1" />
                <line x1="14" y1="55" x2="306" y2="55" stroke="#1e293b" strokeDasharray="3 3" strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={mttrPoints.points}
                />
                {mttrPoints.coords.map((pt, i) => (
                  <g key={i}>
                    <circle cx={pt.x} cy={pt.y} r="3.5" fill="#fbbf24" stroke="#0b1120" strokeWidth="1.5">
                      <title>{`${pt.label}: ${pt.ttr}m`}</title>
                    </circle>
                  </g>
                ))}
              </svg>
              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 mt-1">
                <span>Oldest ({mttrPoints.coords[0]?.ttr}m)</span>
                <span>Latest ({mttrPoints.coords[mttrPoints.coords.length - 1]?.ttr}m)</span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-8 text-center">No MTTR history yet.</p>
          )}
        </div>

        {/* Chart 3: Most Effective Runbooks */}
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Most Effective Runbooks</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {runbooks.length} runbooks
            </span>
          </div>
          <div className="space-y-2.5">
            {(analytics?.runbookEffectiveness || runbooks).slice(0, 4).map((rb) => (
              <div key={rb.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-200 truncate">{rb.name}</span>
                  <span className="font-mono tabular-nums text-emerald-300 shrink-0">
                    {Number(rb.success_rate).toFixed(0)}% · {rb.times_used}x
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500/80"
                    style={{ width: `${Math.min(100, Math.max(0, Number(rb.success_rate)))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Main Knowledge Base Panel */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        {/* Toolbar */}
        <div className="border-b border-slate-800 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 rounded-lg bg-[#0B1120] p-1 border border-slate-800">
            <button
              type="button"
              onClick={() => setSubTab('incidents')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'incidents'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Incidents ({incidents.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('runbooks')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'runbooks'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Runbooks ({runbooks.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/export?format=json"
              download="incidents-export.json"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </a>
            <a
              href="/api/export?format=csv"
              download="incidents-export.csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </a>
            {subTab === 'incidents' ? (
              <button
                type="button"
                onClick={onNewIncident}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Incident</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setEditingRunbookId(null);
                  setRbName('');
                  setRbStepsText('');
                  setNewRunbookOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Runbook</span>
              </button>
            )}
          </div>
        </div>

        {subTab === 'incidents' && (
          <>
            {/* Filters */}
            <div className="border-b border-slate-800 px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-slate-900/30">
              <div className="relative lg:col-span-2">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title, symptoms, signatures, root cause..."
                  className="w-full rounded-lg border border-slate-700 bg-[#0B1120] pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>

              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | Severity)}
                aria-label="Filter by severity"
                className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
              >
                <option value="ALL">All Severities</option>
                <option value="SEV1">SEV1</option>
                <option value="SEV2">SEV2</option>
                <option value="SEV3">SEV3</option>
                <option value="SEV4">SEV4</option>
              </select>

              <select
                value={serviceFilter}
                onChange={(e) => setServiceFilter(e.target.value)}
                aria-label="Filter by service"
                className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
              >
                <option value="ALL">All Services</option>
                {allServices.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  aria-label="Filter by tag"
                  className="rounded-lg border border-slate-700 bg-[#0B1120] px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
                >
                  <option value="ALL">All Tags</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <select
                  value={dateWindow}
                  onChange={(e) => setDateWindow(e.target.value as typeof dateWindow)}
                  aria-label="Filter by date"
                  className="rounded-lg border border-slate-700 bg-[#0B1120] px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none"
                >
                  <option value="all">All Dates</option>
                  <option value="7d">Last 7d</option>
                  <option value="30d">Last 30d</option>
                  <option value="90d">Last 90d</option>
                </select>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-xs text-slate-400">
                    <th className="py-3 px-4 font-medium">Severity</th>
                    <th className="py-3 px-4 font-medium">Incident</th>
                    <th className="py-3 px-4 font-medium">Services & Tags</th>
                    <th className="py-3 px-4 font-medium text-right">TTD / TTR</th>
                    <th className="py-3 px-4 font-medium text-right">Date</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {loading && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        Loading incidents...
                      </td>
                    </tr>
                  )}
                  {!loading && filteredIncidents.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No incidents match the current filters.
                      </td>
                    </tr>
                  )}
                  {!loading &&
                    filteredIncidents.map((inc) => {
                      const sevColor =
                        inc.severity === 'SEV1'
                          ? 'text-red-300'
                          : inc.severity === 'SEV2'
                          ? 'text-amber-300'
                          : inc.severity === 'SEV3'
                          ? 'text-sky-300'
                          : 'text-slate-300';

                      return (
                        <tr key={inc.id} className="hover:bg-slate-900/50 transition-colors">
                          <td className={`py-3 px-4 font-mono font-semibold whitespace-nowrap ${sevColor}`}>
                            {inc.severity}
                          </td>
                          <td className="py-3 px-4 max-w-md">
                            <button
                              type="button"
                              onClick={() => onInspectIncident(inc)}
                              className="text-left font-medium text-slate-100 hover:text-amber-300 transition-colors"
                            >
                              {inc.title}
                            </button>
                            <p className="text-slate-400 truncate mt-0.5">{inc.root_cause || inc.symptoms}</p>
                          </td>
                          <td className="py-3 px-4 text-slate-400 font-mono max-w-xs">
                            <p className="truncate text-slate-300">
                              {(inc.services_affected || []).join(' · ') || '—'}
                            </p>
                            <p className="truncate text-slate-500 mt-0.5">
                              {(inc.tags || []).join(' · ')}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                            {inc.time_to_detect}m / {inc.time_to_resolve}m
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                            {new Date(inc.date).toLocaleDateString()}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onInspectIncident(inc)}
                                aria-label={`Edit ${inc.title}`}
                                className="p-1.5 rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {confirmDeleteId === inc.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await onDeleteIncident(inc.id);
                                      setConfirmDeleteId(null);
                                    }}
                                    aria-label="Confirm delete"
                                    className="p-1.5 rounded-md bg-red-600/20 text-red-300 hover:bg-red-600/30 transition-colors"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    aria-label="Cancel delete"
                                    className="p-1.5 rounded-md text-slate-400 hover:bg-slate-800 transition-colors"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(inc.id)}
                                  aria-label={`Delete ${inc.title}`}
                                  className="p-1.5 rounded-md text-slate-400 hover:bg-slate-800 hover:text-red-300 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {subTab === 'runbooks' && (
          <div className="p-5 space-y-5">
            {newRunbookOpen && (
              <form
                onSubmit={handleSaveNewRunbook}
                className="rounded-lg border border-slate-700 bg-[#0B1120] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-100">
                    {editingRunbookId ? 'Edit Runbook' : 'New Runbook'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setNewRunbookOpen(false);
                      setEditingRunbookId(null);
                    }}
                    className="text-xs text-slate-400 hover:text-slate-100"
                  >
                    Cancel
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={rbName}
                  onChange={(e) => setRbName(e.target.value)}
                  placeholder="Runbook name"
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                />
                <textarea
                  rows={4}
                  required
                  value={rbStepsText}
                  onChange={(e) => setRbStepsText(e.target.value)}
                  placeholder="Steps (one per line)"
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 transition-colors"
                  >
                    Save Runbook
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {runbooks.map((rb) => (
                <div
                  key={rb.id}
                  className="rounded-lg border border-slate-800 bg-[#0B1120] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                        <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                        <span className="text-emerald-300 font-semibold">
                          {Number(rb.success_rate).toFixed(1)}% success
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{rb.times_used} uses</span>
                        {rb.last_used && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Last {new Date(rb.last_used).toLocaleDateString()}</span>
                          </>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-slate-100">{rb.name}</h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => startEditRunbook(rb)}
                      className="p-1.5 rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors"
                      aria-label={`Edit ${rb.name}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <ol className="space-y-1.5 text-xs text-slate-300 list-decimal list-inside">
                    {(rb.steps || []).map((step, i) => (
                      <li key={i} className="leading-relaxed">
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
