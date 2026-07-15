# -*- coding: utf-8 -*-
"""viager_core — Moteur actuariel du MVP ViagerScope.

Implémente la spécification fonctionnelle v1.0 (SPEC_FONCTIONNELLE_MVP_20260706.html).
AUCUNE dépendance d'interface : ce module tourne à l'identique en local (pipeline,
tests) et DANS LE NAVIGATEUR via Pyodide (d'où : numpy seul en import global,
pandas importé paresseusement dans load_qx_t2, et Tables.from_dict pour
construire les tables depuis qx.json sans lire T2.xlsx).

Conventions héritées du pipeline consolidé du 06/07/2026 :
- prime = VV_ref − coût (gain acheteur)
- ratio_cont = coût / VV_ref (plus bas = plus favorable acheteur)
- prob_acheteur_gagne = P(coût < VV_ref)
- Parsing T2 : déduplication des 3 blocs par génération (keep first = qx)

Tests de recette : test_viager_core.py (fa(75,F,4%)=10,715 etc., valeurs nb08).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field, asdict
from pathlib import Path

import numpy as np

ANNEE_REF = 2026
HORIZON = 40  # années simulées (durées clipées à 40 ans dans la courbe de coût ;
              # tables qx disponibles pour les âges d'entrée 60-104, décès forcé à 105)

# ══════════════════════════════════════════════════════════════════════════
# Configuration des indices et calibrations (conventions amendables — spec §4)
# ══════════════════════════════════════════════════════════════════════════
CONFIG = {
    "taux_actualisation": 0.04,
    "indexation_rente": 0.01,
    "revalorisation_bien": 0.0,
    # frais d'acquisition (DMTO ~5,8 % + émoluments + débours, ancien) : assiette
    # = valeur transmise (valeur occupée si viager occupé, libre sinon). 0 pour désactiver.
    "taux_frais_acquisition": 0.08,
    "n_simulations": 10_000,
    "plancher_vv_occupee": 0.15,       # VV_occ >= 15 % de VV_libre
    "fourchette_vv_defaut": 0.15,      # ±15 % si dispersion CP indisponible
    "fourchette_vv_utilisateur": 0.10, # ±10 % si VV saisie par l'utilisateur
    # rendements locatifs de repli par bande de prix (convention nb09)
    "rendement_bandes": [(2000, 0.060), (3500, 0.048), (5500, 0.038), (float("inf"), 0.028)],
    # I2 : étroitesse de fourchette — surcoût P90/P50 de 60 % -> 0 point
    "i2_surcout_max": 0.60,
    "i2_malus_age_jeune": 10,          # vendeur < 65 ans
    # I3 : grille TRI -> points (interpolation linéaire)
    "i3_grille": [(0.00, 0), (0.02, 25), (0.04, 50), (0.06, 75), (0.08, 100)],
    "i3_bonus_zone_tendue": 5,         # zones A bis / A
    "i3_malus_zone_c": 5,
    # I4 : pénalités
    "i4_penalites": {
        "cp_hors_referentiel": 40, "peu_de_transactions": 20, "fourchette_large": 15,
        "vv_utilisateur": 15, "loyer_fallback": 10, "dpe_inconnu": 5,
        "etat_inconnu": 5, "age_bord_table": 10,
    },
    "i4_seuil_fourchette_large": 0.20,
    "i4_seuil_transactions": 50,
    # Score global
    "poids": {"prix": 0.35, "risque": 0.30, "rendement": 0.20, "confiance": 0.15},
    "seuils_verdict": {"favorable": 75, "standard": 50},
    # I1 : bornes percentile
    "i1_plafond_trop_beau": 80,
}


# ══════════════════════════════════════════════════════════════════════════
# 1. Tables de survie (T2 INSEE, générationnelles)
# ══════════════════════════════════════════════════════════════════════════
def load_qx_t2(chemin_t2, sexe="F", scenario="centrale", annee_ref=ANNEE_REF):
    """Charge les quotients qx depuis T2.xlsx pour un sexe et un scénario.

    Chaque génération apparaît 3 fois (qx / survivants / espérance de vie) :
    on ne garde que la PREMIÈRE occurrence (bloc qx) — correctif du 06/07/2026.
    Retourne {age_actuel: {age: qx}} pour les âges actuels 60..104.
    (pandas importé ici seulement : inutile dans le navigateur, où l'on
    passe par Tables.from_dict + qx.json généré par build_referentiels.py)
    """
    import pandas as pd

    raw = pd.read_excel(chemin_t2, sheet_name=f"{sexe} - esp {scenario}", header=None)
    ages = []
    for a in raw.iloc[3, 1:].tolist():
        s = str(a).replace(" an", "").replace("s", "").strip()
        try:
            ages.append(int(s))
        except ValueError:
            ages.append(None)  # conserver l'alignement des colonnes
    annees = raw.iloc[4:, 0].values
    qxm = raw.iloc[4:, 1:].astype(float).values
    out, vus = {}, set()
    for i, an in enumerate(annees):
        try:
            an = int(an)
        except (ValueError, TypeError):
            continue
        if an in vus:
            continue
        vus.add(an)
        age_actuel = annee_ref - an
        if not (60 <= age_actuel <= 104):
            continue
        d = {}
        for j, age in enumerate(ages):
            if age is not None and j < qxm.shape[1] and not np.isnan(qxm[i, j]):
                d[age] = qxm[i, j] / 100_000.0
        out[age_actuel] = d
    # contrôles de vraisemblance (auraient détecté le bug v1 du nb09)
    q75 = out.get(75, {}).get(75, np.nan)
    if not (0.005 < q75 < 0.06):
        raise ValueError(f"qx({sexe},75)={q75!r} invraisemblable — parsing T2 suspect")
    return out


class Tables:
    """Conteneur des tables qx (F/H) avec vecteurs qx et survie pré-calculés."""

    def __init__(self, chemin_t2=None, scenario="centrale", _qx=None):
        if _qx is not None:
            self.qx = _qx
        else:
            self.qx = {"F": load_qx_t2(chemin_t2, "F", scenario),
                       "H": load_qx_t2(chemin_t2, "H", scenario)}
        self.scenario = scenario

    @classmethod
    def from_dict(cls, qx_dict, scenario="centrale"):
        """Construit les tables depuis qx.json (clés str -> int). Aucun pandas."""
        qx = {sexe: {int(age): {int(a): float(q) for a, q in d.items()}
                     for age, d in table.items()}
              for sexe, table in qx_dict.items()}
        q75 = qx.get("F", {}).get(75, {}).get(75, np.nan)
        if not (0.005 < q75 < 0.06):
            raise ValueError("qx.json invraisemblable — régénérer via build_referentiels.py")
        return cls(_qx=qx, scenario=scenario)

    def qx_vecteur(self, age, sexe, horizon=HORIZON):
        """qx[t] = P(décès pendant l'année t | vivant au début), t=0..horizon-1."""
        table = self.qx[sexe].get(int(age))
        if table is None:
            raise ValueError(f"âge {age} hors tables (60-104)")
        ages_dispo = sorted(table)
        v = np.empty(horizon)
        for t in range(horizon):
            a = int(age) + t
            if a in table:
                v[t] = table[a]
            elif a > ages_dispo[-1]:
                v[t] = 1.0  # au-delà de la table : décès certain
            else:  # trou improbable : plus proche voisin
                v[t] = table[min(ages_dispo, key=lambda k: abs(k - a))]
        return np.clip(v, 0.0, 1.0)

    def survie(self, age, sexe, horizon=HORIZON):
        """p[t] = P(vivant à la fin de l'année t), t=1..horizon (index 0 = t=1)."""
        return np.cumprod(1.0 - self.qx_vecteur(age, sexe, horizon))

    def esperance(self, age, sexe):
        """Espérance de vie résiduelle (somme des probabilités de survie)."""
        return float(self.survie(age, sexe).sum())


def survie_jointe(p1, p2):
    """P(au moins un vivant à t) sous hypothèse d'indépendance (limite documentée)."""
    return 1.0 - (1.0 - p1) * (1.0 - p2)


# ══════════════════════════════════════════════════════════════════════════
# 2. Facteurs d'annuité
# ══════════════════════════════════════════════════════════════════════════
def facteur_annuite(p, taux):
    """fa = Σ p(t)/(1+r)^t — p = vecteur de survie (index 0 = année 1)."""
    t = np.arange(1, len(p) + 1)
    return float((p / (1 + taux) ** t).sum())


def fa_reversion(p1, p2, taux, taux_reversion=1.0):
    """Facteur d'annuité 2 têtes avec réversion.

    Rente pleine tant que les deux vivent, taux_reversion après le 1er décès.
    taux_reversion=1.0 (100 %, cas majoritaire en viager) => fa sur survie jointe.
    """
    p_deux = p1 * p2
    p_joint = survie_jointe(p1, p2)
    p_effectif = p_deux + taux_reversion * (p_joint - p_deux)
    t = np.arange(1, len(p_effectif) + 1)
    return float((p_effectif / (1 + taux) ** t).sum())


def annuite_certaine(n, taux):
    """a_n = Σ_{t=1..n} 1/(1+r)^t."""
    t = np.arange(1, n + 1)
    return float((1.0 / (1 + taux) ** t).sum())


# ══════════════════════════════════════════════════════════════════════════
# 3. Valeurs de référence (VV, loyer, DUH)
# ══════════════════════════════════════════════════════════════════════════
def rendement_bande(prix_m2, config=CONFIG):
    for seuil, r in config["rendement_bandes"]:
        if prix_m2 < seuil:
            return r
    return config["rendement_bandes"][-1][1]


@dataclass
class Bien:
    vv_libre: float
    vv_basse: float
    vv_haute: float
    loyer_annuel: float
    source_vv: str          # "dvf" | "utilisateur"
    loyer_est_fallback: bool = True
    n_transactions: int | None = None
    tension_zone: str | None = None   # "Abis","A","B1","B2","C"
    millesime: str = "DVF avril 2026"
    tendance_annuelle: float | None = None  # informatif, jamais extrapolé


def duh_et_vv_ref(bien: Bien, fa_occupation: float, type_viager: str, config=CONFIG):
    """DUH économique et valeur de référence selon le type (spec §3.4).

    fa_occupation = facteur d'annuité de la durée d'occupation
    (survie jointe si 2 têtes — le DUH dure jusqu'au dernier décès).
    """
    if type_viager == "libre":
        return 0.0, bien.vv_libre
    duh = bien.loyer_annuel * fa_occupation
    vv_occ = max(bien.vv_libre * config["plancher_vv_occupee"], bien.vv_libre - duh)
    return duh, vv_occ


# ══════════════════════════════════════════════════════════════════════════
# 4. Monte Carlo (cœur risque) — 1 ou 2 têtes, 3 types de viager
# ══════════════════════════════════════════════════════════════════════════
def simule_durees(tables: Tables, tetes, n_sims, horizon=HORIZON, seed=42):
    """Durée d'occupation = année du DERNIER décès (1 = décès en année 1).

    tetes = [(age, sexe), ...] (1 ou 2). Indépendance entre têtes (limite documentée).
    Retourne un array (n_sims,) d'entiers dans [1, horizon].
    """
    rng = np.random.default_rng(seed)
    durees = np.zeros(n_sims, dtype=int)
    for age, sexe in tetes:
        qx = tables.qx_vecteur(age, sexe, horizon)
        tirage = rng.random((n_sims, horizon)) < qx[None, :]
        a_deces = tirage.any(axis=1)
        d = np.where(a_deces, tirage.argmax(axis=1) + 1, horizon)
        durees = np.maximum(durees, d)
    return durees


def cout_cumule(bouquet, rente_annuelle, T_max, taux, idx):
    """Vecteur C[T] = bouquet + Σ_{t=1..T} rente×(1+idx)^(t-1)/(1+r)^t, T=0..T_max."""
    t = np.arange(1, T_max + 1)
    flux = rente_annuelle * (1 + idx) ** (t - 1) / (1 + taux) ** t
    return np.concatenate([[bouquet], bouquet + np.cumsum(flux)])


def monte_carlo(bouquet, rente_annuelle, vv_ref, tables, tetes, type_viager,
                duree_terme=None, taux=None, idx=None, n_sims=None,
                taux_reversion=1.0, config=CONFIG, seed=42):
    """Distribution du coût actualisé. Retourne un dict de sorties (spec §3.6).

    - occupé/libre : rentes jusqu'au décès (dernier survivant ; réversion gérée)
    - à terme : rentes CERTAINES sur duree_terme (coût déterministe) ;
      la durée simulée sert au TRI/jouissance.
    """
    taux = taux if taux is not None else config["taux_actualisation"]
    idx = idx if idx is not None else config["indexation_rente"]
    n_sims = n_sims or config["n_simulations"]

    durees = simule_durees(tables, tetes, n_sims, seed=seed)
    courbe = cout_cumule(bouquet, rente_annuelle, HORIZON, taux, idx)

    if type_viager == "a_terme":
        n = int(duree_terme)
        couts = np.full(n_sims, courbe[min(n, HORIZON)])
    elif len(tetes) == 2 and taux_reversion < 1.0:
        # coût trajectoire par trajectoire : plein tant que les 2 vivent,
        # réversion ensuite — nécessite les durées individuelles
        rng = np.random.default_rng(seed)
        d_indiv = []
        for age, sexe in tetes:
            qx = tables.qx_vecteur(age, sexe, HORIZON)
            tirage = rng.random((n_sims, HORIZON)) < qx[None, :]
            a = tirage.any(axis=1)
            d_indiv.append(np.where(a, tirage.argmax(axis=1) + 1, HORIZON))
        d1, d2 = d_indiv
        d_min, d_max = np.minimum(d1, d2), np.maximum(d1, d2)
        durees = d_max
        t = np.arange(1, HORIZON + 1)
        flux_plein = rente_annuelle * (1 + idx) ** (t - 1) / (1 + taux) ** t
        cum = np.concatenate([[0.0], np.cumsum(flux_plein)])
        couts = bouquet + cum[d_min] + taux_reversion * (cum[d_max] - cum[d_min])
    else:
        couts = courbe[np.minimum(durees, HORIZON)]

    prime = vv_ref - couts
    return {
        "cout_p10": float(np.percentile(couts, 10)),
        "cout_p50": float(np.percentile(couts, 50)),
        "cout_p90": float(np.percentile(couts, 90)),
        "var_95": float(np.percentile(couts, 95)),
        "prob_cout_depasse_vv_ref": float((couts > vv_ref).mean()),
        "prob_acheteur_gagne": float((couts < vv_ref).mean()),
        "duree_p10": float(np.percentile(durees, 10)),
        "duree_p50": float(np.percentile(durees, 50)),
        "duree_p90": float(np.percentile(durees, 90)),
        "durees": durees,
        "courbe_cout": courbe,
    }


# ══════════════════════════════════════════════════════════════════════════
# 5. Point de bascule (spec §3.9) et TRI (spec §3.7)
# ══════════════════════════════════════════════════════════════════════════
def point_de_bascule(courbe_cout, vv_ref, p_survie_occupation):
    """T_bascule = 1er T où C(T) > VV_ref ; P(la durée atteint T_bascule).

    Convention de paiement : la rente de l'année du décès est due en entier
    (cohérente avec le MC). Le coût dépasse VV_ref dès que durée >= T_bascule,
    soit P = P(vivant à la fin de l'année T_bascule − 1) = p[T−2]
    (p est indexé à partir de t=1). P = 1 si T_bascule = 1.
    """
    au_dessus = np.nonzero(courbe_cout[1:] > vv_ref)[0]
    if len(au_dessus) == 0:
        return None, 0.0
    T = int(au_dessus[0]) + 1
    if T <= 1:
        return T, 1.0
    p = float(p_survie_occupation[T - 2]) if T - 2 < len(p_survie_occupation) else 0.0
    return T, p


def tri(bouquet, rente_annuelle, T, vv_sortie, idx, duree_terme=None):
    """TRI par bissection sur la VAN. Flux : −bouquet ; −rentes (jusqu'à T,
    ou duree_terme si 'à terme') ; +vv_sortie à T (extinction/jouissance).
    v1 : pas de loyers perçus pour le libre (conservateur, limite documentée)."""
    T = int(max(1, T))
    fin_rentes = min(T, int(duree_terme)) if duree_terme else T

    def van(r):
        t = np.arange(1, fin_rentes + 1)
        rentes = (rente_annuelle * (1 + idx) ** (t - 1) / (1 + r) ** t).sum()
        return -bouquet - rentes + vv_sortie / (1 + r) ** T

    lo, hi = -0.5, 1.5
    if van(lo) < 0:      # perte même à taux très négatif
        return float("nan")
    if van(hi) > 0:
        return hi
    for _ in range(80):
        mid = (lo + hi) / 2
        if van(mid) > 0:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


# ══════════════════════════════════════════════════════════════════════════
# 6. Prime implicite, indices, score, alertes
# ══════════════════════════════════════════════════════════════════════════
def rente_neutre(vv_ref, bouquet, fa_paiement):
    return max(0.0, vv_ref - bouquet) / fa_paiement if fa_paiement > 0 else float("nan")


def prime_implicite(rente_annuelle, r_neutre):
    return rente_annuelle / r_neutre - 1.0 if r_neutre and r_neutre > 0 else float("nan")


def percentile_marche(prime, distribution_primes):
    """Rang percentile de la prime dans la distribution marché (0-100)."""
    d = np.asarray(distribution_primes, dtype=float)
    d = d[~np.isnan(d)]
    if len(d) < 10 or np.isnan(prime):
        return None
    return float((d < prime).mean() * 100)


def indice_prix(prime, distribution_primes, config=CONFIG):
    pct = percentile_marche(prime, distribution_primes)
    if pct is None:
        return 50.0, None, False   # neutre si distribution indisponible
    i1 = float(np.clip(100 - pct, 5, 95))
    trop_beau = pct <= 5
    if trop_beau:
        i1 = min(i1, config["i1_plafond_trop_beau"])
    return i1, pct, trop_beau


def indice_risque(mc, age_min_tetes, config=CONFIG):
    a = 100 * (1 - mc["prob_cout_depasse_vv_ref"])
    surcout = mc["cout_p90"] / mc["cout_p50"] - 1 if mc["cout_p50"] > 0 else 1
    b = 100 * (1 - min(1.0, surcout / config["i2_surcout_max"]))
    i2 = (a + b) / 2
    if age_min_tetes < 65:
        i2 -= config["i2_malus_age_jeune"]
    return float(np.clip(i2, 0, 100))


def indice_rendement(tri_p50, tension_zone, config=CONFIG):
    g = config["i3_grille"]
    if np.isnan(tri_p50) or tri_p50 < g[0][0]:
        i3 = 0.0
    elif tri_p50 >= g[-1][0]:
        i3 = float(g[-1][1])
    else:
        i3 = float(np.interp(tri_p50, [x for x, _ in g], [y for _, y in g]))
    if tension_zone in ("Abis", "A"):
        i3 += config["i3_bonus_zone_tendue"]
    elif tension_zone == "C":
        i3 -= config["i3_malus_zone_c"]
    return float(np.clip(i3, 0, 100))


def indice_confiance(bien: Bien, ages, dpe_connu, etat_connu, config=CONFIG):
    p = config["i4_penalites"]
    score, raisons = 100.0, []
    if bien.source_vv == "utilisateur":
        score -= p["vv_utilisateur"]; raisons.append("valeur du bien fournie par l'utilisateur (non vérifiable)")
    if bien.n_transactions is None:
        score -= p["cp_hors_referentiel"]; raisons.append("secteur absent du référentiel DVF")
    elif bien.n_transactions < config["i4_seuil_transactions"]:
        score -= p["peu_de_transactions"]; raisons.append("peu de ventes comparables dans le secteur")
    if bien.vv_libre > 0 and (bien.vv_haute - bien.vv_basse) / (2 * bien.vv_libre) > config["i4_seuil_fourchette_large"]:
        score -= p["fourchette_large"]; raisons.append("fourchette de valeur large")
    if bien.loyer_est_fallback:
        score -= p["loyer_fallback"]; raisons.append("loyer de référence estimé par bande de prix (approximation)")
    if not dpe_connu:
        score -= p["dpe_inconnu"]; raisons.append("DPE inconnu")
    if not etat_connu:
        score -= p["etat_inconnu"]; raisons.append("état du bien inconnu")
    if any(a >= 95 for a in ages):
        score -= p["age_bord_table"]; raisons.append("âge en bord de table de mortalité")
    return float(max(0.0, score)), raisons


def score_global(i1, i2, i3, i4, config=CONFIG):
    w = config["poids"]
    s = round(w["prix"] * i1 + w["risque"] * i2 + w["rendement"] * i3 + w["confiance"] * i4)
    seuils = config["seuils_verdict"]
    verdict = ("favorable" if s >= seuils["favorable"]
               else "standard" if s >= seuils["standard"] else "defavorable")
    return float(s), verdict


def alertes(rente_annuelle, duh_annuel_equiv, loyer_annuel, prime, pct_marche,
            taxe_fonciere_payeur, nb_tetes, taux_reversion, age_entree):
    """Liste d'alertes (spec §4.6) — jamais intégrées au score."""
    out = []
    if rente_annuelle + duh_annuel_equiv < loyer_annuel:
        out.append({"code": "A1", "niveau": "critique",
                    "titre": "Aléa juridique douteux",
                    "message": ("Rente + valeur d'occupation inférieures au loyer du bien : "
                                "un contrat sans aléa réel encourt la nullité (prix dérisoire).")})
    if pct_marche is not None and pct_marche <= 5:
        out.append({"code": "A2", "niveau": "attention",
                    "titre": "Conditions inhabituellement favorables",
                    "message": ("Rente très inférieure au marché : vérifier la valeur du bien, "
                                "son état et sa situation juridique (succession, indivision).")})
    out.append({"code": "A3", "niveau": "info",
                "titre": "Clause résolutoire + privilège du vendeur",
                "message": ("À exiger dans l'acte : un impayé de rente ne permet pas, seul, "
                            "de récupérer le capital (art. 1978 C. civ.).")})
    if taxe_fonciere_payeur not in ("vendeur", "acheteur"):
        out.append({"code": "A4", "niveau": "attention",
                    "titre": "Répartition des charges à clarifier",
                    "message": "Qui paie la taxe foncière et les gros travaux ? À fixer dans l'acte."})
    fraction = 0.7 if age_entree < 50 else 0.5 if age_entree < 60 else 0.4 if age_entree < 70 else 0.3
    out.append({"code": "A5", "niveau": "info",
                "titre": "Fiscalité de la rente (côté vendeur)",
                "message": f"{fraction:.0%} de la rente est imposable (art. 158-6 CGI, âge d'entrée en jouissance)."})
    if nb_tetes == 2 and taux_reversion >= 1.0:
        out.append({"code": "A7", "niveau": "info",
                    "titre": "Deux vendeurs, rente maintenue à 100 %",
                    "message": "Le coût court jusqu'au dernier décès : l'espérance jointe dépasse celle de chaque vendeur."})
    return out


# ══════════════════════════════════════════════════════════════════════════
# 7. Analyse complète (point d'entrée unique)
# ══════════════════════════════════════════════════════════════════════════
def analyser(tables: Tables, bien: Bien, *, type_viager, bouquet, rente_mensuelle,
             tetes, taux_reversion=1.0, duree_terme=None, travaux=0.0,
             frais_agence=0.0, taxe_fonciere_payeur="inconnu",
             dpe_connu=False, etat_connu=False, distribution_primes=None,
             config=CONFIG, seed=42):
    """Orchestre tous les calculs de la spec. Retourne un dict sérialisable."""
    assert type_viager in ("occupe", "libre", "a_terme")
    assert 1 <= len(tetes) <= 2
    for age, sexe in tetes:
        assert 60 <= age <= 104, "âge hors bornes tables (60-104)"
        assert sexe in ("F", "H")

    taux, idx = config["taux_actualisation"], config["indexation_rente"]
    rente_annuelle = rente_mensuelle * 12

    # survies et facteurs d'annuité
    p_indiv = [tables.survie(a, s) for a, s in tetes]
    p_occ = p_indiv[0] if len(tetes) == 1 else survie_jointe(*p_indiv)
    fa_occ = facteur_annuite(p_occ, taux)
    fa_paiement = (annuite_certaine(int(duree_terme), taux) if type_viager == "a_terme"
                   else fa_occ if len(tetes) == 1 or taux_reversion >= 1.0
                   else fa_reversion(*p_indiv, taux, taux_reversion))

    # valeurs de référence
    duh, vv_ref = duh_et_vv_ref(bien, fa_occ, "libre" if type_viager == "libre" else "occupe", config)

    # travaux, frais d'agence (si non inclus dans le bouquet) et frais
    # d'acquisition payés à t0 : intégrés au coût, au TRI et à la bascule,
    # PAS à la rente d'équilibre (qui compare les termes du contrat au marché).
    # Assiette des frais d'acquisition : la valeur transmise (vv_ref = valeur
    # occupée en viager occupé, d'où des frais réduits de 30-60 % vs vente classique).
    frais_acquisition = config.get("taux_frais_acquisition", 0.0) * vv_ref
    capital_initial = (bouquet + float(travaux or 0.0)
                       + float(frais_agence or 0.0) + frais_acquisition)

    # marché
    r_neutre = rente_neutre(vv_ref, bouquet, fa_paiement)
    prime = prime_implicite(rente_annuelle, r_neutre)

    # Monte Carlo
    mc = monte_carlo(capital_initial, rente_annuelle, vv_ref, tables, tetes, type_viager,
                     duree_terme=duree_terme, taux=taux, idx=idx,
                     taux_reversion=taux_reversion, config=config, seed=seed)

    # bascule (occupation = survie jointe/simple ; à terme : coût plafonné à n)
    courbe = mc["courbe_cout"]
    if type_viager == "a_terme":
        courbe = courbe.copy()
        courbe[int(duree_terme):] = courbe[int(duree_terme)]
    T_bascule, p_bascule = point_de_bascule(courbe, vv_ref, p_occ)

    # TRI aux trois durées (sortie prudente : VV_libre non revalorisée)
    reval = config["revalorisation_bien"]
    tri_3 = {}
    for k in ("p10", "p50", "p90"):
        T = mc[f"duree_{k}"]
        vv_sortie = bien.vv_libre * (1 + reval) ** T
        tri_3[k] = tri(capital_initial, rente_annuelle, T, vv_sortie, idx, duree_terme)

    # stress tests lisibles
    esp = tables.esperance(*tetes[0]) if len(tetes) == 1 else float(p_occ.sum())
    stress = []
    for nom, T in [("espérance de vie", round(esp)), ("+ 5 ans", round(esp) + 5),
                   ("jusqu'à 105 ans", max(1, 105 - max(a for a, _ in tetes)))]:
        T = int(np.clip(T, 1, HORIZON))
        Tc = min(T, int(duree_terme)) if type_viager == "a_terme" else T
        stress.append({"scenario": nom, "duree": T,
                       "cout": float(courbe[Tc]),
                       "tri": tri(capital_initial, rente_annuelle, T,
                                  bien.vv_libre * (1 + reval) ** T, idx, duree_terme)})

    # indices et score
    i1, pct, trop_beau = indice_prix(prime, distribution_primes or [], config)
    i2 = indice_risque(mc, min(a for a, _ in tetes), config)
    i3 = indice_rendement(tri_3["p50"], bien.tension_zone, config)
    i4, i4_raisons = indice_confiance(bien, [a for a, _ in tetes], dpe_connu, etat_connu, config)
    score, verdict = score_global(i1, i2, i3, i4, config)

    # alertes
    duh_annuel_equiv = duh / fa_occ if fa_occ > 0 else 0.0
    liste_alertes = alertes(rente_annuelle, duh_annuel_equiv, bien.loyer_annuel,
                            prime, pct, taxe_fonciere_payeur, len(tetes),
                            taux_reversion, min(a for a, _ in tetes))

    # Barème actuariel déterministe (méthode professionnelle type Daubry) :
    # espérance de vie + facteur d'annuité, AUCUN Monte Carlo, AUCUNE donnée marché.
    # Sert de point de comparaison pédagogique avec le modèle data (ajout 07/2026).
    duree_bareme = int(duree_terme) if type_viager == "a_terme" else int(round(esp))
    bareme = {
        "methode": "déterministe — espérance de vie moyenne + facteur d'annuité (tables T2, sans simulation)",
        "duree_retenue": duree_bareme,
        "esperance_vie": esp,
        "rente_equilibre_annuelle": r_neutre,
        "bouquet_equilibre": max(0.0, vv_ref - rente_annuelle * fa_paiement),
        "cout_attendu": capital_initial + rente_annuelle * fa_paiement,
        "ecart_rente_vs_bareme": prime,
    }

    mc_export = {k: v for k, v in mc.items() if k not in ("durees", "courbe_cout")}
    return {
        "entrees": {"type_viager": type_viager, "bouquet": bouquet,
                    "travaux": float(travaux or 0.0),
                    "frais_agence": float(frais_agence or 0.0),
                    "rente_mensuelle": rente_mensuelle, "tetes": tetes,
                    "taux_reversion": taux_reversion, "duree_terme": duree_terme},
        "bien": asdict(bien),
        "survie": {"esperances_individuelles": [tables.esperance(a, s) for a, s in tetes],
                   "esperance_occupation": float(p_occ.sum()),
                   "fa_occupation": fa_occ, "fa_paiement": fa_paiement},
        "valeurs": {"duh": duh, "vv_ref": vv_ref, "rente_neutre_annuelle": r_neutre,
                    "frais_acquisition": frais_acquisition},
        "marche": {"prime_implicite": prime, "percentile": pct, "trop_beau": trop_beau},
        "bareme": bareme,
        "monte_carlo": mc_export,
        "bascule": {"T_bascule": T_bascule, "prob_occupation_a_bascule": p_bascule,
                    "courbe_cout": courbe.tolist(),
                    "p_survie_occupation": p_occ.tolist()},
        "tri": tri_3,
        "stress_tests": stress,
        "indices": {"prix": i1, "risque": i2, "rendement": i3, "confiance": i4,
                    "raisons_confiance": i4_raisons},
        "score": {"valeur": score, "verdict": verdict},
        "alertes": liste_alertes,
        "hypotheses": {"taux": taux, "indexation": idx, "revalorisation": reval,
                       "scenario_mortalite": tables.scenario,
                       "millesime_prix": bien.millesime, "seed": seed},
    }
