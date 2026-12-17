import dotenv from 'dotenv';

dotenv.config();

export function getServerConfig() {
  const groqApiKey = (process.env.GROQ_API_KEY || '').trim();
  const groqModel = (process.env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabaseSecretKey = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  const supabasePublishableKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const hindsightBaseUrl = (process.env.HINDSIGHT_BASE_URL || 'https://api.hindsight.ai').trim() || 'https://api.hindsight.ai';
  const hindsightApiKey = (process.env.HINDSIGHT_API_KEY || '').trim();
  const hindsightBankId = (process.env.HINDSIGHT_BANK_ID || '').trim();

  return {
    groqApiKey,
    groqModel,
    supabaseUrl,
    supabaseSecretKey,
    supabasePublishableKey,
    supabaseConfigured: Boolean(supabaseUrl && supabaseSecretKey),
    hindsightBaseUrl,
    hindsightApiKey,
    hindsightBankId,
    hindsightConfigured: Boolean(hindsightBaseUrl && hindsightApiKey && hindsightBankId),
  };
}

export function maskSecret(key: string | undefined | null): string | null {
  if (!key || key.trim().length === 0) return null;
  const trimmed = key.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

/**
 * Env var GROQ_API_KEY always takes precedence over client x-groq-key header.
 */
export function resolveGroqKey(headerKey?: string | string[]): string {
  const envKey = getServerConfig().groqApiKey;
  if (envKey) return envKey;
  if (Array.isArray(headerKey)) return (headerKey[0] || '').trim();
  return (headerKey || '').trim();
}

export function resolveGroqModel(headerModel?: string | string[]): string {
  const candidate = Array.isArray(headerModel) ? headerModel[0] : headerModel;
  if (candidate && candidate.trim().length > 0) {
    return candidate.trim();
  }
  return getServerConfig().groqModel;
}
