# Consulting Project — Objectiver et sécuriser l'investissement en viager par l'analyse de données

**Auteure :** Diane Guérineau
**Cadre :** Consulting Project DIGI5, Epitech Digital School, 2025-2026 — Master of Science Expert en Management des Systèmes d'Information (RNCP35284)
**Type de mémoire :** mémoire de projet (MVP central), justifié en introduction
**Dépôt du projet :** https://github.com/Diane3396/memoire-consulting-viager.git
**MVP déployé :** https://kairos-viager.vercel.app/ (voir `README_MVP.md`)

## Problématique

Le viager immobilier est juridiquement mature et structurellement adapté au vieillissement de la population, mais reste marginal (moins de 1 % des transactions). La thèse du mémoire : la lacune est **informationnelle** — aucune donnée publique structurée sur les transactions viagères n'existe, et les barèmes professionnels produisent un prix unique qui ne dit rien du risque porté par l'acheteur. Le projet y répond en trois temps : constitution d'un jeu de données inédit, pipeline de modélisation comparative, MVP d'aide à la décision.

## Livrables (dossier `00_RENDUS/`)

| Fichier | Contenu |
|---|---|
| `MEMOIRE_CONSULTING_PROJECT_GUERINEAU_v3_20260715.docx` | Mémoire complet (~26 700 mots hors annexes) |
| `ANNEXES_MEMOIRE_GUERINEAU_v2_20260715.docx` | Annexes A à H (protocole, résultats, spec MVP, retours utilisateurs, fiches juridiques, gouvernance qualité, bilan de compétences RNCP) |
| `Revue_litterature_viager_GUERINEAU.docx` | Revue de littérature (livrable intermédiaire) |
| `Kairos Viager….html` | Capture hors-ligne du MVP |
| `README_MVP.md` / `README_PROJET.md` | Ces documents |

## Arborescence du projet

```
CONSULTING PROJECT/
├── 00_RENDUS/                  # Livrables finaux (voir ci-dessus)
├── 1. gestion de projet_suivi/ # Suivi Notion (exports), rapport technique, suivi pipeline (xlsx)
├── data/                       # Données sources et produites (voir ci-dessous)
├── modélisation/               # Pipeline de notebooks 00 → 09 + figures + requirements.txt
├── mvp/                        # Application Kairos Viager (voir README_MVP.md)
├── redaction/                  # Sources du mémoire (memoire_md/ = source de vérité) + docx générés
├── revue de littérature/       # Corpus documentaire (INSEE, DREES, CREDOC, OCDE, CAE, Légifrance…)
└── péda/                       # Référentiels pédagogiques (syllabus, grille RNCP)
```

## Données

- **Collecte manuelle d'annonces viagères** selon un protocole documenté (annexe B) : `data/collecte_viager_GUERINEAU.xlsx` — premier jeu de données structuré de ce type.
- **DVF** (Demandes de valeurs foncières, data.gouv.fr) : prix de référence au m², millésimes 2021-2025.
- **Tables de mortalité générationnelles T2-2026 INSEE** (`data/T2.xlsx`) : quotients de mortalité par génération et sexe. Attention : 3 blocs par génération dans le fichier, toujours dédupliquer (`keep='first'`).
- **Zonage ABC** (tension locative) : data.gouv.fr.

## Pipeline de modélisation (`modélisation/`, notebooks 00 → 09)

| Notebook | Rôle |
|---|---|
| `00_eda_collecte` | Analyse exploratoire de la collecte |
| `01_dvf_prix_m2` | Prix de référence au m² par code postal (DVF) |
| `02_enrichissement` (+ `02b`) | Enrichissement des annonces (prix m², zonage) |
| `03_mortalite` | Construction des courbes de survie (T2-2026) |
| `04_jonctions` | Jonction annonces × référentiels |
| `05_monte_carlo` | Simulation Monte Carlo des durées et coûts |
| `06_correcteur_departemental` | Correcteur géographique |
| `07_modelisation_comparative` | Comparaison déterministe / MC / Ridge-Lasso / Cox |
| `08_simulation_baremes` | Reconstruction des barèmes (CGI vs actuariel) |
| `09_decote_occupation` | Décote d'occupation et prime implicite du marché |

Reproduction : environnement Python via `modélisation/requirements.txt` (venv fourni), exécution dans l'ordre 00 → 09. Un audit qualité complet (juillet 2026) a corrigé deux anomalies structurantes (cible inversée, chargement des tables T2) ; la démarche est documentée au §2.6 du mémoire et en annexe G.

## Résultats clés (chiffres vérifiés post-audit)

- Le marché intègre la décote d'occupation : ratio coût/valeur vénale médian de **0,514** en valeur libre et **0,885** en valeur occupée.
- Le barème professionnel est **juste en médiane mais aveugle au risque** : entre P10 et P90 des durées simulées, un même contrat dure 6 à 19 ans ; le coût au P95 dépasse le coût médian de 24 %.
- Prime implicite du marché vs barème fiscal CGI : médiane **−50,8 %** (N = 127 ; dispersion P5/P95 de −81 % à +85 % — seuls médiane et quantiles sont interprétables).
- Les modèles entraînés sur données synthétiques **ne transfèrent pas** vers les données réelles (R² négatif) : c'est ce qui valide la nécessité de la collecte réelle.
- La simulation de **Monte Carlo** est retenue comme cœur méthodologique : seule à restituer la distribution complète des coûts.

## Gestion de projet et qualité

- **Outil de gestion** : Notion partagé tout au long de l'année (lien en annexe A du mémoire), rétro-planning et jalons datés ; suivi du pipeline dans `1. gestion de projet_suivi/SUIVI_PIPELINE_VIAGER_GUERINEAU.xlsx`.
- **Source de vérité rédactionnelle** : `redaction/memoire_md/` (v2 + fichiers v3), assemblage en docx via pandoc. Toute modification passe par ces fichiers .md.
- **Source de vérité narrative** : `redaction/RECIT_CENTRAL_MEMOIRE_20260706.docx` (chiffres de référence).
- **Tests** : 37 contrôles de recette sur le moteur (`mvp/test_viager_core.py`), contrôle d'intégrité au déploiement (`mvp/deploy_check.py`), deux vagues de tests utilisateurs (annexe E).

## Éthique et conformité

Considérations éthiques et RGPD traitées au §2.7 du mémoire : données d'annonces publiques sans identification des vendeurs, aucun traitement de données de santé, MVP sans collecte de données (calcul entièrement dans le navigateur).
