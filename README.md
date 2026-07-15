# Consulting Project — Modélisation du viager (Kairos Viager)

Mémoire de fin d'études — EPITECH Digital School, Expert en Management des Systèmes d'Information.
Auteur : Diane Guérineau.

Ce dépôt contient le projet : livrables finaux, gestion de projet, revue de littérature, pipeline de modélisation (notebooks), données dérivées et MVP.

## Structure du dépôt

| Dossier | Contenu |
|---|---|
| `00_RENDUS/` | Livrables finaux : mémoire, annexes et revue de littérature (PDF), READMEs du projet et du MVP |
| `1. gestion de projet_suivi/` | Suivi de projet, rapport technique, pipeline de collecte |
| `revue de littérature/` | Revue de littérature et sources |
| `data/` | Données dérivées et référentiels légers (les données brutes volumineuses ne sont pas versionnées — voir ci-dessous) |
| `modélisation/` | Notebooks Jupyter du pipeline : EDA, jonctions, Monte Carlo, correcteur départemental, modélisation comparative, simulation de barèmes, décote d'occupation |
| `mvp/` | MVP : moteur de calcul (`viager_core.py`), référentiels JSON, maquettes, version déployable |

Le site du MVP est versionné séparément : https://github.com/Diane3396/site

## Données

### Données versionnées (dans `data/`)
Datasets dérivés produits par le pipeline (`dataset_enrichi.csv`, `dvf_prix_m2_par_cp.csv`, résultats Monte Carlo `mc_*.csv`), tables de mortalité INSEE retraitées (`*.xlsx`), espérances de vie, zonage ABC, collecte d'annonces viager nettoyée.

### Données brutes non versionnées (trop volumineuses pour GitHub, ~6,5 Go)
Ces fichiers sont de l'open data public, téléchargeables librement :

| Fichier | Source | Lien |
|---|---|---|
| `ValeursFoncieres-2021.txt` à `-2025.txt` | DVF — data.gouv.fr | https://www.data.gouv.fr/datasets/demandes-de-valeurs-foncieres |
| `dvf_Demandes de valeurs foncières géolocalisées.csv` | DVF géolocalisées — data.gouv.fr | https://www.data.gouv.fr/datasets/demandes-de-valeurs-foncieres-geolocalisees |
| `DVF_PLUS_2026_1_CSV_*.7z.*` | DVF+ — Cerema | https://datafoncier.cerema.fr |

Le détail du sourcing (dictionnaires de données, retraitements) est documenté dans `data/Sourcing des data.xlsx`.

Pour réexécuter le pipeline complet depuis les données brutes : télécharger ces fichiers et les placer dans `data/` avec les noms indiqués ci-dessus. Les notebooks s'exécutent ensuite dans l'ordre de leur numérotation (`modélisation/00_...` à `09_...`).

## Reproduire l'environnement

```bash
python -m venv .venv
.venv\Scripts\activate        # Windows
pip install -r requirements.txt
jupyter lab
```

## Note

Les supports pédagogiques EPITECH, les archives de travail intermédiaires, les sources de rédaction et les documents de travail sont volontairement exclus du dépôt (voir `.gitignore`). Les livrables finaux sont dans `00_RENDUS/`.
