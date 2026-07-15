# -*- coding: utf-8 -*-
"""Tests de recette de viager_core (spec §6).

Valeurs de référence : barème actuariel reconstruit du nb08 (pipeline
consolidé du 06/07/2026) et exemple maquette (Nantes, femme 78 ans).
Exécution :  python test_viager_core.py  (depuis mvp/, T2.xlsx dans ../data/)
"""
from pathlib import Path
import numpy as np

import viager_core as vc

DATA = Path(__file__).parent.parent / "data"
OK, KO = 0, 0


def check(nom, condition, detail=""):
    global OK, KO
    if condition:
        OK += 1
        print(f"  PASS  {nom} {detail}")
    else:
        KO += 1
        print(f"  FAIL  {nom} {detail}")


print("Chargement des tables T2...")
tables = vc.Tables(DATA / "T2.xlsx")

# ── 1. Facteurs d'annuité vs barème nb08 (tolérance 0,03) ──────────────────
print("\n[1] Facteurs d'annuité (barème nb08, taux 4 %)")
for age, sexe, attendu in [(75, "F", 10.715), (65, "F", 14.648), (70, "F", 12.730),
                           (80, "F", 8.575), (75, "H", 9.301), (80, "H", 7.293),
                           (85, "H", 5.250)]:
    fa = vc.facteur_annuite(tables.survie(age, sexe), 0.04)
    check(f"fa({age},{sexe})", abs(fa - attendu) < 0.03, f"= {fa:.3f} (attendu {attendu})")

# ── 2. Survie jointe et réversion ───────────────────────────────────────────
print("\n[2] Deux têtes")
p1, p2 = tables.survie(78, "F"), tables.survie(80, "H")
pj = vc.survie_jointe(p1, p2)
check("p_joint >= max(p1,p2)", bool(np.all(pj >= np.maximum(p1, p2) - 1e-12)))
fa1, fa2 = vc.facteur_annuite(p1, 0.04), vc.facteur_annuite(p2, 0.04)
faj = vc.facteur_annuite(pj, 0.04)
check("fa_joint > max(fa1,fa2)", faj > max(fa1, fa2), f"= {faj:.3f} vs {max(fa1,fa2):.3f}")
fa_rev60 = vc.fa_reversion(p1, p2, 0.04, 0.60)
check("fa(rev 60%) entre fa_deux_vivants et fa_joint",
      vc.facteur_annuite(p1 * p2, 0.04) < fa_rev60 < faj, f"= {fa_rev60:.3f}")
check("fa(rev 100%) == fa_joint", abs(vc.fa_reversion(p1, p2, 0.04, 1.0) - faj) < 1e-9)

# ── 3. Annuité certaine ─────────────────────────────────────────────────────
print("\n[3] Annuité certaine")
a10 = vc.annuite_certaine(10, 0.04)
check("a_10 à 4 %", abs(a10 - 8.1109) < 0.001, f"= {a10:.4f} (attendu 8.1109)")

# ── 4. Exemple maquette : Nantes, femme 78 ans, occupé ─────────────────────
print("\n[4] Exemple maquette (femme 78, VV 250k, bouquet 60k, rente 800 €/mois)")
bien = vc.Bien(vv_libre=250_000, vv_basse=225_000, vv_haute=278_000,
               loyer_annuel=250_000 * vc.rendement_bande(4032) * 0,  # recalculé ci-dessous
               source_vv="dvf", n_transactions=1240, tension_zone="B1")
# loyer via bande : prix_m2 = 250000/62 ≈ 4032 →  bande 3500-5500 → 3,8 %
bien.loyer_annuel = 250_000 * vc.rendement_bande(250_000 / 62)
res = vc.analyser(tables, bien, type_viager="occupe", bouquet=60_000,
                  rente_mensuelle=800, tetes=[(78, "F")],
                  distribution_primes=list(np.random.default_rng(1).normal(-0.5, 0.4, 127)))
esp = res["survie"]["esperances_individuelles"][0]
check("espérance(78,F) ≈ 12 ans", 11 <= esp <= 13.5, f"= {esp:.1f}")
check("VV occupée < VV libre", res["valeurs"]["vv_ref"] < 250_000,
      f"= {res['valeurs']['vv_ref']:,.0f} (DUH {res['valeurs']['duh']:,.0f})")
Tb = res["bascule"]["T_bascule"]
# borne réévaluée 15/07/2026 : les frais d'acquisition (8 % de la VV occupée,
# intégrés au coût par le moteur) font partir la courbe plus haut, la bascule
# arrive donc plus tôt que dans la borne historique 13-16 (écrite avant frais)
check("bascule ≈ 10-14 ans (frais d'acquisition inclus)",
      Tb is not None and 10 <= Tb <= 14, f"= {Tb}")
pb = res["bascule"]["prob_occupation_a_bascule"]
check("P(durée atteint la bascule) ∈ [0,3 ; 0,7]", 0.30 <= pb <= 0.70, f"= {pb:.2f}")
check("cohérence MC : P(coût>VV_ref) == P(durée >= T_bascule) (±2 pts)",
      abs(res["monte_carlo"]["prob_cout_depasse_vv_ref"] - pb) < 0.02,
      f"MC={res['monte_carlo']['prob_cout_depasse_vv_ref']:.2f} vs bascule={pb:.2f}")
t50 = res["tri"]["p50"]
check("TRI P50 ∈ [1,5 % ; 5,5 %]", 0.015 <= t50 <= 0.055, f"= {t50:.3f}")
check("TRI P10 > TRI P50 > TRI P90",
      res["tri"]["p10"] > t50 > res["tri"]["p90"],
      f"({res['tri']['p10']:.3f} > {t50:.3f} > {res['tri']['p90']:.3f})")
check("score dans [0,100]", 0 <= res["score"]["valeur"] <= 100,
      f"= {res['score']['valeur']} ({res['score']['verdict']})")
codes = {a["code"] for a in res["alertes"]}
check("alertes systématiques A3+A5 présentes", {"A3", "A5"} <= codes, str(sorted(codes)))
check("A4 présente (taxe foncière inconnue)", "A4" in codes)

# ── 5. Viager libre : VV_ref = VV_libre, pas de DUH ─────────────────────────
print("\n[5] Viager libre")
res_l = vc.analyser(tables, bien, type_viager="libre", bouquet=100_000,
                    rente_mensuelle=900, tetes=[(78, "F")])
check("DUH = 0", res_l["valeurs"]["duh"] == 0.0)
check("VV_ref = VV_libre", res_l["valeurs"]["vv_ref"] == 250_000)

# ── 6. Viager à terme : coût certain ────────────────────────────────────────
print("\n[6] Viager à terme (15 ans)")
res_t = vc.analyser(tables, bien, type_viager="a_terme", bouquet=60_000,
                    rente_mensuelle=800, tetes=[(78, "F")], duree_terme=15)
mc_t = res_t["monte_carlo"]
# valeur attendue corrigée 15/07/2026 : le moteur intègre les frais
# d'acquisition (8 % de la valeur transmise) au coût ; l'attendu historique
# les omettait (test écrit avant leur intégration)
frais_t = res_t["valeurs"]["frais_acquisition"]
check("frais d'acquisition = 8 % de la VV de référence",
      abs(frais_t - 0.08 * res_t["valeurs"]["vv_ref"]) < 1, f"= {frais_t:,.0f}")
attendu = 60_000 + frais_t + sum(9600 * 1.01 ** (t - 1) / 1.04 ** t for t in range(1, 16))
check("coût déterministe = bouquet + frais + annuité certaine indexée",
      abs(mc_t["cout_p50"] - attendu) < 1 and abs(mc_t["cout_p90"] - mc_t["cout_p10"]) < 1,
      f"= {mc_t['cout_p50']:,.0f} (attendu {attendu:,.0f})")

# ── 7. Deux têtes : le coût dépasse le cas 1 tête ──────────────────────────
print("\n[7] Deux têtes (78F + 80H, réversion 100 %)")
res_2 = vc.analyser(tables, bien, type_viager="occupe", bouquet=60_000,
                    rente_mensuelle=800, tetes=[(78, "F"), (80, "H")])
check("coût P50 (2 têtes) > coût P50 (1 tête)",
      res_2["monte_carlo"]["cout_p50"] > res["monte_carlo"]["cout_p50"],
      f"{res_2['monte_carlo']['cout_p50']:,.0f} > {res['monte_carlo']['cout_p50']:,.0f}")
check("A7 présente", "A7" in {a["code"] for a in res_2["alertes"]})
res_2r = vc.analyser(tables, bien, type_viager="occupe", bouquet=60_000,
                     rente_mensuelle=800, tetes=[(78, "F"), (80, "H")], taux_reversion=0.6)
check("coût (rev 60%) < coût (rev 100%)",
      res_2r["monte_carlo"]["cout_p50"] < res_2["monte_carlo"]["cout_p50"],
      f"{res_2r['monte_carlo']['cout_p50']:,.0f} < {res_2['monte_carlo']['cout_p50']:,.0f}")

# ── 8. Reproductibilité ─────────────────────────────────────────────────────
print("\n[8] Reproductibilité (même seed → mêmes résultats)")
res_b = vc.analyser(tables, bien, type_viager="occupe", bouquet=60_000,
                    rente_mensuelle=800, tetes=[(78, "F")])
check("identique", res_b["monte_carlo"]["cout_p50"] == res["monte_carlo"]["cout_p50"])

# ── 9. Frais d'agence non inclus dans le bouquet (ajout 07/2026) ────────────
print("\n[9] Frais d'agence (coût à t0, hors rente d'équilibre)")
res_fa = vc.analyser(tables, bien, type_viager="occupe", bouquet=60_000,
                     rente_mensuelle=800, tetes=[(78, "F")], frais_agence=12_000)
check("coût P50 décalé exactement du montant",
      abs(res_fa["monte_carlo"]["cout_p50"] - res["monte_carlo"]["cout_p50"] - 12_000) < 1,
      f"Δ = {res_fa['monte_carlo']['cout_p50'] - res['monte_carlo']['cout_p50']:,.0f}")
check("rente d'équilibre inchangée",
      res_fa["valeurs"]["rente_neutre_annuelle"] == res["valeurs"]["rente_neutre_annuelle"])
check("frais_agence exporté dans entrees", res_fa["entrees"]["frais_agence"] == 12_000.0)

# ── 10. Âges 101-104 acceptés (bornes réelles des tables, ajout 07/2026) ────
print("\n[10] Âge d'entrée jusqu'à 104 ans")
res_104 = vc.analyser(tables, bien, type_viager="occupe", bouquet=60_000,
                      rente_mensuelle=800, tetes=[(104, "F")])
check("analyse à 104 ans sans erreur", res_104["score"]["valeur"] >= 0)
check("espérance(104,F) < 5 ans", res_104["survie"]["esperances_individuelles"][0] < 5,
      f"= {res_104['survie']['esperances_individuelles'][0]:.1f}")
check("scénario « jusqu'à 105 ans » présent",
      any(s["scenario"] == "jusqu'à 105 ans" for s in res_104["stress_tests"]))

print(f"\n{'='*50}\nRésultat : {OK} PASS / {KO} FAIL")
raise SystemExit(0 if KO == 0 else 1)
