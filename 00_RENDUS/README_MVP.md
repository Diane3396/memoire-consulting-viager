# Kairos Viager — README du MVP

**Application déployée :** https://kairos-viager.vercel.app/
**Dépôt du code :** https://github.com/Diane3396/site
**Auteure :** Diane Guérineau — Consulting Project DIGI5, Epitech Digital School, 2025-2026
**Slogan :** « Le bon choix, au bon moment »

## Objectif

Kairos Viager répond à la question d'un acheteur particulier : « Ce projet de viager est-il un bon investissement ? ». L'outil positionne chaque annonce par rapport au marché observé et quantifie le risque que les barèmes professionnels ne montrent pas : au lieu d'un prix unique, il restitue une distribution complète des coûts (10 000 scénarios Monte Carlo), un score de fiabilité, un TRI par scénario et des alertes juridiques.

## Architecture

Site statique HTML/CSS/JS exécutant le moteur actuariel Python **directement dans le navigateur** via Pyodide (WebAssembly). Ce choix garantit :

- **Confidentialité** : aucune donnée saisie ne quitte l'appareil de l'utilisateur (pas de backend, pas de base de données) ;
- **Cohérence** : le même fichier `viager_core.py` sert aux tests locaux et à la production (identité vérifiée au centime près) ;
- **Coût nul** : hébergement statique gratuit (Vercel).

## Arborescence (`mvp/`)

```
mvp/
├── viager_core.py           # Moteur actuariel (source unique de vérité)
├── test_viager_core.py      # Recette : 37 contrôles (python test_viager_core.py)
├── deploy_check.py          # Contrôle d'intégrité avant déploiement
├── build_referentiels.py    # Reconstruction des référentiels (à relancer à chaque millésime DVF, avril/octobre)
├── referentiels/            # qx.json, zones.json, marche.json, prix_cp.json
├── site/                    # Site déployé (index.html, app.js, viager_core.py, referentiels/)
└── deploy_vercel/           # Copie de déploiement (vérifier sa synchronisation avant tout déploiement)
```

## Fonctionnalités du moteur

- **Contrats couverts** : viager occupé, viager libre, vente à terme ; une ou deux têtes (avec réversion paramétrable).
- **Tables de mortalité** : T2-2026 INSEE (tables générationnelles par sexe), âges 60 à 104 ans.
- **Simulation** : Monte Carlo 10 000 scénarios (« Modèle Kairos »), comparée systématiquement au barème actuariel classique (jamais au barème fiscal CGI 669, inadapté à la décision d'achat).
- **Score /100** : 35 points prix + 30 risque + 20 rendement + 15 confiance des données.
- **Indicateurs** : écart au juste prix, courbe de point de bascule (année où l'opération devient défavorable), TRI avec revalorisation de rente paramétrable (défaut 0 %), scénario de stress « jusqu'à 105 ans ».
- **Paramètres de coût** : bouquet, rente, travaux, frais d'agence (inclus/non inclus/inconnu, avec alerte), frais d'acquisition forfaitaires 8 % de la valeur vénale de référence.
- **Alertes juridiques** : affichées hors score (aléa, article 1975 du Code civil, lésion, DUH vs usufruit, etc.).

## Référentiels

| Fichier | Contenu | Source |
|---|---|---|
| `qx.json` | Quotients de mortalité par génération et sexe | T2-2026 INSEE |
| `prix_cp.json` | Prix au m² par code postal | DVF (build long, `build_referentiels.py`) |
| `zones.json` | Zonage tension locative ABC | data.gouv.fr |
| `marche.json` | Distribution des primes observées (n = 119 annonces) | Collecte du mémoire |

## Tests et déploiement

1. `python test_viager_core.py` (depuis `mvp/`, `T2.xlsx` dans `../data/`) — 37 contrôles attendus PASS : facteurs d'annuité vs barème, deux têtes, annuité certaine, exemple de référence, frais d'agence, âges 101-104, cas limites.
2. `python deploy_check.py` — copie les référentiels dans `site/`, vérifie l'identité des deux `viager_core.py` et la validité des JSON.
3. Test local : `python -m http.server 8000` depuis `site/` (jamais en `file://`, fetch bloqué).
4. **Règle anti-cache** : à chaque modification d'`app.js`, incrémenter le paramètre de version dans `index.html` (`app.js?v=AAAAMMJJ-n`). Version courante : `20260715-1`.

## Démarche d'itération

Le MVP a été développé par passes successives documentées (juillet 2026), chacune déclenchée par des tests utilisateurs réels : deux vagues de retours (grille en annexe E du mémoire), ayant conduit notamment à la clarification du vocabulaire (« opération favorable/défavorable »), au traitement du cas bouquet supérieur à la valeur occupée, à l'ajout des frais d'agence et de la surface habitable, à l'extension de l'âge à 104 ans et à l'adaptation mobile complète.

## Limites connues (assumées et documentées)

- Le terrain, les balcons/terrasses/piscines ne sont pas valorisés (absents de DVF) : l'utilisateur peut corriger via le champ « valeur du bien ».
- La revalorisation de rente est paramétrable mais fixée à 0 % par défaut.
- L'outil est une aide à la décision, pas un conseil en investissement : chaque chiffre est affiché avec son incertitude.
