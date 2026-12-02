import { describe, it, expect } from "vitest";
import { computeTresorerie, type OperationTreso } from "../tresorerie";

const comptes = [{ id: 1, structure: "Association", solde: 10000, actif: true }];
// 6 mois complets (juin à novembre) : salaires −3 000 € le 1er, recettes +200 € le 10 ; un prêt ponctuel de 30 000 €.
const ops: OperationTreso[] = [];
for (const m of ["06", "07", "08", "09", "10", "11"]) {
  ops.push({ compte_id: 1, date_op: `2026-${m}-01`, montant: -3000, a_venir: false, libelle: "INST EMIS" });
  ops.push({ compte_id: 1, date_op: `2026-${m}-10`, montant: 200, a_venir: false, libelle: "REM CARTE" });
}
ops.push({ compte_id: 1, date_op: "2026-07-15", montant: 30000, a_venir: false, libelle: "MISE A DISPOSITION PRET" });
ops.push({ compte_id: 1, date_op: "2026-12-04", montant: -500, a_venir: true, libelle: "FOURNISSEUR" });

describe("computeTresorerie", () => {
  it("projette solde, opérations annoncées et profil mensuel, sans le ponctuel", () => {
    const m = computeTresorerie(comptes, ops, "2026-12-02", "");
    const fin = m["treize-semaines"] as { value: number; lines: string[] };
    // 91 jours depuis le 02/12 : 1er janvier, 1er février, 1er mars ; 10 décembre, 10 janvier, 10 février.
    expect(fin.value).toBe(10000 - 500 - 3 * 3000 + 3 * 200);
    expect(fin.lines.some((l) => l.includes("Non reconduit"))).toBe(true);
    const bas = m["point-bas"] as { value: number; display: string };
    expect(bas.value).toBe(10000 - 500 - 3 * 3000 + 3 * 200);
    expect(bas.display).toContain("01/03");
  });
  it("reste indisponible sans historique", () => {
    expect(computeTresorerie(comptes, [], "2026-12-02", "")["point-bas"].status).toBe("na");
    expect(computeTresorerie([], [], "2026-12-02", "")["point-bas"].status).toBe("na");
  });
});

describe("pics saisonniers", () => {
  it("ramène un mois exceptionnel d'un flux récurrent au mois médian", () => {
    const o: OperationTreso[] = [];
    for (const m of ["06", "07", "08", "09", "10", "11"]) o.push({ compte_id: 1, date_op: `2026-${m}-17`, montant: m === "09" ? 13000 : 1000, a_venir: false, libelle: "BORDEREAU CHQ" });
    const r = computeTresorerie(comptes, o, "2026-12-02", "") as Record<string, { value: number; lines: string[] }>;
    // Le dépôt isolé de 13 000 € n'est pas reconduit : profil du 17 = 5 000 € / 6 mois, 3 occurrences (17/12, 17/01, 17/02).
    expect(r["treize-semaines"].value).toBeCloseTo(10000 + (3 * 5000) / 6);
    expect(r["treize-semaines"].lines.some((l) => /13\s000/u.test(l))).toBe(true);
  });
});

describe("opération isolée dans un flux récurrent", () => {
  it("écarte une remise carte exceptionnelle mais garde des salaires mensuels élevés", () => {
    const o: OperationTreso[] = [];
    for (const m of ["06", "07", "08", "09", "10", "11"]) {
      for (const d of ["05", "12", "26"]) o.push({ compte_id: 1, date_op: `2026-${m}-${d}`, montant: 300, a_venir: false, libelle: "REM CARTE" });
      o.push({ compte_id: 1, date_op: `2026-${m}-01`, montant: -9000, a_venir: false, libelle: "INST EMIS" });
      o.push({ compte_id: 1, date_op: `2026-${m}-15`, montant: -200, a_venir: false, libelle: "INST EMIS" });
    }
    o.push({ compte_id: 1, date_op: "2026-11-20", montant: 17000, a_venir: false, libelle: "REM CARTE" });
    const r = computeTresorerie(comptes, o, "2026-12-02", "") as Record<string, { value: number; lines: string[] }>;
    // Du 03/12 au 02/03 : 3 fois le 1er (−9 000), 3 fois le 15 (−200), 3×3 remises de 300 €.
    expect(r["treize-semaines"].value).toBe(10000 - 27000 - 600 + 2700);
    expect(r["treize-semaines"].lines.some((l) => /\+17\s000/u.test(l))).toBe(true);
  });
});

describe("alertesTresorerie", () => {
  it("signale la structure qui passe sous zéro, avec la première date et le plus bas", async () => {
    const { alertesTresorerie } = await import("../tresorerie");
    const cs = [{ id: 1, structure: "Société", solde: 500, actif: true }, { id: 2, structure: "Association", solde: 50000, actif: true }];
    const o: OperationTreso[] = [];
    for (const m of ["06", "07", "08", "09", "10", "11"]) {
      o.push({ compte_id: 1, date_op: `2026-${m}-05`, montant: -1000, a_venir: false, libelle: "URSSAF" });
      o.push({ compte_id: 2, date_op: `2026-${m}-05`, montant: -1000, a_venir: false, libelle: "URSSAF" });
    }
    const a = alertesTresorerie(cs, o, "2026-12-02");
    expect(a).toEqual([{ structure: "Société", premierNegatif: "2026-12-05", plusBas: -2500, datePlusBas: "2027-02-05" }]);
  });
});
