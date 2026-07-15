# Contexte projet — Mémoire EPITECH DIGI / Consulting

## Objectif du projet

Modélisation financière du **viager immobilier** pour un mémoire de Master (EPITECH Digital).
L'objectif est de construire un modèle de valorisation du viager basé sur :
- les données de marché immobilier (DVF)
- les tables de mortalité INSEE
- un dataset de 152 annonces viager collectées manuellement

Le pipeline final vise une simulation **Monte Carlo** pour estimer la valeur actuarielle d'un bien en viager.

---

## Structure du projet

```
CONSULTING PROJECT/
├── CLAUDE.md                  ← ce fichier
├── data/                      ← tous les fichiers de données
│   ├── collecte_viager_MANUEL_clean.xlsx   # 152 annonces viager (source principale)
│   ├── collecte_viager_GUERINEAU.xlsx       # collecte complémentaire (à explorer)
│   ├── dvf_Demandes de valeurs foncières géolocalisées.csv  # ~20M lignes DVF
│   ├── dvf_prix_m2_par_cp.csv              # OUTPUT script 01 — prix/m² par CP
│   ├── liste-des-communes-zonage-abc-5-septembre-2025.csv   # zonage ABC
│   ├── esperance_vie.csv / .json           # OUTPUT script 03 — table INSEE
│   ├── dataset_enrichi.csv                 # OUTPUT script 02 — dataset final
│   ├── eda_collecte_stats.csv              # OUTPUT script 00 — stats EDA
│   ├── 1_Deces_tmort.xlsx                  # taux de mortalité bruts INSEE
│   ├── 3_Quotients_mortalite.xlsx          # quotients qx par âge/sexe (pour Monte Carlo)
│   ├── 5_Esperance_vie.xlsx                # espérance de vie résiduelle INSEE 1994-2021
│   └── ValeursFoncieres-202x.txt (×5)      # DVF annuels bruts 2021-2025
└── modélisation/              ← notebooks Python (pipeline ordonné)
    ├── 00_eda_collecte.ipynb               # EDA complète collecte viager
    ├── 01_dvf_prix_m2.ipynb                # calcul prix/m² médian par CP (DVF chunked)
    ├── 02_enrichissement.ipynb             # jointures → dataset_enrichi.csv
    ├── 03_mortalite.ipynb                  # table espérance de vie INSEE
    ├── 04_jonctions.ipynb                  # analyse des jointures entre datasets
    └── (à créer) 05_monte_carlo.ipynb      # simulation Monte Carlo — prochaine étape
```

---

## Dataset principal — collecte_viager_MANUEL_clean.xlsx

- **152 annonces** viager collectées manuellement (onglet `COLLECTE`, header ligne 4)
- Filtre d'identification : `id_annonce` commence par `"VGR"`
- Chargement : `pd.read_excel(..., sheet_name="COLLECTE", header=3, dtype={"code_postal": str})`

### Colonnes clés

| Colonne | Type | Notes |
|--------|------|-------|
| `id_annonce` | str | Clé primaire (format VGRxxx) |
| `code_postal` | str | Toujours `.str.zfill(5)` après chargement |
| `type_viager` | str | Occupé / Libre / À terme |
| `type_bien` | str | Maison / Appartement |
| `surface_m2` | float | |
| `nb_pieces` | float | |
| `bouquet_eur` | float | Versement initial |
| `rente_mensuelle_eur` | float | |
| `rente_annuelle_eur` | float | |
| `ratio_bouquet_rente` | float | |
| `cout_annuel_total_eur` | float | |
| `age_vendeur` | float | 15 valeurs manquantes (~10%) |
| `sexe_vendeur` | str | F / H / Femme / Homme — normaliser |
| `ville` | str | |
| `dpe` | str | 7 valeurs manquantes (~5%) |
| `lien_annonce` | str | 147 valeurs manquantes (~97%) |
| `source` | str | Site de collecte |

---

## Pipeline d'exécution (ordre obligatoire)

```
00_eda_collecte.ipynb       → valide la qualité des données
        ↓
01_dvf_prix_m2.ipynb        → génère dvf_prix_m2_par_cp.csv  [3-8 min]
        ↓
02_enrichissement.ipynb     → génère dataset_enrichi.csv
        ↓
03_mortalite.ipynb          → génère esperance_vie.csv/.json
        ↓
04_jonctions.ipynb          → analyse des jointures (pas d'output fichier)
        ↓
05_monte_carlo.ipynb        → À CRÉER — simulation Monte Carlo
```

---

## Jointures implémentées

### 1. Collecte × DVF — clé : `code_postal`
- Résultat : `valeur_venale_dvf = surface_m2 × prix_m2_retenu`
- `prix_m2_retenu` = prix/m² spécifique au type de bien (Maison ou Appartement) si dispo, sinon médian
- Couverture : ~90%+ des annonces

### 2. Collecte × Zonage ABC — clé : `code_postal ≈ code_insee[:5]`
- ⚠️ Jointure **approchée** : code INSEE ≠ code postal
- Mode majoritaire par CP en cas d'ambiguïté
- Résultat : `zone_abc` (A bis / A / B1 / B2 / C) → `tension_marche` (5→1)
- Amélioration possible : table de correspondance CP ↔ INSEE (data.gouv.fr)

### 3. Collecte × Espérance de vie — clé : `(age_vendeur, sexe_vendeur)`
- Normalisation sexe : F/Femme → "F", H/Homme → "H"
- Résultat : `esperance_residuelle` en années
- Couverture : ~90% (limité par NaN sur age_vendeur et sexe_vendeur)

### 4. Collecte × Mortalité (qx) — usage prévu dans Monte Carlo
- Jointure **séquentielle** : on traverse qx(age), qx(age+1), ... pour calculer P(survie N ans)
- Source : `3_Quotients_mortalite.xlsx`

---

## Variables dérivées créées dans dataset_enrichi.csv

| Variable | Calcul | Usage |
|----------|--------|-------|
| `dept` | `code_postal[:2]` | Regroupement géo |
| `valeur_venale_dvf` | `surface_m2 × prix_m2_retenu` | Référence marché |
| `ratio_bouquet_vv` | `bouquet_eur / valeur_venale_dvf` | % décote initiale |
| `rendement_rente_vv` | `rente_annuelle_eur / valeur_venale_dvf` | Rendement locatif implicite |
| `tension_marche` | mapping zone_abc → 1-5 | Variable ordinale marché |
| `sexe_code` | F→0, H→1 | Encodage modélisation |
| `type_viager_code` | Occupé→0, Libre→1, À terme→2 | Encodage |
| `etat_bien_code` | Mauvais→0 … Neuf→4 | Encodage ordinal |
| `dpe_code` | G→0 … A→6 | Encodage ordinal |
| `esperance_residuelle` | table INSEE 2021 | Durée résiduelle estimée |

---

## État d'avancement

- [x] `00_eda_collecte.ipynb` — EDA complète avec visualisations (matplotlib/seaborn)
- [x] `01_dvf_prix_m2.ipynb` — lecture chunked DVF, agrégation, diagnostic couverture
- [x] `02_enrichissement.ipynb` (+ `02b_patch`) — 3 jointures + variables dérivées + export
- [x] `03_mortalite.ipynb` — parsing INSEE, validation, fonction `get_esperance()`
- [x] `04_jonctions.ipynb` — analyse couverture toutes jointures + recommandations
- [x] `05_monte_carlo.ipynb` — MC 10 000 trajectoires/annonce, tables T2, sensibilité 3×3
- [x] `06_correcteur_departemental.ipynb` — correcteur qx départemental (impact marginal)
- [x] `07_modelisation_comparative.ipynb` — **v3** : déterministe / MC / Ridge-Lasso-ENet / Cox
- [x] `08_simulation_baremes.ipynb` — **v3** : barèmes CGI 669 vs actuariel T2, 5 000 synthétiques
- [x] `09_decote_occupation.ipynb` — **v2** : décote d'occupation, prime implicite
- [ ] MVP Streamlit — prochaine étape

---

## ⚠️ CONVENTIONS CRITIQUES — cible et sémantique (correctif du 06/07/2026)

Deux bugs majeurs ont été corrigés le 06/07/2026 (sauvegarde pré-correction dans
`_backup_avant_correction_20260706/`) :

1. **Cible inversée (nb05→07→08→09)** : l'export nb05 arrondissait tout à
   l'entier (`.round(0)`) → `ratio_cout_vv` quantifié à {0,1,2}. Le nb07 le
   « recalculait » comme `(prime_median + vv)/vv`. Or **`prime_median = VV − coût`**
   (gain acheteur), donc cette formule donnait `2 − coût/VV` : cible inversée
   (corr = −1,0 exacte). Vraie médiane : **0,514**, pas 1,486. L'« écart de
   72 pts » de nb08/09 v1 était un artefact.
2. **Loader T2 du nb09** : chaque génération apparaît 3 fois dans T2.xlsx
   (qx / survivants / espérance de vie). Le loader v1 gardait le **dernier**
   bloc (espérance !) → qx quasi nuls, fa ≈ 22, durées simulées = 55 ans pour
   100 % des lignes. Corrigé : première occurrence uniquement (comme nb05/nb08).

**Conventions à respecter partout :**
- `prime_* = VV − coût` (gain acheteur, positif = favorable acheteur)
- `ratio_cont = cost_median / vv` (plus bas = plus favorable acheteur)
- `prob_acheteur_gagne = P(coût < VV)` (même sémantique dans 05, 08 et 09)
- Export CSV : montants arrondis à l'euro, ratios/probas à 4 décimales — jamais `.round(0)` global
- Parsing T2 : toujours dédupliquer les générations (keep='first')

**Chiffres de référence corrigés (vérifiés le 06/07/2026, post ré-exécution)** :
réel coût/VV_libre = 0,514 ; réel coût/VV_occupée estimée ≈ 0,89 ;
barème synthétique CGI = 0,771 ; actuariel = 0,693 ; libres réels (n=11) ≈ 0,80 ;
prime implicite (rente affichée vs rente barème CGI, fa corrigé) : médiane −50,8 %
(N = 127, P5/P95 −81,1 %/+85,2 %), 15,7 % des annonces au-dessus du barème —
ne citer que médiane et quantiles (moyenne inutilisable : outliers, std 275 %).
Lecture : une fois l'occupation pricée, le marché est proche de l'équilibre
actuariel ; les viagers libres collent au barème ; les rentes affichées sont
majoritairement SOUS la rente barème CGI (la conclusion inverse de la v1 venait
du fa ≈ 22 du bug loader T2). Nuance : la nue-propriété CGI (fiscale) est plus
haute que la nue-propriété économique → la rente « barème CGI » est structurellement
gonflée ; pour l'alerte MVP, préférer le barème actuariel reconstruit (nb08).

---

## Prochaine étape — après correction

1. **Ré-exécuter dans le .venv** : 05 → 06 → 07 → 08 → 09 (les CSV
   `mc_resultats_central.csv` et `mc_sensibilite.csv` ont déjà été régénérés
   à l'identique — réplication vérifiée écart 0,0 — mais les figures, les
   sorties inline et `modelisation_comparative_resultats_v2.csv` /
   `simulation_baremes_synthetique.csv` / `simulation_nb09_variante_A.csv`
   doivent être régénérés).
2. Mettre à jour les rapports docx (rapport_analyse_final, rapport technique)
   avec les chiffres corrigés.
3. MVP Streamlit (cœur actuariel + MC pré-calculé, prime implicite en alerte).

---

## Conventions de code

- `ROOT = Path().resolve().parent` — racine du projet depuis les notebooks
- `DATA = ROOT / "data"` — dossier données
- `dtype={"code_postal": str}` — toujours sur le chargement Excel/CSV
- `df["code_postal"] = df["code_postal"].astype(str).str.zfill(5)` — normalisation CP
- Filtrage collecte : `df[df["id_annonce"].astype(str).str.startswith("VGR", na=False)]`
- Encodage export CSV : `encoding="utf-8-sig"` (compatibilité Excel Windows)
