/**
 * Prévision de trésorerie sur 13 semaines et point bas, à partir des comptes bancaires.
 *
 * Méthode (affichée sur la fiche) :
 * 1. Solde d'ouverture : solde actuel des comptes du périmètre, communiqué par la banque.
 * 2. Opérations « à venir » annoncées par la banque : placées à leur date (aujourd'hui si la date est passée).
 * 3. Flux courants : profil jour par jour du mois, moyenne des 6 derniers mois complets
 *    (le 1er du mois porte les salaires, le 5 l'URSSAF, etc.). Les grosses opérations ponctuelles
 *    (≥ 4 000 € et non récurrentes : prêt, apport, remise exceptionnelle) sont exclues du profil
 *    et listées à part : elles ne sont pas reconduites.
 * 4. Les virements entre vos propres comptes s'annulent dans la vue toutes structures.
 * Aucune donnée inventée : sans compte ou sans historique suffisant, la fiche reste indisponible.
 */
import type { Metric } from "./terrains";

export interface CompteTreso {
  id: number | string;
  structure: string;
  solde: number | string | null;
  actif: boolean;
}
export interface OperationTreso {
  compte_id: number | string;
  date_op: string;
  montant: number | string;
  a_venir: boolean;
  libelle?: string | null;
}

const SEUIL_EXCEPTIONNEL = 4000;
const MOIS_PROFIL = 6;
const HORIZON_JOURS = 91;

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${eur.format(Math.abs(v))}`;
const dfr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysInMonth = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
const norm = (l: string | null | undefined) =>
  (l ?? "")
    .toUpperCase()
    .replace(/[0-9]+/g, " ")
    .replace(/[^A-Z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 4)
    .join(" ");

export function computeTresorerie(comptes: CompteTreso[], ops: OperationTreso[], today: string, structure: string): Record<string, Metric> {
  const NA = (reason: string): Metric => ({ status: "na", reason });
  const actifs = comptes.filter((c) => c.actif && (!structure || c.structure === structure));
  if (!comptes.length) {
    const r = NA("Aucun compte bancaire connecté : connectez vos banques dans Réglages.");
    return { "treize-semaines": r, "point-bas": r };
  }
  if (!actifs.length) {
    const r = NA(`Aucun compte rattaché à la structure « ${structure} ».`);
    return { "treize-semaines": r, "point-bas": r };
  }
  if (actifs.some((c) => c.solde === null || c.solde === undefined)) {
    const r = NA("Un compte ne communique pas son solde : prévision indisponible.");
    return { "treize-semaines": r, "point-bas": r };
  }
  const ids = new Set(actifs.map((c) => String(c.id)));
  const mine = ops.filter((o) => ids.has(String(o.compte_id)));
  const realises = mine.filter((o) => !o.a_venir);

  // Fenêtre du profil : les 6 derniers mois complets.
  const firstOfMonth = `${today.slice(0, 8)}01`;
  let profilDebut = firstOfMonth;
  for (let i = 0; i < MOIS_PROFIL; i++) profilDebut = `${addDays(profilDebut, -1).slice(0, 8)}01`;
  const fenetre = realises.filter((o) => o.date_op >= profilDebut && o.date_op < firstOfMonth);
  const moisCouverts = new Set(fenetre.map((o) => o.date_op.slice(0, 7))).size;
  if (moisCouverts < 3) {
    const r = NA("Historique bancaire insuffisant (moins de 3 mois complets) pour établir une prévision.");
    return { "treize-semaines": r, "point-bas": r };
  }

  // Libellés récurrents : présents au moins 4 mois sur 6.
  const moisParLibelle = new Map<string, Set<string>>();
  for (const o of fenetre) {
    const k = `${norm(o.libelle)}|${Number(o.montant) >= 0 ? "+" : "-"}`;
    if (!norm(o.libelle)) continue;
    (moisParLibelle.get(k) ?? moisParLibelle.set(k, new Set()).get(k)!).add(o.date_op.slice(0, 7));
  }
  const cle = (o: OperationTreso) => `${norm(o.libelle)}|${Number(o.montant) >= 0 ? "+" : "-"}`;
  const recurrent = (o: OperationTreso) => !!norm(o.libelle) && (moisParLibelle.get(cle(o))?.size ?? 0) >= 4;
  // Grosse opération isolée au sein d'un flux récurrent (ex. une remise carte de 17 000 € quand elles font 300 € d'habitude) :
  // exclue si aucun autre mois ne contient une opération du même flux d'au moins la moitié de ce montant.
  const isolee = (o: OperationTreso) => {
    const v = Math.abs(Number(o.montant));
    if (v < SEUIL_EXCEPTIONNEL) return false;
    const autres = new Set(fenetre.filter((x) => x !== o && cle(x) === cle(o) && x.date_op.slice(0, 7) !== o.date_op.slice(0, 7) && Math.abs(Number(x.montant)) >= v / 2).map((x) => x.date_op.slice(0, 7)));
    return autres.size < 2;
  };
  const exceptionnel = (o: OperationTreso) => Math.abs(Number(o.montant)) >= SEUIL_EXCEPTIONNEL && (!recurrent(o) || isolee(o));

  // Pics saisonniers d'un flux récurrent (ex. chèques de la rentrée, grosse remise carte) :
  // un mois dont le total dépasse 2,5 fois le mois médian de ce flux est ramené au mois médian.
  const totalMois = new Map<string, number>();
  for (const o of fenetre) if (recurrent(o) && !exceptionnel(o)) totalMois.set(`${cle(o)}|${o.date_op.slice(0, 7)}`, (totalMois.get(`${cle(o)}|${o.date_op.slice(0, 7)}`) ?? 0) + Number(o.montant));
  const medianeParCle = new Map<string, number>();
  for (const k of moisParLibelle.keys()) {
    const vals = [...totalMois.entries()].filter(([kk]) => kk.startsWith(`${k}|`)).map(([, v]) => Math.abs(v)).sort((x, y) => x - y);
    if (vals.length) medianeParCle.set(k, vals[Math.floor((vals.length - 1) / 2)]);
  }
  const facteur = (o: OperationTreso) => {
    if (!recurrent(o)) return 1;
    const tot = Math.abs(totalMois.get(`${cle(o)}|${o.date_op.slice(0, 7)}`) ?? 0);
    const med = medianeParCle.get(cle(o)) ?? tot;
    return tot > 2.5 * med && tot - med >= 2000 ? med / tot : 1;
  };

  // Profil jour du mois (1 à 31) : entrées et sorties moyennes.
  const profilIn = new Array(32).fill(0);
  const profilOut = new Array(32).fill(0);
  const exclus: { montant: number; date_op: string; libelle: string }[] = [];
  const pics = new Map<string, { montant: number; date_op: string; libelle: string }>();
  for (const o of fenetre) {
    const v = Number(o.montant);
    if (exceptionnel(o)) {
      exclus.push({ montant: v, date_op: o.date_op, libelle: o.libelle ?? "" });
      continue;
    }
    const f = facteur(o);
    if (f < 1) {
      const k = `${cle(o)}|${o.date_op.slice(0, 7)}`;
      const p = pics.get(k) ?? { montant: 0, date_op: o.date_op, libelle: `pic de ${norm(o.libelle).toLowerCase()}` };
      p.montant += v * (1 - f);
      pics.set(k, p);
    }
    const d = Number(o.date_op.slice(8, 10));
    if (v >= 0) profilIn[d] += (v * f) / moisCouverts;
    else profilOut[d] += (v * f) / moisCouverts;
  }
  exclus.push(...pics.values());

  // Opérations annoncées par la banque.
  const aVenir = mine.filter((o) => o.a_venir);
  const finAnnonces = aVenir.reduce((m, o) => (o.date_op > m ? o.date_op : m), today);

  // Simulation jour par jour.
  const ouverture = actifs.reduce((s, c) => s + Number(c.solde), 0);
  let solde = ouverture;
  let bas = { solde: ouverture, date: today };
  let premierNegatif: string | null = ouverture < 0 ? today : null;
  const semaines: { debut: string; entrees: number; sorties: number; solde: number }[] = [];
  for (let i = 0; i < HORIZON_JOURS; i++) {
    const date = addDays(today, i);
    let entrees = 0;
    let sorties = 0;
    for (const o of aVenir) {
      const quand = o.date_op < today ? today : o.date_op;
      if (quand !== date) continue;
      const v = Number(o.montant);
      if (v >= 0) entrees += v;
      else sorties += v;
    }
    // Flux courants : à partir de demain, et après la dernière date annoncée par la banque.
    if (i > 0 && date > finAnnonces) {
      const d = Number(date.slice(8, 10));
      const last = daysInMonth(date);
      const jours = d === last ? Array.from({ length: 32 - d }, (_, k) => d + k) : [d];
      for (const j of jours) {
        entrees += profilIn[j];
        sorties += profilOut[j];
      }
    }
    solde += entrees + sorties;
    if (solde < bas.solde) bas = { solde, date };
    if (solde < 0 && !premierNegatif) premierNegatif = date;
    const w = Math.floor(i / 7);
    if (!semaines[w]) semaines[w] = { debut: date, entrees: 0, sorties: 0, solde };
    semaines[w].entrees += entrees;
    semaines[w].sorties += sorties;
    semaines[w].solde = solde;
  }

  const methode = [
    `Solde d'ouverture ${eur.format(ouverture)} (banque), puis ${aVenir.length} opération(s) annoncée(s) par la banque.`,
    `Flux courants : moyenne jour par jour des ${moisCouverts} derniers mois complets (salaires, URSSAF, fournisseurs, recettes carte…), y compris la masse salariale actuelle.`,
    ...(exclus.length
      ? [`Non reconduit (ponctuel ou pic saisonnier) : ${exclus
          .sort((a, b) => Math.abs(Number(b.montant)) - Math.abs(Number(a.montant)))
          .slice(0, 4)
          .map((o) => `${signed(Number(o.montant))} le ${dfr(o.date_op)} (${(o.libelle ?? "").slice(0, 28).trim()})`)
          .join(" ; ")}.`]
      : []),
    "Saisonnalité, échéances fiscales annuelles et investissements non encore annoncés par la banque ne sont pas inclus.",
  ];
  const tableau = semaines.map((s) => `Semaine du ${dfr(s.debut)} : entrées ${eur.format(s.entrees)}, sorties ${eur.format(-s.sorties)}, solde ${eur.format(s.solde)}`);
  const fin = semaines[semaines.length - 1];
  return {
    "treize-semaines": {
      status: "estimate",
      value: fin.solde,
      unit: "€",
      display: eur.format(fin.solde),
      periode: `Fin de la semaine du ${dfr(fin.debut)}`,
      lines: [...tableau, ...methode],
    },
    "point-bas": {
      status: "estimate",
      value: bas.solde,
      unit: "€ / date",
      display: `${eur.format(bas.solde)} · ${dfr(bas.date)}`,
      periode: "13 prochaines semaines",
      meta: { premierNegatif, plusBas: Math.round(bas.solde), datePlusBas: bas.date },
      lines: [
        bas.solde < 0
          ? `Le solde passerait sous zéro : plus bas prévu ${eur.format(bas.solde)} le ${dfr(bas.date)}.`
          : `Plus bas prévu ${eur.format(bas.solde)} le ${dfr(bas.date)}.`,
        ...methode,
      ],
    },
  };
}

export interface AlerteTresorerie {
  structure: string;
  premierNegatif: string; // AAAA-MM-JJ
  plusBas: number;
  datePlusBas: string;
}
/** Comptes (par structure) dont le solde prévu passe sous zéro dans les 13 semaines. */
export function alertesTresorerie(comptes: CompteTreso[], ops: OperationTreso[], today: string): AlerteTresorerie[] {
  const structures = [...new Set(comptes.filter((c) => c.actif).map((c) => c.structure || ""))];
  const out: AlerteTresorerie[] = [];
  for (const s of structures) {
    const m = computeTresorerie(comptes.filter((c) => (c.structure || "") === s), ops, today, "");
    const bas = m["point-bas"];
    if (bas.status === "na" || !bas.meta?.premierNegatif) continue;
    out.push({ structure: s || "Compte sans structure", premierNegatif: String(bas.meta.premierNegatif), plusBas: Number(bas.meta.plusBas), datePlusBas: String(bas.meta.datePlusBas) });
  }
  return out.sort((a, b) => a.premierNegatif.localeCompare(b.premierNegatif));
}
