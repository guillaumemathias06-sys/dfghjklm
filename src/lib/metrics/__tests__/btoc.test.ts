import { describe, it, expect } from "vitest";
import { computeBtoc, type BookingBtoc, type ParticipantRow } from "../btoc";

const bk = (id: string, date: string, type = "REGULAR_BOOKING", price = 40, extra: Partial<BookingBtoc> = {}): BookingBtoc => ({
  booking_id: id, resource_id: "c1", sport_id: "PADEL", booking_type: type, start_at: `${date}T18:00:00Z`, end_at: `${date}T19:30:00Z`, price_amount: price, price_currency: "EUR", is_canceled: false, origin: "APP_IOS", ...extra,
});
const own = (booking_id: string, joueur: string): ParticipantRow => ({ booking_id, joueur, proprietaire: true, type: "CUSTOMER" });
const par = (booking_id: string, joueur: string): ParticipantRow => ({ booking_id, joueur, proprietaire: false, type: "CUSTOMER" });

// Historique depuis le 15/09 ; rodage jusqu'au 15/10.
const bookings = [
  bk("b0", "2026-09-15"), // A, client existant (avant le 15/10)
  bk("b1", "2026-10-20"), // B, nouveau
  bk("b2", "2026-10-25"), // C, nouveau
  bk("b3", "2026-11-05"), // B revient (16 jours après)
  bk("b4", "2026-11-10", "PRIVATE_CLASS", 30, { origin: "MANAGER" }), // D nouveau via un cours, sans titulaire : 2 joueurs (D, A)
  bk("b5", "2026-11-12", "REGULAR_BOOKING", 40, { is_canceled: true }),
  bk("b6", "2026-11-12", "REGULAR_BOOKING", 40), // aucun joueur : non rattachée
];
const participants = [own("b0", "A"), own("b1", "B"), own("b2", "C"), own("b3", "B"), par("b4", "D"), par("b4", "A"), own("b5", "E"), { booking_id: "b6", joueur: "G1", proprietaire: false, type: "GUEST" }];

describe("computeBtoc", () => {
  const m = computeBtoc(bookings, participants, { debut: "2026-11-01", fin: "2026-11-29", sport: null }, "2026-11-29") as Record<string, { status: string; value: number; display: string }>;
  it("compte les nouveaux clients après la période de rodage", () => {
    expect(m["c-nouveaux"]).toMatchObject({ status: "ok", value: 1 }); // D
    expect(m["c-premier-produit"].display).toContain("Cours");
    expect(m["c-canal"].display).toContain("Accueil");
  });
  it("calcule le retour à 30 jours sur la période décalée", () => {
    // Groupe : nouveaux du 02/10 au 29/10, observables 30 jours → B et C ; B revient.
    expect(m["c-retour30"]).toMatchObject({ status: "ok", value: 50 });
    expect(m["c-retour90"].status).toBe("na");
  });
  it("calcule achats, panier et couverture", () => {
    expect(m["c-commandes"]).toMatchObject({ value: 3 }); // B (b3), D et A (b4 partagé)
    expect(m["c-panier"].value).toBeCloseTo((40 + 15 + 15) / 3);
    // 230 € de réservations payantes, dont 40 € (b6) avec seulement un invité, non identifiable.
    expect(m["c-couverture"].value).toBeCloseTo((190 / 230) * 100);
  });
});

describe("clients inactifs", () => {
  it("compte les clients location sans réservation depuis le seuil, réservations à venir comprises", () => {
    const bks = [bk("x1", "2026-09-20"), bk("x2", "2026-09-21"), bk("x3", "2026-10-01"), bk("x4", "2026-12-10"), bk("x5", "2026-11-20")];
    const ps = [own("x1", "A"), own("x2", "B"), own("x3", "C"), own("x4", "B"), own("x5", "C")];
    // fin 01/12, seuil 45 j → limite 17/10. A : dernière location 20/09 → inactif. B : réservation à venir le 10/12. C : 20/11.
    const m = computeBtoc(bks, ps, { debut: "2026-11-01", fin: "2026-12-01", sport: null }, "2026-12-01", 45) as Record<string, { value: number; status: string }>;
    expect(m["c-inactifs"]).toMatchObject({ status: "estimate", value: 1 });
  });
});
