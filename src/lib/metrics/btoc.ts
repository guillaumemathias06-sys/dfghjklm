/**
 * Fiches BtoC à partir des joueurs Playtomic (identifiants pseudonymes).
 *
 * Définitions (affichées sur les fiches) :
 * - Achat : une réservation non annulée et payante. S'il y a un titulaire, c'est un achat du titulaire au prix total ;
 *   sinon (partie ouverte, cours, tournoi) chaque joueur inscrit fait un achat, au prix divisé par le nombre de joueurs.
 * - Date d'achat : date de jeu (Playtomic ne fournit pas la date de réservation).
 * - Client nouveau : premier achat connu dans la période. L'historique Playtomic ne remonte qu'à 3 mois : les clients vus
 *   pendant les 30 premiers jours d'historique sont considérés comme des clients déjà existants.
 * - BtoB : Playtomic ne distingue pas les entreprises ; toutes les réservations sont traitées comme BtoC.
 * - Invités (GUEST) ajoutés à l'accueil : identifiant non stable d'une réservation à l'autre, exclus des fiches clients.
 */
import { canonicalSport, LOCATION_TYPES, type BookingRow, type Metric, type Sport } from "./terrains";

export interface ParticipantRow {
  booking_id: string;
  joueur: string;
  proprietaire: boolean;
  type: string | null;
}
export interface BookingBtoc extends BookingRow {
  origin?: string | null;
}

const COURS = new Set(["PRIVATE_CLASS", "COURSE_CLASS", "PUBLIC_CLASS"]);
const produit = (t: string | null) => (LOCATION_TYPES.has(t ?? "") ? "Location de terrain" : COURS.has(t ?? "") ? "Cours" : t === "TOURNAMENT" ? "Tournoi ou animation" : "Autre");
const canal = (o: string | null | undefined) => {
  const v = (o ?? "").toUpperCase();
  if (v.startsWith("APP")) return "Application Playtomic";
  if (v.startsWith("WEB")) return "Site Playtomic";
  if (v === "MANAGER" || v === "PLAYTOMIC_MANAGER") return "Accueil (Playtomic Manager)";
  if (v === "RECURRING_MATCH_CONFIGURATION") return "Réservation récurrente";
  return "Autre ou inconnu";
};
const nf0 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const eur = (v: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(v);
const pct = (a: number, b: number) => `${nf1.format((a / b) * 100)} %`;
const dfr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
function addDays(date: string, n: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

interface Achat {
  joueur: string;
  date: string;
  montant: number;
  produit: string;
  canal: string;
}

export function computeBtoc(bookings: BookingBtoc[], participants: ParticipantRow[], scope: { debut: string; fin: string; sport: Sport | null }, today: string, seuil = 45): Record<string, Metric> {
  const NA = (reason: string): Metric => ({ status: "na", reason });
  const out: Record<string, Metric> = {};
  const fixed: Record<string, string> = {
    "c-demandes": "Demandes entrantes non reliées (formulaires, appels, messages) : à relier.",
    "c-reponse": "Délais de réponse non relevés : à relier.",
    "c-conversion": "Demandes non reliées : la conversion n'est pas calculable.",
    "c-cac": "Dépenses d'acquisition par canal non reliées : à relier.",
    "c-origine": "Playtomic n'indique pas comment le client a découvert le club : à recueillir (question à l'accueil ou au premier achat).",
    "c-visites": "Les présences réelles ne sont pas relevées : une inscription à une réservation ne prouve pas la présence.",
    "c-delai-visites": "Les présences réelles ne sont pas relevées : délai entre visites non calculable.",
    "c-perte": "Motifs de perte non recueillis : à relier (relances, non-renouvellements).",
    "c-renouvellement": "Abonnements et échéances non reliés : à relier.",
    "c-ca12": "Il faut 12 mois d'historique client complet : l'historique Playtomic commence il y a 3 mois.",
    "c-marge12": "Coûts directs par client non reliés, et 12 mois d'historique nécessaires.",
    "c-ltv": "À calculer après la valeur réellement observée sur 12 mois.",
  };
  for (const [k, v] of Object.entries(fixed)) out[k] = NA(v);
  const ids = ["c-inactifs", "c-nouveaux", "c-retour30", "c-retour90", "c-premier-produit", "c-canal", "c-actifs", "c-commandes", "c-panier", "c-ca-client", "c-frequence", "c-couverture", "c-passerelles"];
  if (!participants.length) {
    for (const k of ids) out[k] = NA("Joueurs Playtomic pas encore synchronisés : lancez une synchronisation Playtomic.");
    return out;
  }

  // Achats par client.
  const parBooking = new Map<string, ParticipantRow[]>();
  for (const p of participants) (parBooking.get(p.booking_id) ?? parBooking.set(p.booking_id, []).get(p.booking_id)!).push(p);
  const achats: Achat[] = [];
  let caTotal = 0;
  let caRattache = 0;
  let histDebut: string | null = null;
  for (const b of bookings) {
    if (b.is_canceled || !b.start_at) continue;
    if (scope.sport && canonicalSport(b.sport_id) !== scope.sport) continue;
    const date = b.start_at.slice(0, 10);
    if (!histDebut || date < histDebut) histDebut = date;
    const prix = Number(b.price_amount ?? 0);
    if (!(prix > 0)) continue;
    caTotal += prix;
    const ps = parBooking.get(b.booking_id) ?? [];
    const owner = ps.find((p) => p.proprietaire);
    // Les invités ajoutés à l'accueil (GUEST) n'ont pas d'identifiant stable : ils ne sont pas des clients identifiables.
    const parts = owner ? [owner] : ps;
    const acheteurs = parts.filter((p) => p.type !== "GUEST");
    if (!acheteurs.length) continue;
    for (const a of acheteurs) {
      const part = prix / parts.length;
      caRattache += part;
      achats.push({ joueur: a.joueur, date, montant: part, produit: produit(b.booking_type), canal: canal(b.origin) });
    }
  }
  if (!histDebut || !achats.length) {
    for (const k of ids) out[k] = NA("Aucun achat rattaché à un joueur sur ce périmètre.");
    return out;
  }
  const rodage = addDays(histDebut, 30);
  const histLine = `Historique Playtomic disponible depuis le ${dfr(histDebut)} ; les clients vus avant le ${dfr(rodage)} sont considérés comme déjà clients.`;
  const hypo = "Playtomic ne distingue pas les entreprises : toutes les réservations sont comptées en BtoC. Seuls les joueurs avec un compte Playtomic sont des clients identifiables (les invités ajoutés à l'accueil sont exclus).";

  const parClient = new Map<string, Achat[]>();
  for (const a of [...achats].sort((x, y) => x.date.localeCompare(y.date))) (parClient.get(a.joueur) ?? parClient.set(a.joueur, []).get(a.joueur)!).push(a);
  const premier = new Map<string, Achat>();
  for (const [j, l] of parClient) premier.set(j, l[0]);
  const nouveauxEntre = (d: string, f: string) => [...premier.entries()].filter(([, a]) => a.date >= d && a.date < f && a.date >= rodage).map(([j]) => j);

  // Nouveaux clients payants.
  const nouveaux = nouveauxEntre(scope.debut, scope.fin);
  out["c-nouveaux"] =
    scope.fin <= rodage
      ? NA(`Période antérieure au ${dfr(rodage)} : impossible de distinguer les nouveaux clients des anciens avec 3 mois d'historique.`)
      : { status: scope.debut < rodage ? "estimate" : "ok", value: nouveaux.length, unit: "nombre", display: nf0.format(nouveaux.length), lines: [`Clients dont le premier achat connu tombe dans la période.`, histLine, hypo] };

  // Premier produit et canal du premier achat.
  const repartition = (cle: (a: Achat) => string) => {
    const m = new Map<string, number>();
    for (const j of nouveaux) m.set(cle(premier.get(j)!), (m.get(cle(premier.get(j)!)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  if (!nouveaux.length) {
    out["c-premier-produit"] = NA("Aucun nouveau client sur la période.");
    out["c-canal"] = NA("Aucun nouveau client sur la période.");
  } else {
    const rp = repartition((a) => a.produit);
    out["c-premier-produit"] = { status: "ok", value: rp[0][1], unit: "nombre / %", display: `${rp[0][0]} · ${pct(rp[0][1], nouveaux.length)}`, lines: [...rp.map(([k, v]) => `${k} : ${v} (${pct(v, nouveaux.length)})`), "Achats simultanés : le produit retenu est celui de la première réservation de la journée.", histLine] };
    const rc = repartition((a) => a.canal);
    out["c-canal"] = { status: "ok", value: rc[0][1], unit: "nombre / %", display: `${rc[0][0]} · ${pct(rc[0][1], nouveaux.length)}`, lines: [...rc.map(([k, v]) => `${k} : ${v} (${pct(v, nouveaux.length)})`), "Canal = outil utilisé pour créer la première réservation (et non l'origine de découverte).", histLine] };
  }

  // Deuxième achat dans les 30 / 90 jours : groupe des nouveaux clients observables sur toute la fenêtre.
  const retour = (jours: number): Metric => {
    const d = addDays(scope.debut, -jours);
    const f = addDays(scope.fin, -jours);
    const groupe = nouveauxEntre(d, f).filter((j) => addDays(premier.get(j)!.date, jours) <= today);
    if (!groupe.length) return NA(`Aucun nouveau client observable ${jours} jours : il faut des premiers achats entre le ${dfr(d)} et le ${dfr(addDays(f, -1))}, après le ${dfr(rodage)}.`);
    const revenus = groupe.filter((j) => {
      const p = premier.get(j)!;
      const limite = addDays(p.date, jours);
      return parClient.get(j)!.some((a) => a !== p && a.date > p.date && a.date <= limite);
    });
    return {
      status: "ok",
      value: (revenus.length / groupe.length) * 100,
      unit: "%",
      display: pct(revenus.length, groupe.length),
      lines: [`${revenus.length} client(s) sur ${groupe.length} ont racheté dans les ${jours} jours suivant leur premier achat.`, `Groupe : nouveaux clients du ${dfr(d)} au ${dfr(addDays(f, -1))} (période décalée de ${jours} jours pour que chacun soit observable).`, histLine, hypo],
    };
  };
  out["c-retour30"] = retour(30);
  out["c-retour90"] = retour(90);

  // Activité de la période.
  const dansPeriode = achats.filter((a) => a.date >= scope.debut && a.date < scope.fin);
  const acheteurs = new Set(dansPeriode.map((a) => a.joueur));
  const ca = dansPeriode.reduce((s, a) => s + a.montant, 0);
  if (!dansPeriode.length) {
    for (const k of ["c-commandes", "c-panier", "c-ca-client", "c-frequence"]) out[k] = NA("Aucun achat rattaché à un joueur sur la période.");
  } else {
    const prixLine = "Prix Playtomic des réservations, réparti entre les joueurs quand il n'y a pas de titulaire ; ce n'est pas le CA comptable net.";
    out["c-commandes"] = { status: "ok", value: dansPeriode.length, unit: "nombre", display: nf0.format(dansPeriode.length), lines: ["Achats rattachés à un joueur (réservations non annulées et payantes).", hypo] };
    out["c-panier"] = { status: "estimate", value: ca / dansPeriode.length, unit: "€/achat", display: eur(ca / dansPeriode.length), lines: [`${eur(ca)} ÷ ${dansPeriode.length} achats.`, prixLine, hypo] };
    out["c-ca-client"] = { status: "estimate", value: ca / acheteurs.size, unit: "€/client", display: eur(ca / acheteurs.size), lines: [`${eur(ca)} ÷ ${acheteurs.size} clients acheteurs.`, prixLine, hypo] };
    out["c-frequence"] = { status: "ok", value: dansPeriode.length / acheteurs.size, unit: "achats/client", display: nf1.format(dansPeriode.length / acheteurs.size), lines: [`${dansPeriode.length} achats ÷ ${acheteurs.size} clients acheteurs.`, hypo] };
  }

  // Clients actifs à 30 et 90 jours (fin de période).
  const actifs = (jours: number) => new Set(achats.filter((a) => a.date >= addDays(scope.fin, -jours) && a.date < scope.fin).map((a) => a.joueur)).size;
  const a30 = actifs(30);
  const a90complet = addDays(scope.fin, -90) >= histDebut;
  out["c-actifs"] = {
    status: "ok",
    value: a30,
    unit: "nombre",
    display: nf0.format(a30),
    lines: [`Clients ayant acheté au moins une fois dans les 30 jours avant le ${dfr(addDays(scope.fin, -1))} : ${a30}.`, a90complet ? `Sur 90 jours : ${actifs(90)}.` : `Sur 90 jours : indisponible, l'historique ne couvre pas encore 90 jours avant cette date.`],
  };

  // Part des ventes rattachables à un client.
  out["c-couverture"] = caTotal > 0
    ? { status: "ok", value: (caRattache / caTotal) * 100, unit: "%", display: pct(caRattache, caTotal), lines: [`${eur(caRattache)} rattachés à un joueur ÷ ${eur(caTotal)} de réservations payantes (tout l'historique, périmètre sport).`, "Non rattachées : réservations sans joueur renseigné, et parts des invités ajoutés à l'accueil (sans compte Playtomic, donc non identifiables d'une visite à l'autre)."] }
    : NA("Aucune réservation payante.");

  // Passerelles : un nouveau client qui achète un autre produit dans les 30 jours.
  const d30 = addDays(scope.debut, -30);
  const f30 = addDays(scope.fin, -30);
  const groupeP = nouveauxEntre(d30, f30).filter((j) => addDays(premier.get(j)!.date, 30) <= today);
  if (!groupeP.length) out["c-passerelles"] = NA("Aucun nouveau client observable 30 jours sur la période décalée.");
  else {
    const passes = groupeP.filter((j) => {
      const p = premier.get(j)!;
      return parClient.get(j)!.some((a) => a.produit !== p.produit && a.date <= addDays(p.date, 30));
    });
    out["c-passerelles"] = { status: "ok", value: (passes.length / groupeP.length) * 100, unit: "%", display: pct(passes.length, groupeP.length), lines: [`${passes.length} sur ${groupeP.length} nouveaux clients ont acheté un autre produit (location, cours, tournoi) dans les 30 jours.`, histLine] };
  }
  // Clients devenus inactifs : clients « location » sans aucune réservation (passée ou à venir) depuis le seuil.
  const limite = addDays(scope.fin, -seuil);
  const loc = new Map<string, Achat[]>();
  for (const [j, l] of parClient) {
    const ls = l.filter((a) => a.produit === "Location de terrain" && a.date < scope.fin);
    if (ls.length) loc.set(j, ls);
  }
  // Base à surveiller : clients ayant loué au moins une fois, connus depuis plus longtemps que le seuil.
  const base = [...loc.entries()].filter(([, ls]) => ls[0].date < limite);
  if (limite <= histDebut || !base.length) out["c-inactifs"] = NA(`Historique trop court : il faut des clients connus depuis plus de ${seuil} jours (historique depuis le ${dfr(histDebut)}).`);
  else {
    const inactifs = base.filter(([j]) => !parClient.get(j)!.some((a) => a.date >= limite));
    out["c-inactifs"] = {
      status: "estimate",
      value: inactifs.length,
      unit: "nombre / %",
      display: `${nf0.format(inactifs.length)} · ${pct(inactifs.length, base.length)}`,
      lines: [
        `${inactifs.length} client(s) sur ${base.length} ayant déjà loué un terrain n'ont plus rien réservé depuis le ${dfr(limite)} (seuil ${seuil} jours, réglable dans Réglages), réservations à venir comprises.`,
        "Inactivité présumée et non perte déclarée : motif inconnu tant que le client n'a pas été relancé.",
        histLine,
      ],
    };
  }
  return out;
}
