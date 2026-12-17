import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Clock,
  Database,
  FileText,
  Search,
  Settings,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { AppStatus, Incident, Runbook, TimelineEntry } from '../shared/types';

interface GlobalSearchModalProps {
  open: boolean;
  incidents: Incident[];
  runbooks: Runbook[];
  onClose: () => void;
  onInspectIncident: (incident: Incident) => void;
  onInvestigateIncident: (incident: Incident) => void;
  onOpenKnowledgeBase: () => void;
}

export function GlobalSearchModal({
  open,
  incidents,
  runbooks,
  onClose,
  onInspectIncident,
  onInvestigateIncident,
  onOpenKnowledgeBase,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');

  const matchedIncidents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return incidents.slice(0, 5);
    return incidents
      .filter((i) =>
        [i.title, i.symptoms, i.root_cause, ...i.services_affected, ...i.tags]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 6);
  }, [incidents, query]);

  const matchedRunbooks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return runbooks.slice(0, 3);
    return runbooks
      .filter((r) => [r.name, ...r.steps].join(' ').toLowerCase().includes(q))
      .slice(0, 4);
  }, [runbooks, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/80 backdrop-blur-sm pt-20 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Global Incident Search"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl resq-card rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-white/[0.07] bg-[#141419] px-5 py-3.5">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search incidents, root causes, services, or runbooks..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="p-1 rounded-lg text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-4 space-y-4">
          <div className="space-y-2">
            <p className="text-[11px] font-medium text-zinc-500 px-2">
              Incidents ({matchedIncidents.length})
            </p>
            {matchedIncidents.map((inc) => (
              <div
                key={inc.id}
                className="resq-inset rounded-xl p-3 flex items-center justify-between gap-3 hover:bg-[#1E1E26] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    onInspectIncident(inc);
                    onClose();
                  }}
                  className="text-left min-w-0 flex-1 space-y-0.5"
                >
                  <p className="text-xs font-medium text-white truncate">{inc.title}</p>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">
                    {inc.severity} · {(inc.services_affected || []).join(', ')}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onInvestigateIncident(inc);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/10 text-[11px] text-[#38BDF8] hover:bg-white/[0.06] shrink-0"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Investigate</span>
                </button>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-medium text-zinc-500 px-2">
              Runbooks ({matchedRunbooks.length})
            </p>
            {matchedRunbooks.map((rb) => (
              <button
                key={rb.id}
                type="button"
                onClick={() => {
                  onOpenKnowledgeBase();
                  onClose();
                }}
                className="w-full text-left resq-inset rounded-xl p-3 flex items-center justify-between gap-3 hover:bg-[#1E1E26] transition-colors"
              >
                <span className="inline-flex items-center gap-2 text-xs text-zinc-200 truncate">
                  <BookOpen className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
                  <span className="truncate">{rb.name}</span>
                </span>
                <span className="text-[11px] font-mono tabular-nums text-emerald-300 shrink-0">
                  {Number(rb.success_rate).toFixed(0)}%
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

interface NotificationsPopoverProps {
  open: boolean;
  status: AppStatus | null;
  hasGroqKey: boolean;
  timelineEntries: TimelineEntry[];
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenInvestigation: () => void;
}

export function NotificationsPopover({
  open,
  status,
  hasGroqKey,
  timelineEntries,
  onClose,
  onOpenSettings,
  onOpenInvestigation,
}: NotificationsPopoverProps) {
  if (!open) return null;

  const missingSupa = status !== null && !status.supabaseConfigured;
  const missingGroq = status !== null && !hasGroqKey;

  return (
    <div
      className="absolute right-0 top-12 z-40 w-80 sm:w-96 resq-card rounded-2xl overflow-hidden shadow-2xl"
      role="dialog"
      aria-label="Notifications"
    >
      <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141419] px-4 py-3">
        <span className="text-xs font-semibold text-white">Activity & Alerts</span>
        <button
          type="button"
          onClick={onClose}
          className="text-zinc-400 hover:text-white"
          aria-label="Close notifications"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3.5 space-y-2.5 max-h-80 overflow-y-auto">
        {missingSupa && (
          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
            className="w-full text-left rounded-xl border border-amber-600/40 bg-amber-950/25 p-3 text-xs text-amber-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>Connect Supabase in Settings or .env (demo fallback active).</span>
          </button>
        )}

        {missingGroq && (
          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
            className="w-full text-left rounded-xl border border-amber-600/40 bg-amber-950/25 p-3 text-xs text-amber-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>Add your Groq API key in Settings to enable live AI analysis.</span>
          </button>
        )}

        {timelineEntries.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4 text-center">
            No timeline events logged in the current session.
          </p>
        ) : (
          [...timelineEntries]
            .reverse()
            .slice(0, 6)
            .map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  onOpenInvestigation();
                  onClose();
                }}
                className="w-full text-left resq-inset rounded-xl p-3 space-y-1 hover:bg-[#1E1E26] transition-colors"
              >
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
                  <span>{entry.actor}</span>
                  <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                </div>
                <p className="text-xs text-zinc-200 line-clamp-2">{entry.action}</p>
              </button>
            ))
        )}
      </div>
    </div>
  );
}

interface ProfilePopoverProps {
  open: boolean;
  operatorName: string;
  setOperatorName: (name: string) => void;
  status: AppStatus | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenPostmortems: () => void;
}

export function ProfilePopover({
  open,
  operatorName,
  setOperatorName,
  status,
  onClose,
  onOpenSettings,
  onOpenPostmortems,
}: ProfilePopoverProps) {
  if (!open) return null;

  return (
    <div
      className="absolute right-0 top-12 z-40 w-72 resq-card rounded-2xl overflow-hidden shadow-2xl"
      role="dialog"
      aria-label="Operator profile"
    >
      <div className="border-b border-white/[0.07] bg-[#141419] px-4 py-3.5 flex items-center gap-3">
        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#F472B6] via-[#8B5CF6] to-[#38BDF8] flex items-center justify-center text-white text-xs font-semibold shrink-0">
          <User className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white truncate">{operatorName}</p>
          <p className="text-[11px] text-zinc-400 truncate">Incident Responder</p>
        </div>
      </div>

      <div className="p-4 space-y-3 text-xs">
        <div className="space-y-1">
          <label htmlFor="operator-handle" className="text-[11px] text-zinc-400">
            Timeline Actor Handle
          </label>
          <input
            id="operator-handle"
            type="text"
            value={operatorName}
            onChange={(e) => setOperatorName(e.target.value)}
            className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-1.5 text-xs font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
          />
        </div>

        <div className="resq-inset rounded-xl p-2.5 space-y-1 text-[11px] font-mono">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Database className="w-3 h-3 text-[#38BDF8]" />
              Storage
            </span>
            <span className="text-zinc-200">
              {status?.supabaseConfigured ? 'Supabase' : 'Demo Memory'}
            </span>
          </div>
          <div className="flex items-center justify-between text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-[#A78BFA]" />
              Hindsight
            </span>
            <span
              className={`truncate max-w-[140px] ${
                status?.hindsight.configured ? 'text-emerald-300' : 'text-zinc-400'
              }`}
            >
              {status?.hindsight.state || 'Not Connected'}
            </span>
          </div>
          <div className="flex items-center justify-between text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-[#F472B6]" />
              Model
            </span>
            <span className="text-zinc-200 truncate max-w-[130px]">
              {status?.defaultModel || 'llama-3.3-70b-versatile'}
            </span>
          </div>
        </div>

        <div className="pt-1 space-y-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenPostmortems();
              onClose();
            }}
            className="w-full text-left rounded-xl px-3 py-2 text-zinc-200 hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Post-mortem Studio</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
            className="w-full text-left rounded-xl px-3 py-2 text-zinc-200 hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
          >
            <Settings className="w-3.5 h-3.5 text-[#F97316]" />
            <span>Connection Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
}
