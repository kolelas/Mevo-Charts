import { GoogleGenAI } from '@google/genai';

/**
 * Documented Google Gen AI SDK server-side credential environment variables,
 * checked in deterministic priority order.
 */
export const SUPPORTED_GEMINI_ENV_VARS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] as const;

export type GeminiCredentialSource = (typeof SUPPORTED_GEMINI_ENV_VARS)[number] | null;

export interface GeminiCredentialResolution {
  /** Internal server-only value. Never log, serialize, or return to clients. */
  apiKey: string | null;
  source: GeminiCredentialSource;
  detected: boolean;
  placeholderRejected: boolean;
}

/**
 * Safe, non-secret authentication diagnostic payload suitable for API responses
 * and server logs. Never includes credential values, prefixes, suffixes, or lengths.
 */
export interface GeminiAuthDiagnostics {
  credentialDetected: boolean;
  credentialSource: GeminiCredentialSource;
  clientInitialized: boolean;
  modelDiscoveryOk: boolean;
}

export const MISSING_GEMINI_CREDENTIAL_MESSAGE =
  'Server-managed Gemini credential was not detected in this runtime (checked GEMINI_API_KEY and GOOGLE_API_KEY). Ensure the hosting runtime supplies its managed Gemini credential and retry — no paid API provider or browser key is required.';

export const GEMINI_AUTH_FAILURE_MESSAGE =
  'Gemini API authentication failed. Verify the server-managed Gemini credential (GEMINI_API_KEY or GOOGLE_API_KEY) supplied by the hosting runtime.';

const PLACEHOLDER_VALUE_RE =
  /^(?:my_gemini_api_key|your_api_key|your_gemini_api_key|your_google_api_key|gemini_api_key|google_api_key|replace_me|changeme|change_me|todo|placeholder|example|none|null|undefined|test_key_placeholder|<[^>]+>)$/i;

export function isPlaceholderGeminiCredential(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_VALUE_RE.test(trimmed)) return true;
  if (/^your[_-].*key/i.test(trimmed)) return true;
  if (/^insert[_-].*key/i.test(trimmed)) return true;
  return false;
}

/**
 * Resolves the server-side Gemini credential from the documented Google Gen AI SDK
 * environment variables without ever logging or returning the raw value in diagnostics.
 */
export function resolveGeminiCredential(
  env: Record<string, string | undefined> = process.env
): GeminiCredentialResolution {
  let placeholderRejected = false;

  for (const varName of SUPPORTED_GEMINI_ENV_VARS) {
    const raw = env[varName];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) {
      placeholderRejected = true;
      continue;
    }
    if (isPlaceholderGeminiCredential(trimmed)) {
      placeholderRejected = true;
      continue;
    }
    return {
      apiKey: trimmed,
      source: varName,
      detected: true,
      placeholderRejected,
    };
  }

  return {
    apiKey: null,
    source: null,
    detected: false,
    placeholderRejected,
  };
}

/**
 * Builds safe non-secret diagnostics describing credential presence and variable name only.
 */
export function buildGeminiAuthDiagnostics(
  resolution: Pick<GeminiCredentialResolution, 'detected' | 'source'>,
  opts?: { clientInitialized?: boolean; modelDiscoveryOk?: boolean }
): GeminiAuthDiagnostics {
  return {
    credentialDetected: resolution.detected,
    credentialSource: resolution.source,
    clientInitialized: Boolean(opts?.clientInitialized),
    modelDiscoveryOk: Boolean(opts?.modelDiscoveryOk),
  };
}

/**
 * Redacts any active Gemini credential value from upstream error or diagnostic strings
 * before logging or returning messages over HTTP.
 */
export function sanitizeGeminiDiagnosticText(
  text: string,
  env: Record<string, string | undefined> = process.env
): string {
  let safe = text;
  for (const varName of SUPPORTED_GEMINI_ENV_VARS) {
    const val = env[varName]?.trim();
    if (val && val.length >= 6 && !isPlaceholderGeminiCredential(val)) {
      safe = safe.split(val).join('[REDACTED]');
    }
  }
  // Defense-in-depth redaction for Google API key patterns if echoed by upstream errors
  safe = safe.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED]');
  return safe;
}

export interface SharedGeminiClientResult {
  client: GoogleGenAI | null;
  diagnostics: Omit<GeminiAuthDiagnostics, 'modelDiscoveryOk'>;
}

/**
 * Single shared server-side GoogleGenAI client factory used by both model discovery
 * and AI chat execution so both paths always share identical credential resolution.
 */
export function createSharedGeminiClient(
  env: Record<string, string | undefined> = process.env
): SharedGeminiClientResult {
  const resolution = resolveGeminiCredential(env);
  if (!resolution.apiKey) {
    return {
      client: null,
      diagnostics: {
        credentialDetected: false,
        credentialSource: null,
        clientInitialized: false,
      },
    };
  }

  try {
    const client = new GoogleGenAI({
      apiKey: resolution.apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    return {
      client,
      diagnostics: {
        credentialDetected: true,
        credentialSource: resolution.source,
        clientInitialized: true,
      },
    };
  } catch {
    return {
      client: null,
      diagnostics: {
        credentialDetected: true,
        credentialSource: resolution.source,
        clientInitialized: false,
      },
    };
  }
}
