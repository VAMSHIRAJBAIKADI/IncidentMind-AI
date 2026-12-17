import { useState, useEffect } from 'react';
import { X, CheckCircle2, AlertTriangle, Loader2, KeyRound, Database, Brain } from 'lucide-react';
import {
  getStoredGroqKey,
  getStoredGroqModel,
  maskApiKey,
  setStoredGroqKey,
  setStoredGroqModel,
  testGroqConnection,
  testHindsightConnection,
  testSupabaseConnection,
} from '../lib/api';
import type { AppStatus } from '../shared/types';

interface SettingsModalProps {
  open: boolean;
  status: AppStatus | null;
  onClose: () => void;
  onSettingsUpdated: () => void;
}

const MODEL_OPTIONS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'llama-3.1-70b-versatile',
  'mixtral-8x7b-32768',
  'gemma2-9b-it',
];

export function SettingsModal({ open, status, onClose, onSettingsUpdated }: SettingsModalProps) {
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [savedClientKey, setSavedClientKey] = useState('');
  const [modelInput, setModelInput] = useState('llama-3.3-70b-versatile');
  const [testingGroq, setTestingGroq] = useState(false);
  const [groqTestResult, setGroqTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingSupa, setTestingSupa] = useState(false);
  const [supaTestResult, setSupaTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingHindsight, setTestingHindsight] = useState(false);
  const [hindsightTestResult, setHindsightTestResult] = useState<{
    ok: boolean;
    state: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      const existingKey = getStoredGroqKey();
      const existingModel = getStoredGroqModel() || status?.defaultModel || 'llama-3.3-70b-versatile';
      setSavedClientKey(existingKey);
      setGroqKeyInput('');
      setModelInput(existingModel);
      setGroqTestResult(null);
      setSupaTestResult(null);
      setHindsightTestResult(null);
    }
  }, [open, status]);

  if (!open) return null;

  const handleSave = () => {
    if (groqKeyInput.trim()) {
      setStoredGroqKey(groqKeyInput.trim());
      setSavedClientKey(groqKeyInput.trim());
      setGroqKeyInput('');
    }
    setStoredGroqModel(modelInput.trim() || 'llama-3.3-70b-versatile');
    onSettingsUpdated();
    setGroqTestResult({ ok: true, message: 'Settings saved locally.' });
  };

  const handleClearClientKey = () => {
    setStoredGroqKey('');
    setSavedClientKey('');
    setGroqKeyInput('');
    onSettingsUpdated();
  };

  const handleTestGroq = async () => {
    if (groqKeyInput.trim()) {
      setStoredGroqKey(groqKeyInput.trim());
      setSavedClientKey(groqKeyInput.trim());
      setGroqKeyInput('');
    }
    setStoredGroqModel(modelInput.trim() || 'llama-3.3-70b-versatile');
    onSettingsUpdated();

    setTestingGroq(true);
    setGroqTestResult(null);
    try {
      const res = await testGroqConnection();
      setGroqTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setGroqTestResult({ ok: false, message: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTestingGroq(false);
    }
  };

  const handleTestSupabase = async () => {
    setTestingSupa(true);
    setSupaTestResult(null);
    try {
      const res = await testSupabaseConnection();
      setSupaTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setSupaTestResult({ ok: false, message: err instanceof Error ? err.message : 'Connection failed' });
    } finally {
      setTestingSupa(false);
    }
  };

  const handleTestHindsight = async () => {
    setTestingHindsight(true);
    setHindsightTestResult(null);
    try {
      const res = await testHindsightConnection();
      setHindsightTestResult({ ok: res.ok, state: res.state, message: res.message });
      onSettingsUpdated();
    } catch (err) {
      setHindsightTestResult({
        ok: false,
        state: 'Connection Error',
        message: err instanceof Error ? err.message : 'Hindsight connection test failed',
      });
    } finally {
      setTestingHindsight(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-xl resq-card rounded-2xl overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141419] px-6 py-4">
          <div>
            <h2 id="settings-modal-title" className="font-display text-lg font-semibold text-white">
              Connection & Model Settings
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Configure Groq inference and verify Supabase PostgreSQL connectivity.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <KeyRound className="w-4 h-4 text-[#F472B6]" />
                <span>Groq LLM Configuration</span>
              </div>
              <span className="text-xs font-mono text-zinc-400">
                {status?.groqEnvConfigured
                  ? `Server env (${status.maskedEnvGroqKey})`
                  : savedClientKey
                  ? `Browser key (${maskApiKey(savedClientKey)})`
                  : 'No key configured'}
              </span>
            </div>

            {status?.groqEnvConfigured && (
              <p className="text-xs text-zinc-400 leading-relaxed resq-inset rounded-xl px-3.5 py-2.5">
                Server <span className="font-mono text-zinc-200">GROQ_API_KEY</span> is active and takes precedence over browser keys. You can still select a model override below.
              </p>
            )}

            <div className="space-y-1.5">
              <label htmlFor="groq-key-input" className="block text-xs font-medium text-zinc-300">
                Groq API Key (stored in browser localStorage, sent via x-groq-key header)
              </label>
              <div className="flex gap-2">
                <input
                  id="groq-key-input"
                  type="password"
                  value={groqKeyInput}
                  onChange={(e) => setGroqKeyInput(e.target.value)}
                  placeholder={savedClientKey ? `Saved (${maskApiKey(savedClientKey)}) — paste to replace` : 'gsk_...'}
                  autoComplete="off"
                  className="flex-1 rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm font-mono text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
                {savedClientKey && (
                  <button
                    type="button"
                    onClick={handleClearClientKey}
                    className="px-3 py-2 rounded-xl border border-white/10 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    Clear Key
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="groq-model-select" className="block text-xs font-medium text-zinc-300">
                Groq Model
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  id="groq-model-select"
                  value={MODEL_OPTIONS.includes(modelInput) ? modelInput : '__custom'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom') setModelInput(e.target.value);
                  }}
                  className="rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                >
                  {MODEL_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  <option value="__custom">Custom model ID...</option>
                </select>
                <input
                  type="text"
                  aria-label="Custom Groq model identifier"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  className="rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSave}
                className="px-4 py-2 rounded-xl bg-[#F97316] text-[#111114] text-xs font-semibold hover:bg-[#FB923C] transition-colors whitespace-nowrap shrink-0"
              >
                Save Groq Settings
              </button>
              <button
                type="button"
                onClick={handleTestGroq}
                disabled={testingGroq}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 bg-[#121217] text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {testingGroq && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test Groq connection</span>
              </button>
            </div>

            {groqTestResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                  groqTestResult.ok
                    ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-200'
                    : 'border-red-700/60 bg-red-950/40 text-red-200'
                }`}
              >
                {groqTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{groqTestResult.message}</span>
              </div>
            )}
          </section>

          <div className="border-t border-white/[0.07]" />

          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Database className="w-4 h-4 text-[#38BDF8]" />
                <span>Supabase PostgreSQL Memory</span>
              </div>
              <span className="text-xs font-mono text-zinc-400">
                {status?.supabaseConfigured ? 'Connected mode' : 'In-memory demo fallback'}
              </span>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              Supabase credentials (<span className="font-mono text-zinc-200">SUPABASE_URL</span> and{' '}
              <span className="font-mono text-zinc-200">SUPABASE_SECRET_KEY</span>) are read strictly on the server and never exposed to the browser.
            </p>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTestSupabase}
                disabled={testingSupa}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 bg-[#121217] text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {testingSupa && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test Supabase connection</span>
              </button>
            </div>

            {supaTestResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                  supaTestResult.ok
                    ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-200'
                    : 'border-red-700/60 bg-red-950/40 text-red-200'
                }`}
              >
                {supaTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span className="font-mono break-all">{supaTestResult.message}</span>
              </div>
            )}
          </section>

          <div className="border-t border-white/[0.07]" />

          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Brain className="w-4 h-4 text-[#A78BFA]" />
                <span>Hindsight Cloud Long-Term Memory</span>
              </div>
              <span
                className={`text-xs font-mono ${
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

            <p className="text-xs text-zinc-400 leading-relaxed">
              Server-only agent memory powered by{' '}
              <span className="font-mono text-zinc-200">@vectorize-io/hindsight-client</span>. Configure{' '}
              <span className="font-mono text-zinc-200">HINDSIGHT_BASE_URL</span>,{' '}
              <span className="font-mono text-zinc-200">HINDSIGHT_API_KEY</span>, and{' '}
              <span className="font-mono text-zinc-200">HINDSIGHT_BANK_ID</span> in server Secrets /{' '}
              <span className="font-mono text-zinc-200">.env</span>. Keys are never sent to the browser.
            </p>

            <div className="resq-inset rounded-xl px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500">Endpoint</span>
                <span className="text-zinc-200 truncate">
                  {status?.hindsight.baseUrl || 'https://api.hindsight.ai'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500">Bank ID</span>
                <span className="text-zinc-200">
                  {status?.hindsight.maskedBankId || 'Not configured'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTestHindsight}
                disabled={testingHindsight}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 bg-[#121217] text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {testingHindsight && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test Hindsight connection</span>
              </button>
            </div>

            {hindsightTestResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                  hindsightTestResult.ok
                    ? 'border-emerald-700/60 bg-emerald-950/40 text-emerald-200'
                    : 'border-red-700/60 bg-red-950/40 text-red-200'
                }`}
              >
                {hindsightTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5">
                  <p className="font-semibold">{hindsightTestResult.state}</p>
                  <p className="font-mono break-all text-[11px] opacity-90">
                    {hindsightTestResult.message}
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>

        <div className="flex justify-end border-t border-white/[0.07] px-6 py-3.5 bg-[#141419]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-white/10 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
