import { json } from "@/lib/data/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildMesures } from "@/lib/data/mesures";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Diagnostic technique (protégé par DIAG_TOKEN) : état de chaque fiche, valeur affichée ou raison,
 * sans les lignes de détail. Aucune donnée personnelle.
 */
export async function GET(req: Request) {
  const token = process.env.DIAG_TOKEN;
  if (!token || req.headers.get("authorization") !== `Bearer ${token}`) return json({ error: "unauthorized" }, 401);
  const url = new URL(req.url);
  const t0 = Date.now();
  const r = await buildMesures(createAdminClient(), url.searchParams);
  const mesures = (r.body.mesures ?? {}) as Record<string, { status: string; display?: string; reason?: string }>;
  const resume = Object.fromEntries(Object.entries(mesures).map(([k, m]) => [k, m.status === "na" ? `NA: ${m.reason}` : `${m.status}: ${m.display}`]));
  return json({ http: r.status, ms: Date.now() - t0, error: r.body.error ?? null, connecte: r.body.connecte ?? null, periode: r.body.periode ?? null, alertes: r.body.alertes ?? null, tendances: r.body.tendances ?? null, mesures: resume });
}
