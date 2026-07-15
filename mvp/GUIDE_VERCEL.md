# Mettre Kairos Viager en ligne, gratuitement (Vercel)

Guide pas à pas, sans terminal, sans installation. Compte ~15 minutes la première fois.

---

## La méthode retenue, et pourquoi

On passe par **GitHub + Vercel**, tout dans le navigateur.

- **GitHub** = un espace de stockage en ligne pour tes fichiers (un « dépôt »).
- **Vercel** = l'hébergeur : il lit ton dépôt GitHub et publie le site sur une adresse `https://...vercel.app`.

Pourquoi ce choix plutôt que la ligne de commande (`vercel deploy`) :

1. **Zéro terminal, zéro installation** — tout se fait par glisser-déposer et clics.
2. **Un seul identifiant** — on crée le compte Vercel *avec* le compte GitHub.
3. **Adapté à un mémoire** : à chaque fois que tu mets à jour un fichier sur GitHub, Vercel **republie le site tout seul**. Utile quand tu rafraîchiras les données DVF (avril / octobre). Tu gardes aussi un historique des versions.

Le site est **100 % statique** (le moteur Python tourne dans le navigateur via Pyodide) : aucun serveur à configurer.

**Ce que tu déposes** : le contenu du dossier `mvp/deploy_vercel/` que j'ai préparé — rien d'autre.
Il contient : `index.html`, `app.js`, `kairos-viager.svg`, `viager_core.py` et le dossier `referentiels/` (4 fichiers JSON).

**Limites du gratuit (tier « Hobby »)** — tu es très loin de les atteindre : 100 Go de bande passante/mois et 250 Mo max par déploiement (ton site pèse 2,3 Mo).

---

## Étape 1 — Créer un compte GitHub

1. Va sur **https://github.com/signup**
2. Renseigne ton e-mail, un mot de passe, un nom d'utilisateur (ex. `dguerineau`). Ce nom apparaîtra dans l'adresse du dépôt, pas forcément dans celle du site.
3. Valide l'e-mail de confirmation.

> Si tu as déjà un compte GitHub, connecte-toi et passe à l'étape 2.

---

## Étape 2 — Créer le dépôt et y déposer les fichiers

1. En haut à droite de GitHub, clique le **+** puis **New repository**.
2. **Repository name** : par exemple `kairos-viager`.
3. Coche **Private** (ton mémoire reste privé — Vercel pourra quand même le lire) *ou* Public, comme tu préfères.
4. **Ne coche rien d'autre** (pas de README, pas de .gitignore). Clique **Create repository**.
5. Sur la page qui s'affiche, repère la ligne « …or **uploading an existing file** » et clique **uploading an existing file**.
6. Ouvre le dossier `mvp/deploy_vercel/` sur ton ordinateur. **Sélectionne tout ce qu'il contient** (les 4 fichiers *et* le dossier `referentiels`), puis **glisse-le** dans la zone de dépôt de GitHub.

   ⚠️ Important : dépose **le contenu** du dossier, pas le dossier `deploy_vercel` lui-même. À la fin, `index.html` doit être à la racine du dépôt (visible directement, pas dans un sous-dossier). Le dossier `referentiels/`, lui, doit rester un sous-dossier.
7. En bas, clique **Commit changes**.

Tu dois voir dans le dépôt : `index.html`, `app.js`, `kairos-viager.svg`, `viager_core.py` et le dossier `referentiels`.

---

## Étape 3 — Créer le compte Vercel et importer le dépôt

1. Va sur **https://vercel.com/signup**
2. Choisis **Continue with GitHub** et autorise la connexion. (C'est ce qui te permet de n'avoir qu'un seul identifiant.)
3. Choisis le plan **Hobby** (gratuit) si on te le demande.
4. Sur le tableau de bord, clique **Add New… → Project**.
5. Vercel affiche tes dépôts GitHub. À côté de `kairos-viager`, clique **Import**.
   - Si le dépôt n'apparaît pas : clique **Adjust GitHub App Permissions** et autorise Vercel à voir ce dépôt.
6. Écran de configuration :
   - **Framework Preset** : laisse **Other** (Vercel le détecte seul pour un site statique).
   - **Root Directory** : laisse `./` (la racine — c'est là qu'est ton `index.html`).
   - Ne touche pas aux réglages de build.
7. Clique **Deploy**.

Attends ~30 secondes. Une animation « Congratulations » apparaît avec un aperçu du site.

---

## Étape 4 — Vérifier le site en ligne

1. Clique **Continue to Dashboard**, puis sur le lien de ton site (`https://kairos-viager-xxxx.vercel.app`).
2. Au premier chargement, l'appli télécharge Pyodide + numpy (≈ 10-15 Mo) : **laisse 10-20 secondes**, c'est normal. Ensuite c'est mis en cache.
3. Teste une analyse (code postal 33000, maison 70 m², etc.) pour confirmer que les résultats s'affichent.

Si l'écran reste bloqué sur « Chargement… » : ouvre la console du navigateur (touche F12 → onglet *Console*) et note le message d'erreur — le plus souvent c'est un fichier manquant (un JSON mal déposé à l'étape 2).

---

## Étape 5 — Mettre à jour le site plus tard

Quand tu régénères les référentiels (nouvelle publication DVF) ou modifies un fichier :

1. Sur GitHub, ouvre le dépôt → le fichier concerné → l'icône **crayon** (ou **Add file → Upload files** pour remplacer plusieurs fichiers).
2. Dépose la nouvelle version, **Commit changes**.
3. Vercel **republie automatiquement** en ~30 s. Aucune manip côté Vercel.

Tu gardes ainsi un historique de chaque version — pratique pour la traçabilité de ton mémoire.

---

## Option : une adresse plus propre

Par défaut l'adresse est `kairos-viager-xxxx.vercel.app`. Dans Vercel → **Settings → Domains**, tu peux la renommer (ex. `kairos-viager.vercel.app`) si le nom est libre, ou brancher un nom de domaine à toi si tu en as un.
