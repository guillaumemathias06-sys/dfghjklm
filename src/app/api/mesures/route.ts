import { requireUser } from "@/lib/supabase/server";
import { json, unauthorized } from "@/lib/data/http";
import { buildMesures } from "@/lib/data/mesures";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Mesures pour une période, un sport, un créneau et une structure. */
export async function GET(req: Request) {
  const ctx = await requireUser();
  if (!ctx) return unauthorized();
  const r = await buildMesures(ctx.supabase, new URL(req.url).searchParams);
  return json(r.body, r.status);
}
