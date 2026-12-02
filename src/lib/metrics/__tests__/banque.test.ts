import { describe, it, expect } from "vitest";
import { computeBanque, type CompteRow, type OperationRow } from "../banque";

const c = (id: number, structure: string, solde: number | null): CompteRow => ({ id, nom: `Compte ${id}`, banque: "Banque", structure, solde, a_venir: null, actif: true, etat: null, synchro_le: "2026-11-28T05:00:00Z" });
const o = (compte_id: number, date_op: string, montant: number, extra: Partial<OperationRow> = {}): OperationRow => ({ compte_id, date_op, montant, a_venir: false, virement_interne: false, ...extra });

describe("computeBanque", () => {
  const comptes = [c(1, "Association", 10000), c(2, "Société", 5000)];
  const ops = [o(1, "2026-11-10", 3000), o(1, "2026-11-12", -1200), o(2, "2026-11-12", 800), o(1, "2026-11-15", -500, { virement_interne: true }), o(2, "2026-11-15", 500, { virement_interne: true }), o(2, "2026-12-01", 2000, { a_venir: true }), o(1, "2026-10-01", 999)];
  it("additionne soldes et mouvements, sans virements internes ni opérations à venir", () => {
    const m = computeBanque(comptes, ops, { debut: "2026-11-01", fin: "2026-11-28", structure: "" });
    expect(m.solde).toMatchObject({ status: "ok", value: 15000 });
    expect(m.encaissements).toMatchObject({ value: 3000 - 1200 + 800 });
  });
  it("filtre par structure", () => {
    const m = computeBanque(comptes, ops, { debut: "2026-11-01", fin: "2026-11-28", structure: "Société" });
    expect(m.solde).toMatchObject({ value: 5000 });
    expect(m.encaissements).toMatchObject({ value: 800 });
  });
  it("est indisponible sans compte ou sans solde", () => {
    expect(computeBanque([], [], { debut: "2026-11-01", fin: "2026-11-28", structure: "" }).solde.status).toBe("na");
    expect(computeBanque([c(3, "", null)], [], { debut: "2026-11-01", fin: "2026-11-28", structure: "" }).solde.status).toBe("na");
  });
});

import { computeSnack } from "../banque";
describe("computeSnack", () => {
  it("additionne remises carte et espèces du compte Snack, sans les virements", () => {
    const comptes = [c(1, "Association", 100), c(3, "Snack", 10)];
    const ops = [
      { compte_id: 3, date_op: "2026-11-03", montant: 250, a_venir: false, virement_interne: false, libelle: "REM. CARTE OU EUROCHQ D 0311" },
      { compte_id: 3, date_op: "2026-11-04", montant: 120, a_venir: false, virement_interne: false, libelle: "VRST ESPECES AUTOMATE" },
      { compte_id: 3, date_op: "2026-11-05", montant: 650, a_venir: false, virement_interne: false, libelle: "INST RECU" },
      { compte_id: 3, date_op: "2026-11-12", montant: 1512, a_venir: false, virement_interne: false, libelle: "BORDEREAU 0312 /NOPT/NB CHQ" },
      { compte_id: 3, date_op: "2026-11-06", montant: -300, a_venir: false, virement_interne: false, libelle: "RELAIS D OR" },
      { compte_id: 1, date_op: "2026-11-06", montant: 999, a_venir: false, virement_interne: false, libelle: "REM. CARTE" },
    ];
    const m = computeSnack(comptes, ops, { debut: "2026-11-01", fin: "2026-12-01" });
    expect(m["s-ca"]).toMatchObject({ status: "estimate", value: 370 + 1512 });
    expect(m["s-tickets"].status).toBe("na");
    expect(computeSnack([c(1, "Association", 1)], ops, { debut: "2026-11-01", fin: "2026-12-01" })["s-ca"].status).toBe("na");
  });
});
