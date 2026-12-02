import { requireUser } from "@/lib/supabase/server";
import { json, unauthorized, bad, fail } from "@/lib/data/http";
import { loadReglages, loadBookings, lastSync, loadFermetures } from "@/lib/data/load";
import { computeEquipe, type PaieRow } from "@/lib/metrics/equipe";
import { computeBanque, computeSnack, type CompteRow, type OperationRow } from "@/lib/metrics/banque";
import { computeTresorerie, alertesTresorerie } from "@/lib/metrics/tresorerie";
import { computeBtoc, type ParticipantRow } from "@/lib/metrics/btoc";
import { selectAll } from "@/lib/supabase/selectAll";
import { computeTerrains, todayParis, resolvePeriode, previousPeriode, trend, PERIODES, type PeriodeId, type Sport, type Creneau } from "@/lib/metrics/terrains";

export const dynamic = "force-dynamic";

const SPORTS: Record<string, Sport> = { Padel: "PADEL", Tennis: "TENNIS", "Foot à 5": "FOOTBALL" };
const CRENEAUX: Record<string, Creneau> = { Journée: "journee", Soirée: "soiree", "Week-end": "weekend" };

/** Mesures Terrains calculées depuis Playtomic pour une période, un sport et un créneau. */
export async function GET(req: Request) {
  const ctx = await requireUser();
  if (!ctx) return unauthorized();
  const url = new URL(req.url);
  const periodeId = (url.searchParams.get("periode") || "28j") as PeriodeId;
  if (!(periodeId in PERIODES)) return bad("Période inconnue.");
  const sportLbl = url.searchParams.get("sport") || "";
  const creneauLbl = url.searchParams.get("creneau") || "";
  const structure = url.searchParams.get("structure") || "";
  if (structure && !["Association", "Société", "Snack"].includes(structure)) return bad("Structure inconnue.");
  if (sportLbl && !SPORTS[sportLbl]) return bad("Sport inconnu.");
  if (creneauLbl && !CRENEAUX[creneauLbl]) return bad("Créneau inconnu.");

  const reglages = await loadReglages(ctx.supabase);
  const [bookings, syncs, paie, fermetures, comptes, ops, joueurs] = await Promise.all([
    loadBookings(ctx.supabase, reglages.exclus),
    lastSync(ctx.supabase),
    ctx.supabase.from("paie_mensuelle").select("*").order("mois"),
    loadFermetures(ctx.supabase),
    ctx.supabase.from("banque_comptes").select("id, nom, banque, structure, solde, a_venir, actif, etat, synchro_le"),
    selectAll<OperationRow & { libelle: string | null }>((from, to) => ctx.supabase.from("banque_operations").select("compte_id, date_op, montant, a_venir, virement_interne, libelle").order("id").range(from, to)),
    selectAll<ParticipantRow>((from, to) => ctx.supabase.from("playtomic_participants").select("booking_id, joueur, proprietaire, type").order("booking_id").order("joueur").range(from, to)),
  ]);
  if (bookings.error) return fail(`Lecture des réservations impossible : ${bookings.error}`);
  const p = resolvePeriode(periodeId);
  // Équipe : indépendant de Playtomic, du sport et du créneau.
  const equipe = computeEquipe((paie.data ?? []) as PaieRow[], p.fin, true);
  const banque = computeBanque((comptes.data ?? []) as CompteRow[], ops.data, { ...p, structure });
  Object.assign(equipe.mesures, banque);
  const snack = computeSnack((comptes.data ?? []) as CompteRow[], ops.data, p);
  const snackAvant = computeSnack((comptes.data ?? []) as CompteRow[], ops.data, previousPeriode(periodeId, p));
  Object.assign(equipe.mesures, snack);
  equipe.tendances["s-ca"] = trend(snack["s-ca"], snackAvant["s-ca"]);
  Object.assign(equipe.mesures, computeTresorerie((comptes.data ?? []) as CompteRow[], ops.data, todayParis(), structure));
  const alertes = alertesTresorerie((comptes.data ?? []) as CompteRow[], ops.data, todayParis());
  const sources = { paie: (paie.data ?? []).length > 0, banque: (comptes.data ?? []).length > 0 };
  const lastOk = syncs.find((s) => s.status === "completed" || s.status === "partial");
  if (!lastOk)
    return json({ connecte: false, raison: "Aucune synchronisation Playtomic réussie pour l'instant.", periode: { id: periodeId, libelle: PERIODES[periodeId], ...p }, mesures: equipe.mesures, tendances: equipe.tendances, sources, alertes });

  const prev = previousPeriode(periodeId, p);
  const scope = { sport: sportLbl ? SPORTS[sportLbl] : null, creneau: creneauLbl ? CRENEAUX[creneauLbl] : null };
  const cur = computeTerrains(bookings.data, reglages, { ...scope, ...p }, fermetures);
  Object.assign(cur, computeBtoc(bookings.data, joueurs.data, { ...p, sport: scope.sport }, todayParis(), reglages.seuil_inactivite ?? 45));
  const before = computeTerrains(bookings.data, reglages, { ...scope, ...prev }, fermetures);
  Object.assign(before, computeBtoc(bookings.data, joueurs.data, { ...prev, sport: scope.sport }, todayParis(), reglages.seuil_inactivite ?? 45));
  const tendances: Record<string, string | null> = {};
  for (const id of Object.keys(cur)) tendances[id] = trend(cur[id], before[id]);
  Object.assign(cur, equipe.mesures);
  Object.assign(tendances, equipe.tendances);
  return json({
    connecte: true,
    periode: { id: periodeId, libelle: PERIODES[periodeId], ...p, precedente: prev },
    synchro: lastOk.finished_at ?? lastOk.started_at,
    mesures: cur,
    tendances,
    sources,
    alertes,
  });
}
