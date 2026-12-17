import { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Incident, Severity } from '../shared/types';
import { apiUrl } from '../lib/api';

interface IncidentsViewProps {
  incidents: Incident[];
  loading: boolean;
  onInspectIncident: (incident: Incident) => void;
  onNewIncident: () => void;
  onDeleteIncident: (id: string) => Promise<void>;
  onInvestigateIncident: (incident: Incident) => void;
  onOpenPostmortems: () => void;
}

export function IncidentsView({
  incidents,
  loading,
  onInspectIncident,
  onNewIncident,
  onDeleteIncident,
  onInvestigateIncident,
  onOpenPostmortems,
}: IncidentsViewProps) {
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | Severity>('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [tagFilter, setTagFilter] = useState('ALL');
  const [dateWindow, setDateWindow] = useState<'all' | '7d' | '30d' | '90d'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
    const windowDays =
      dateWindow === '7d' ? 7 : dateWindow === '30d' ? 30 : dateWindow === '90d' ? 90 : null;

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
          inc.id,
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

  const sevTone = (sev: Severity) => {
    switch (sev) {
      case 'SEV1':
        return 'text-[#F472B6]';
      case 'SEV2':
        return 'text-[#FB923C]';
      case 'SEV3':
        return 'text-[#38BDF8]';
      case 'SEV4':
        return 'text-[#A78BFA]';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-white">Incidents</h1>
          <p className="text-sm text-zinc-400">
            Searchable incident directory backed by Supabase PostgreSQL ({incidents.length} records).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPostmortems}
            className="px-3.5 py-2 rounded-xl border border-white/10 bg-[#18181D] text-xs font-medium text-zinc-200 hover:bg-[#22222A] transition-colors whitespace-nowrap"
          >
            Ingest Post-mortem
          </button>
          <a
            href={apiUrl('/api/export?format=json')}
            download="incidents-export.json"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#18181D] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#22222A] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </a>
          <a
            href={apiUrl('/api/export?format=csv')}
            download="incidents-export.csv"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#18181D] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#22222A] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </a>
          <button
            type="button"
            onClick={onNewIncident}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Incident</span>
          </button>
        </div>
      </div>

      <section className="resq-card rounded-2xl overflow-hidden">
        {/* Filter Bar */}
        <div className="border-b border-white/[0.07] bg-[#141419] px-5 py-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, title, symptoms, error signatures..."
              className="w-full rounded-xl border border-white/[0.08] bg-[#121217] pl-9 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none"
            />
          </div>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | Severity)}
            aria-label="Filter by severity"
            className="rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-xs text-zinc-200 focus:border-[#8B5CF6]/70 focus:outline-none"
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
            className="rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-xs text-zinc-200 focus:border-[#8B5CF6]/70 focus:outline-none"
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
              className="rounded-xl border border-white/[0.08] bg-[#121217] px-2.5 py-2 text-xs text-zinc-200 focus:border-[#8B5CF6]/70 focus:outline-none"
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
              className="rounded-xl border border-white/[0.08] bg-[#121217] px-2.5 py-2 text-xs text-zinc-200 focus:border-[#8B5CF6]/70 focus:outline-none"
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
              <tr className="border-b border-white/[0.07] text-xs text-zinc-400">
                <th className="py-3 px-5 font-medium">Severity</th>
                <th className="py-3 px-4 font-medium">Incident & Root Cause</th>
                <th className="py-3 px-4 font-medium">Services & Tags</th>
                <th className="py-3 px-4 font-medium text-right">TTD / TTR</th>
                <th className="py-3 px-4 font-medium text-right">Date</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {loading && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-zinc-400">
                    Loading incidents...
                  </td>
                </tr>
              )}
              {!loading && filteredIncidents.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-zinc-400">
                    No incidents match the current filters.
                  </td>
                </tr>
              )}
              {!loading &&
                filteredIncidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-[#1E1E26]/65 transition-colors">
                    <td className={`py-3.5 px-5 font-mono font-semibold whitespace-nowrap ${sevTone(inc.severity)}`}>
                      {inc.severity}
                    </td>
                    <td className="py-3.5 px-4 max-w-md">
                      <button
                        type="button"
                        onClick={() => onInspectIncident(inc)}
                        className="text-left font-medium text-white hover:text-[#F472B6] transition-colors"
                      >
                        {inc.title}
                      </button>
                      <p className="text-zinc-400 truncate mt-0.5">{inc.root_cause || inc.symptoms}</p>
                    </td>
                    <td className="py-3.5 px-4 text-zinc-400 font-mono max-w-xs">
                      <p className="truncate text-zinc-200">
                        {(inc.services_affected || []).join(' · ') || '—'}
                      </p>
                      <p className="truncate text-zinc-500 mt-0.5">{(inc.tags || []).join(' · ')}</p>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                      {inc.time_to_detect}m / {inc.time_to_resolve}m
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                      {new Date(inc.date).toLocaleDateString()}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInvestigateIncident(inc)}
                          title="Replay in AI Investigation"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/10 text-[11px] text-[#38BDF8] hover:bg-white/[0.06] transition-colors"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Investigate</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onInspectIncident(inc)}
                          aria-label={`Edit ${inc.title}`}
                          className="p-1.5 rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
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
                              className="p-1.5 rounded-lg bg-red-600/20 text-red-300 hover:bg-red-600/30 transition-colors"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              aria-label="Cancel delete"
                              className="p-1.5 rounded-lg text-zinc-400 hover:bg-white/[0.06] transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(inc.id)}
                            aria-label={`Delete ${inc.title}`}
                            className="p-1.5 rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-red-300 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
