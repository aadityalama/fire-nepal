import { NextResponse } from "next/server";
import { isSupabaseConfigured, normalizeSupabaseKey, normalizeSupabaseUrl } from "@/lib/supabase/config";

/**
 * Public, non-secret health signal for Preview/Production diagnosis.
 * Never returns URL/key values — only booleans + Vercel env name.
 */
export async function GET() {
  const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anon = normalizeSupabaseKey(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const vercelEnv = (process.env.VERCEL_ENV ?? "").trim() || null;

  return NextResponse.json(
    {
      ok: true,
      vercelEnv,
      supabaseConfigured: isSupabaseConfigured(),
      hasSupabaseUrl: url.length > 8,
      hasSupabaseAnonKey: anon.length > 20,
      authModeExpected: isSupabaseConfigured() ? "supabase" : "legacy",
      note:
        "If supabaseConfigured is false on Preview, enable NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY for the Preview environment in Vercel (do not change Production values), then redeploy.",
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
