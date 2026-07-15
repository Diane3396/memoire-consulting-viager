# -*- coding: utf-8 -*-
"""build_referentiels — Génère les référentiels JSON embarqués du site ViagerScope.

Usage :  python build_referentiels.py [racine_projet]
Sorties (mvp/referentiels/) :
  qx.json      tables de survie T2 (F/H, scénario central) + métadonnées
  zones.json   CP -> zone ABC (approximation INSEE[:5]≈CP, mode majoritaire — limite documentée)
  marche.json  distribution des primes implicites du marché observé (référence : barème ACTUARIEL)
  prix_cp.json prix/m² par CP : pondéré récent, par type, P25/P75, n, tendance annuelle, par année

À relancer à chaque publication DVF (avril / octobre) — cf. spec §2.
Méthode prix : filtre Vente + {Appartement, Maison}, surface ≥ 9 m², prix/m² ∈ [300 ; 25 000] ;
prix retenu = moyenne des médianes annuelles pondérée linéairement vers les années récentes ;
tendance = pente OLS sur log(médianes annuelles), si ≥ 3 années avec ≥ 10 ventes.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "mvp" / "referentiels"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "mvp"))
import viager_core as vc  # noqa: E402

META = {"genere_le": date.today().isoformat(), "millesime_dvf": "avril 2026 (2021-2025)",
        "tables": "INSEE T2 générationnelles, scénario central, annee_ref 2026"}

ANNEES = [2021, 2022, 2023, 2024, 2025]
POIDS_ANNEE = {a: i + 1 for i, a in enumerate(ANNEES)}  # 2021:1 ... 2025:5


# ══════════════════════════ 1. qx.json ══════════════════════════
def build_qx():
    print("[1/4] qx.json ...")
    out = {"meta": META, "annee_ref": vc.ANNEE_REF, "qx": {}}
    for sexe in ("F", "H"):
        table = vc.load_qx_t2(DATA / "T2.xlsx", sexe=sexe)
        out["qx"][sexe] = {str(age): {str(a): round(q, 7) for a, q in d.items()}
                          for age, d in table.items()}
    (OUT / "qx.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"    {sum(len(v) for v in out['qx'].values())} cohortes exportées")


# ══════════════════════════ 2. zones.json ══════════════════════════
def build_zones():
    print("[2/4] zones.json ...")
    z = pd.read_csv(DATA / "liste-des-communes-zonage-abc-5-septembre-2025.csv",
                    sep=";", encoding="utf-8-sig", dtype=str)
    col_code = next(c for c in z.columns if "CODGEO" in c.upper() or ("ode" in c and "ommune" in c))
    col_zone = next(c for c in z.columns if "zonage" in c.strip().lower() or c.strip().lower().startswith("zone"))
    z["cp_approx"] = z[col_code].astype(str).str[:5].str.zfill(5)
    z["zone"] = z[col_zone].str.strip().str.replace(" ", "")
    mode = (z.groupby("cp_approx")["zone"]
            .agg(lambda s: s.mode().iloc[0] if len(s.mode()) else None).dropna())
    out = {"meta": {**META, "limite": "code INSEE[:5] ≈ CP (approximation, mode majoritaire)"},
           "zones": mode.to_dict()}
    (OUT / "zones.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"    {len(mode)} codes couverts")


# ══════════════════════════ 3. marche.json ══════════════════════════
def build_marche():
    """Primes implicites des annonces observées, MÊMES formules que viager_core
    (fa actuariel, VV occupée économique) — référence de percentile du MVP."""
    print("[3/4] marche.json ...")
    tables = vc.Tables(DATA / "T2.xlsx")
    enr = pd.read_csv(DATA / "dataset_enrichi.csv", dtype={"code_postal": str},
                      encoding="utf-8-sig", low_memory=False)
    enr = enr[enr["id_annonce"].astype(str).str.startswith("VGR", na=False)].copy()
    enr["code_postal"] = enr["code_postal"].astype(str).str.zfill(5)
    dvf = pd.read_csv(DATA / "dvf_prix_m2_par_cp.csv", dtype={"code_postal": str},
                      low_memory=False).drop_duplicates("code_postal").set_index("code_postal")

    primes, details = [], []
    for _, r in enr.iterrows():
        age, sexe = r.get("age_vendeur"), {"F": "F", "H": "H", "Femme": "F", "Homme": "H"}.get(r.get("sexe_vendeur"))
        vv, bouquet = r.get("valeur_venale_dvf"), r.get("bouquet_eur")
        rente_a = r.get("rente_annuelle_eur")
        tv = str(r.get("type_viager", ""))
        if any(pd.isna(x) for x in (age, vv, bouquet, rente_a)) or sexe is None:
            continue
        if not (60 <= age <= 100) or vv < 30_000 or rente_a <= 0:
            continue
        p = tables.survie(int(age), sexe)
        fa = vc.facteur_annuite(p, vc.CONFIG["taux_actualisation"])
        cp = str(r["code_postal"]).zfill(5)
        prix_m2 = None
        if cp in dvf.index:
            for c in ("prix_m2_median", "prix_m2_appartement", "prix_m2"):
                if c in dvf.columns and not pd.isna(dvf.loc[cp, c]):
                    prix_m2 = float(dvf.loc[cp, c]); break
        loyer = vv * vc.rendement_bande(prix_m2 if prix_m2 else 3200.0)
        bien = vc.Bien(vv_libre=vv, vv_basse=vv * .85, vv_haute=vv * 1.15,
                       loyer_annuel=loyer, source_vv="dvf")
        type_v = "libre" if "ibre" in tv else "occupe"
        _, vv_ref = vc.duh_et_vv_ref(bien, fa, type_v)
        rn = vc.rente_neutre(vv_ref, bouquet, fa)
        pr = vc.prime_implicite(rente_a, rn)
        if not np.isnan(pr) and -0.99 < pr < 5:
            primes.append(round(float(pr), 4))
            details.append({"type": type_v, "age": int(age), "sexe": sexe})
    arr = np.array(primes)
    out = {"meta": {**META, "reference": "barème actuariel T2 (PAS le CGI 669)",
                    "n": len(primes),
                    "stats": {"mediane": round(float(np.median(arr)), 4),
                              "p5": round(float(np.percentile(arr, 5)), 4),
                              "p95": round(float(np.percentile(arr, 95)), 4)}},
           "primes": primes, "details": details}
    (OUT / "marche.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"    n={len(primes)} | médiane {np.median(arr):+.1%} | P5 {np.percentile(arr,5):+.1%} | P95 {np.percentile(arr,95):+.1%}")


# ══════════════════════════ 4. prix_cp.json ══════════════════════════
COLS = ["Nature mutation", "Valeur fonciere", "Code postal", "Type local",
        "Surface reelle bati", "Nombre pieces principales"]


def _lire_annee(fichier):
    """Agrège une année DVF : {cp: {"tous": [...], "Appartement": [...], "Maison": [...],
    "Appartement_p": {bin_pieces: [...]}, "Maison_p": {...}}} — bins 1..4, 5 = « 5 et plus »."""
    acc = {}
    for chunk in pd.read_csv(fichier, sep="|", usecols=COLS, dtype=str,
                             chunksize=400_000, low_memory=True):
        c = chunk[(chunk["Nature mutation"] == "Vente")
                  & chunk["Type local"].isin(["Appartement", "Maison"])].copy()
        if c.empty:
            continue
        c["vf"] = pd.to_numeric(c["Valeur fonciere"].str.replace(",", "."), errors="coerce")
        c["s"] = pd.to_numeric(c["Surface reelle bati"].str.replace(",", "."), errors="coerce")
        c = c[(c["s"] >= 9) & (c["vf"] > 0)]
        c["pm2"] = c["vf"] / c["s"]
        c = c[c["pm2"].between(300, 25_000)]
        c["cp"] = c["Code postal"].astype(str).str.split(".").str[0].str.zfill(5)
        c["pieces"] = pd.to_numeric(c["Nombre pieces principales"], errors="coerce")
        for (cp, tl), g in c.groupby(["cp", "Type local"]):
            d = acc.setdefault(cp, {"tous": [], "Appartement": [], "Maison": [],
                                    "Appartement_p": {}, "Maison_p": {}})
            vals = g["pm2"].tolist()
            d["tous"].extend(vals)
            d[tl].extend(vals)
            gp = g.dropna(subset=["pieces"])
            if not gp.empty:
                bins = gp["pieces"].clip(1, 8).astype(int)
                for b, gb in gp.groupby(bins):
                    d[tl + "_p"].setdefault(int(b), []).extend(gb["pm2"].tolist())
    return acc


def build_prix():
    print("[4/4] prix_cp.json (DVF 2021-2025, le plus long) ...")
    par_annee = {}          # cp -> {annee: (mediane, n)}
    global_vals = {}        # cp -> {"tous": stats agrégées multi-année pondérées}
    stats_cp = {}
    # ratios pièces : pm2 / médiane(cp × type) accumulés NATIONALEMENT — le ratio
    # local neutralise l'effet géographique (les studios sont surreprésentés en ville)
    ratios_pieces = {("Appartement", b): [] for b in range(1, 9)}
    ratios_pieces.update({("Maison", b): [] for b in range(1, 9)})
    for annee in ANNEES:
        f = DATA / f"ValeursFoncieres-{annee}.txt"
        if not f.exists():
            print(f"    ! {f.name} absent — ignoré")
            continue
        t0 = time.time()
        acc = _lire_annee(f)
        for cp, d in acc.items():
            for tl in ("Appartement", "Maison"):
                if len(d[tl]) >= 30:            # médiane locale assez robuste
                    med = float(np.median(d[tl]))
                    for b, vals in d.get(tl + "_p", {}).items():
                        ratios_pieces[(tl, b)].extend(v / med for v in vals)
        for cp, d in acc.items():
            n = len(d["tous"])
            if n == 0:
                continue
            par_annee.setdefault(cp, {})[annee] = (float(np.median(d["tous"])), n)
            s = stats_cp.setdefault(cp, {"n": 0, "app": [], "mais": [], "p25": [], "p75": [], "poids": []})
            s["n"] += n
            s["poids"].append((annee, float(np.median(d["tous"])), n))
            if d["Appartement"]:
                s["app"].append((annee, float(np.median(d["Appartement"])), len(d["Appartement"])))
            if d["Maison"]:
                s["mais"].append((annee, float(np.median(d["Maison"])), len(d["Maison"])))
            s["p25"].append(float(np.percentile(d["tous"], 25)))
            s["p75"].append(float(np.percentile(d["tous"], 75)))
        print(f"    {annee} : {len(acc)} CP, {time.time()-t0:.0f}s")
        del acc

    def pondere(liste):
        """Moyenne des médianes annuelles pondérée linéairement vers le récent."""
        if not liste:
            return None
        w = np.array([POIDS_ANNEE[a] for a, _, _ in liste], float)
        m = np.array([m for _, m, _ in liste], float)
        return float((w * m).sum() / w.sum())

    prix = {}
    for cp, s in stats_cp.items():
        annees_ok = [(a, m, n) for a, (m, n) in par_annee[cp].items() if n >= 10]
        tendance = None
        if len(annees_ok) >= 3:
            xs = np.array([a for a, _, _ in annees_ok], float)
            ys = np.log([m for _, m, _ in annees_ok])
            tendance = round(float(np.expm1(np.polyfit(xs, ys, 1)[0])), 4)
        prix[cp] = {
            "median": round(pondere(s["poids"]), 0),
            "appartement": round(pondere(s["app"]), 0) if s["app"] else None,
            "maison": round(pondere(s["mais"]), 0) if s["mais"] else None,
            "p25": round(float(np.mean(s["p25"])), 0),
            "p75": round(float(np.mean(s["p75"])), 0),
            "n": s["n"],
            "tendance_pct_an": tendance,
            "par_annee": {str(a): [round(m, 0), n] for a, (m, n) in sorted(par_annee[cp].items())},
        }
    # coefficients pièces (nationaux, type × nb pièces) : médiane des ratios locaux
    coefs = {"appartement": {}, "maison": {}}
    for (tl, b), vals in ratios_pieces.items():
        if len(vals) >= 500:                    # seuil de robustesse
            coefs[tl.lower()][str(b)] = round(float(np.median(vals)), 3)
    out = {"meta": {**META, "methode": __doc__.split("Méthode prix :")[1].strip(),
                    "coefs_pieces_methode": ("médiane nationale des ratios pm2/médiane(CP×type) "
                                             "par nombre de pièces (1..7, 8=8 et plus ; le site "
                                             "rabat 9-12 sur le bin disponible le plus proche) ; "
                                             "coef 1 appliqué si pièces inconnues")},
           "coefs_pieces": coefs, "prix": prix}
    (OUT / "prix_cp.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"    {len(prix)} CP exportés -> prix_cp.json")
    for tl in ("appartement", "maison"):
        print(f"    coefs pièces {tl} : {coefs[tl]}")


if __name__ == "__main__":
    t0 = time.time()
    build_qx()
    build_zones()
    build_marche()
    build_prix()
    print(f"\nTerminé en {time.time()-t0:.0f}s — référentiels dans {OUT}")
