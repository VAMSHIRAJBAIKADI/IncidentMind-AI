import { useState, useEffect } from 'react';
import { X, CheckCircle2, AlertTriangle, Loader2, KeyRound, Database } from 'lucide-react';
import {
  getStoredGroqKey,
  getStoredGroqModel,
  maskApiKey,
  setStoredGroqKey,
  setStoredGroqModel,
  testGroqConnection,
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

  useEffect(() => {
    if (open) {
      const existingKey = getStoredGroqKey();
      const existingModel = getStoredGroqModel() || status?.defaultModel || 'llama-3.3-70b-versatile';
      setSavedClientKey(existingKey);
      setGroqKeyInput('');
      setModelInput(existingModel);
      setGroqTestResult(null);
      setSupaTestResult(null);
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-[#111827] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 id="settings-modal-title" className="text-lg font-semibold text-slate-100">
            Connection & Model Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          {/* Groq Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <KeyRound className="w-4 h-4 text-amber-400" />
                <span>Groq LLM Configuration</span>
              </div>
              <span className="text-xs font-mono text-slate-400">
                {status?.groqEnvConfigured
                  ? `Server env key (${status.maskedEnvGroqKey})`
                  : savedClientKey
                  ? `Browser key (${maskApiKey(savedClientKey)})`
                  : 'No key configured'}
              </span>
            </div>

            {status?.groqEnvConfigured && (
              <p className="text-xs text-slate-400 leading-relaxed bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
                Server <span className="font-mono text-slate-200">GROQ_API_KEY</span> is set and takes precedence over browser keys. You can still select a model below.
              </p>
            )}

            <div className="space-y-1.5">
              <label htmlFor="groq-key-input" className="block text-xs font-medium text-slate-300">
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
                  className="flex-1 rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
                {savedClientKey && (
                  <button
                    type="button"
                    onClick={handleClearClientKey}
                    className="px-3 py-2 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    Clear Key
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="groq-model-select" className="block text-xs font-medium text-slate-300">
                Groq Model
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  id="groq-model-select"
                  value={MODEL_OPTIONS.includes(modelInput) ? modelInput : '__custom'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom') setModelInput(e.target.value);
                  }}
                  className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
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
                  className="rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSave}
                className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                Save Groq Settings
              </button>
              <button
                type="button"
                onClick={handleTestGroq}
                disabled={testingGroq}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {testingGroq && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test Groq connection</span>
              </button>
            </div>

            {groqTestResult && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  groqTestResult.ok
                    ? 'border-emerald-700/60 bg-emerald-950/50 text-emerald-200'
                    : 'border-red-700/60 bg-red-950/50 text-red-200'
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

          <div className="border-t border-slate-800" />

          {/* Supabase Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Database className="w-4 h-4 text-sky-400" />
                <span>Supabase PostgreSQL Memory</span>
              </div>
              <span className="text-xs font-mono text-slate-400">
                {status?.supabaseConfigured ? 'Connected mode' : 'In-memory demo fallback'}
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Supabase credentials (<span className="font-mono text-slate-200">SUPABASE_URL</span> and{' '}
              <span className="font-mono text-slate-200">SUPABASE_SECRET_KEY</span>) are read strictly on the server from{' '}
              <span className="font-mono text-slate-200">.env</span> and never exposed to the browser. Run{' '}
              <span className="font-mono text-slate-200">supabase/schema.sql</span> and{' '}
              <span className="font-mono text-slate-200">supabase/seed.sql</span> in your Supabase SQL Editor.
            </p>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTestSupabase}
                disabled={testingSupa}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-slate-900 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {testingSupa && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Test Supabase connection</span>
              </button>
            </div>

            {supaTestResult && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  supaTestResult.ok
                    ? 'border-emerald-700/60 bg-emerald-950/50 text-emerald-200'
                    : 'border-red-700/60 bg-red-950/50 text-red-200'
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
        </div>

        <div className="flex justify-end border-t border-slate-800 px-6 py-3 bg-slate-900/40">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
