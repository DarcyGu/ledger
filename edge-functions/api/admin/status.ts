import { jsonResponse, readEnv, type EdgeRequestContext } from '../../_lib/upstashLedger.ts';
import {
  createConfigStore,
  getAdminAuthStatus,
  verifyAdminSession,
} from '../../_lib/runtimeConfigStore.ts';

export async function onRequestGet(context: EdgeRequestContext): Promise<Response> {
  const store = createConfigStore(context.env);
  const [status, session] = await Promise.all([
    getAdminAuthStatus(context.env, store),
    verifyAdminSession(context, store),
  ]);
  const env = context.env;
  const secretsConfigured = {
    petGeminiKey: Boolean(readEnv(env, 'PET_GEMINI_API_KEY')),
    geminiKey: Boolean(readEnv(env, 'GEMINI_API_KEY')),
    upstashRedis: Boolean(readEnv(env, 'UPSTASH_REDIS_REST_URL') && readEnv(env, 'UPSTASH_REDIS_REST_TOKEN')),
    supabaseRealtime: Boolean(
      (readEnv(env, 'SUPABASE_URL') || readEnv(env, 'VITE_SUPABASE_URL')) &&
      (readEnv(env, 'SUPABASE_ANON_KEY') || readEnv(env, 'VITE_SUPABASE_ANON_KEY')),
    ),
  };
  return jsonResponse({
    ...status,
    authenticated: Boolean(session),
    secretsConfigured: session ? secretsConfigured : undefined,
  });
}
