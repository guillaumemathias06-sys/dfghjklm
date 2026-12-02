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
    // Profil du 17 = 1 000 € par mois (et non 3 000 €) : 3 occurrences (17/12, 17/01, 17/02).
    expect(r["treize-semaines"].value).toBe(10000 + 3 * 1000);
    expect(r["treize-semaines"].lines.some((l) => l.includes("pic de bordereau chq"))).toBe(true);
  });
});
