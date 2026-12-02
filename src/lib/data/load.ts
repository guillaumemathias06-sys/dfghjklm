import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAll } from "@/lib/supabase/selectAll";
import type { BookingRow, Fermeture, Reglages } from "@/lib/metrics/terrains";

export async function loadFermetures(db: SupabaseClient): Promise<(Fermeture & { note: string })[]> {
  const { data } = await db.from("fermetures").select("id, debut, fin, terrains, cause, note").order("created_at");
  return (data ?? []) as (Fermeture & { note: string })[];
}


export async function loadReglages(db: SupabaseClient): Promise<Reglages> {
  const { data } = await db.from("reglages").select("horaires, debut_soiree, terrains, exclus, seuil_inactivite").eq("id", 1).maybeSingle();
  return {
    horaires: (data?.horaires as Reglages["horaires"]) ?? {},
    debut_soiree: typeof data?.debut_soiree === "string" ? data.debut_soiree : "18:00",
    exclus: Array.isArray(data?.exclus) ? (data.exclus as string[]) : [],
    seuil_inactivite: typeof data?.seuil_inactivite === "number" ? data.seuil_inactivite : 45,
    terrains: (data?.terrains as Reglages["terrains"]) ?? {},
  };
}

/** Réservations Playtomic, sans les terrains marqués « à ignorer » dans les réglages. */
export async function loadBookings(db: SupabaseClient, exclus: string[] = []): Promise<{ data: BookingRow[]; error: string | null }> {
  const res = await loadAllBookings(db);
  if (!exclus.length) return res;
  const ex = new Set(exclus);
  return { data: res.data.filter((b) => !b.resource_id || !ex.has(b.resource_id)), error: res.error };
}
export async function loadAllBookings(db: SupabaseClient): Promise<{ data: BookingRow[]; error: string | null }> {
  return selectAll<BookingRow>((from, to) =>
    db.from("playtomic_bookings").select("booking_id, resource_id, resource_name, sport_id, booking_type, origin, start_at, end_at, price_amount, price_currency, is_canceled").order("booking_id").range(from, to)
  );
}

export async function lastSync(db: SupabaseClient, source = "playtomic") {
  const { data } = await db.from("sync_runs").select("started_at, finished_at, status, records_read, records_skipped, error, triggered_by").eq("source", source).order("id", { ascending: false }).limit(5);
  return data ?? [];
}
