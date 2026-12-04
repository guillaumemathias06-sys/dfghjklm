import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadReglages, loadBookings, lastSync, loadFermetures } from "@/lib/data/load";
import { computeEquipe, type PaieRow } from "@/lib/metrics/equipe";
import { computeBanque, computeSnack, type CompteRow, type OperationRow } from "@/lib/metrics/banque";
import { computeTresorerie, alertesTresorerie } from "@/lib/metrics/tresorerie";
import { computeBtoc, type ParticipantRow } from "@/lib/metrics/btoc";
import { selectAll } from "@/lib/supabase/selectAll";
import { computeTerrains, todayParis, resolvePeriode, previousPeriode, trend, PERIODES, type Metric, type PeriodeId, type Sport, type Creneau } from "@/lib/metrics/terrains";



const SPORTS: Record<string, Sport> = { Padel: "PADEL", Tennis: "TENNIS", "Foot à 5": "FOOTBALL" };
const CRENEAUX: Record<string, Creneau> = { Journée: "journee", Soirée: "soiree", "Week-end": "weekend" };

export type MesuresResult = { status: number; body: Record<string, unknown> };
const err = (status: number, error: string): MesuresResult => ({ status, body: { error } });

/** Calcule toutes les mesures du tableau de bord (Terrains, BtoC, Équipe, Banque, Trésorerie, Snack). */
export async function buildMesures(db: SupabaseClient, params: URLSearchParams): Promise<MesuresResult> {
  const periodeId = (params.get("periode") || "28j") as PeriodeId;
  if (!(periodeId in PERIODES)) return err(400, "Période inconnue.");
  const sportLbl = params.get("sport") || "";
  const creneauLbl = params.get("creneau") || "";
  const structure = params.get("structure") || "";
  if (structure && !["Association", "Société", "Snack"].includes(structure)) return err(400, "Structure inconnue.");
  if (sportLbl && !SPORTS[sportLbl]) return err(400, "Sport inconnu.");
  if (creneauLbl && !CRENEAUX[creneauLbl]) return err(400, "Créneau inconnu.");

  const reglages = await loadReglages(db);
  const [bookings, syncs, paie, fermetures, comptes, ops, joueurs] = await Promise.all([
    loadBookings(db, reglages.exclus),
    lastSync(db),
    db.from("paie_mensuelle").select("*").order("mois"),
    loadFermetures(db),
    db.from("banque_comptes").select("id, nom, banque, structure, solde, a_venir, actif, etat, synchro_le"),
    selectAll<OperationRow & { libelle: string | null }>((from, to) => db.from("banque_operations").select("compte_id, date_op, montant, a_venir, virement_interne, libelle").order("id").range(from, to)),
    selectAll<ParticipantRow>((from, to) => db.from("playtomic_participants").select("booking_id, joueur, proprietaire, type").order("booking_id").order("joueur").range(from, to)),
  ]);
  if (bookings.error) return err(500, `Lecture des réservations impossible : ${bookings.error}`);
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
  const synchros = (comptes.data ?? []).map((c) => c.synchro_le as string | null).filter((d): d is string => !!d).sort();
  const sources = { paie: (paie.data ?? []).length > 0, banque: (comptes.data ?? []).length > 0, banqueSynchro: synchros.at(-1) ?? null };
  const lastOk = syncs.find((s) => s.status === "completed" || s.status === "partial");
  if (!lastOk)
    return { status: 200, body: { connecte: false, raison: "Aucune synchronisation Playtomic réussie pour l'instant.", periode: { id: periodeId, libelle: PERIODES[periodeId], ...p }, mesures: equipe.mesures, tendances: equipe.tendances, sources, alertes } };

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
  // Occupation par sport (accueil), toujours sur tous les créneaux.
  if (!scope.sport) {
    for (const [lbl, sp] of Object.entries(SPORTS)) {
      const c = computeTerrains(bookings.data, reglages, { sport: sp, creneau: scope.creneau, ...p }, fermetures);
      const b = computeTerrains(bookings.data, reglages, { sport: sp, creneau: scope.creneau, ...prev }, fermetures);
      const id = `occupation-${sp.toLowerCase()}`;
      cur[id] = c.occupation;
      if (cur[id].status !== "na") (cur[id] as { periode?: string }).periode = lbl;
      tendances[id] = trend(c.occupation, b.occupation);
    }
  }
  // Recettes : locations de terrains (Playtomic) + Snack (compte bancaire).
  const recettes = (a: Metric | undefined, b: Metric | undefined): Metric => {
    if (!a || !b || a.status === "na" || b.status === "na") return { status: "na", reason: "Recettes terrains ou Snack indisponibles sur cette période." };
    const v = a.value + b.value;
    return { status: "estimate", value: v, unit: "€", display: new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v), lines: [`Terrains ${a.display} + Snack ${b.display}.`] };
  };
  cur.recettes = recettes(cur["ca-terrains"], cur["s-ca"]);
  tendances.recettes = trend(cur.recettes, recettes(before["ca-terrains"], snackAvant["s-ca"]));
  return { status: 200, body: {
    connecte: true,
    periode: { id: periodeId, libelle: PERIODES[periodeId], ...p, precedente: prev },
    synchro: lastOk.finished_at ?? lastOk.started_at,
    mesures: cur,
    tendances,
    sources,
    alertes,
  } };
}
