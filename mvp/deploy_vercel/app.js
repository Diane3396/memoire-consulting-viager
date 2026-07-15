/* Kairos Viager — application statique.
   Le moteur est viager_core.py, exécuté DANS le navigateur via Pyodide :
   aucun backend, aucun recalcul JS — une seule implémentation des formules. */
"use strict";

const ETAT = { pyodide: null, prix: null, zones: null, pret: false, dernierPayload: null };
const $ = (id) => document.getElementById(id);
const eur = (x) => Math.round(x).toLocaleString("fr-FR") + " €";
const pct = (x, d = 1) => (x * 100).toFixed(d).replace(".", ",") + " %";
const chances = (p) => {           // langage humain, jamais « 0 chance sur 10 »
  const n = Math.round(p * 10);
  if (n <= 0) return "moins d'une chance sur dix";
  if (n >= 10) return "plus de neuf chances sur dix";
  return `environ ${n} chance${n > 1 ? "s" : ""} sur dix`;
};

/* ══════════════ Initialisation ══════════════ */
async function init() {
  const maj = (t) => { $("chargement-texte").textContent = t; };
  try {
    maj("Chargement des données publiques…");
    const [qx, marche, zones, prix] = await Promise.all([
      fetch("referentiels/qx.json").then(r => r.json()),
      fetch("referentiels/marche.json").then(r => r.json()),
      fetch("referentiels/zones.json").then(r => r.json()),
      fetch("referentiels/prix_cp.json").then(r => r.ok ? r.json() : null).catch(() => null),
    ]);
    ETAT.zones = zones.zones;
    ETAT.prix = prix ? prix.prix : null;
    ETAT.coefsPieces = prix ? (prix.coefs_pieces || null) : null;  // absent des anciens référentiels : coef 1
    ETAT.marcheStats = marche.meta ? marche.meta.stats : null;     // médiane des primes observées (cible de négo marché)

    maj("Démarrage du moteur de calcul…");
    ETAT.pyodide = await loadPyodide({ indexURL: "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/" });
    maj("Chargement des outils statistiques…");
    await ETAT.pyodide.loadPackage("numpy");

    maj("Installation du moteur actuariel…");
    const core = await fetch("viager_core.py").then(r => r.text());
    ETAT.pyodide.FS.writeFile("viager_core.py", core);
    ETAT.pyodide.globals.set("QX_STR", JSON.stringify(qx));
    ETAT.pyodide.globals.set("MARCHE_STR", JSON.stringify(marche));
    await ETAT.pyodide.runPythonAsync(`
import json
import viager_core as vc
TABLES = vc.Tables.from_dict(json.loads(QX_STR)["qx"])
MARCHE = json.loads(MARCHE_STR)["primes"]

def analyse(payload):
    p = json.loads(payload)
    cfg = dict(vc.CONFIG); cfg.update(p.get("config", {}))
    b = p["bien"]
    bien = vc.Bien(
        vv_libre=b["vv_libre"], vv_basse=b["vv_basse"], vv_haute=b["vv_haute"],
        loyer_annuel=b["vv_libre"] * vc.rendement_bande(b["prix_m2"], cfg),
        source_vv=b["source_vv"], loyer_est_fallback=True,
        n_transactions=b.get("n_transactions"), tension_zone=b.get("tension_zone"),
        millesime=b.get("millesime", "DVF avril 2026"),
        tendance_annuelle=b.get("tendance"))
    c = p["contrat"]
    res = vc.analyser(
        TABLES, bien, type_viager=c["type_viager"], bouquet=c["bouquet"],
        rente_mensuelle=c["rente_mensuelle"], tetes=[tuple(t) for t in c["tetes"]],
        taux_reversion=c.get("taux_reversion", 1.0), duree_terme=c.get("duree_terme"),
        travaux=c.get("travaux", 0.0),
        frais_agence=c.get("frais_agence", 0.0),
        taxe_fonciere_payeur=c.get("taxe", "inconnu"),
        dpe_connu=c.get("dpe_connu", False), etat_connu=c.get("etat_connu", False),
        distribution_primes=MARCHE, config=cfg)
    return json.dumps(_sans_nan(res))

def _sans_nan(o):
    """NaN/inf -> None : NaN n'existe pas en JSON et ferait échouer JSON.parse
    côté navigateur (cas réel : bouquet >= valeur occupée => prime NaN)."""
    if isinstance(o, dict):
        return {k: _sans_nan(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_sans_nan(v) for v in o]
    if isinstance(o, float) and (o != o or o in (float("inf"), float("-inf"))):
        return None
    return o
`);
    // test de recette au démarrage : fa(75,F) doit valoir 10,715
    const fa = await ETAT.pyodide.runPythonAsync(
      "vc.facteur_annuite(TABLES.survie(75,'F'), 0.04)");
    if (Math.abs(fa - 10.715) > 0.02) throw new Error("Recette moteur échouée : fa(75,F)=" + fa);

    ETAT.pret = true;
    masquerChargement();
    $("btn-analyser").disabled = false;
  } catch (e) {
    maj("Erreur au chargement : " + e.message);
    console.error(e);
  }
}

/* Masque l'écran de chargement une fois l'apparition en tourbillon du logo
   terminée (1,5 s) : l'animation d'entrée n'est jamais coupée en plein vol. */
function masquerChargement() {
  const APPARITION = 1700;   // tourbillon 1,5 s + marge
  const attente = Math.max(0, APPARITION - performance.now());
  setTimeout(() => {
    $("chargement").style.opacity = "0";
    setTimeout(() => { $("chargement").style.display = "none"; }, 500);
  }, attente);
}

/* ══════════════ Lecture et validation du formulaire ══════════════ */
function lireFormulaire() {
  const err = [];
  const num = (id) => parseFloat(($(id).value || "").replace(/\s/g, "").replace(",", "."));
  const cp = ($("cp").value.match(/\d{5}/) || [null])[0];
  const surface = num("surface");
  const typeBien = $("type-bien").value;           // appartement | maison
  const typeViager = $("type-viager").value;       // occupe | libre | a_terme
  const bouquet = num("bouquet");
  const rente = num("rente");
  const vvUser = num("vv-user");
  const travaux = parseFloat($("travaux").value) || 0;
  // frais d'agence : comptés seulement si « non inclus » ET montant saisi ;
  // « je ne sais pas » (ou montant absent) déclenche une alerte, pas une hypothèse inventée
  const fraisAgence = $("frais-agence").value === "non" ? (num("frais-agence-montant") || 0) : 0;
  const nbTetes = parseInt($("nb-tetes").value);
  const tetes = [[parseInt($("age1").value), $("sexe1").value]];
  if (nbTetes === 2) tetes.push([parseInt($("age2").value), $("sexe2").value]);

  if (!cp && !(vvUser > 0)) err.push("Champ obligatoire * : code postal (5 chiffres), ou indiquez la valeur du bien.");
  if (!(surface >= 9 && surface <= 500)) err.push("Champ obligatoire * : surface habitable (entre 9 et 500 m²).");
  if (!(bouquet >= 0)) err.push("Champ obligatoire * : bouquet (0 accepté).");
  if (!(rente >= 0)) err.push("Champ obligatoire * : rente mensuelle (0 accepté si bouquet seul).");
  for (const [a] of tetes) if (!(a >= 60 && a <= 104)) err.push("Champ obligatoire * : âge du vendeur, entre 60 et 104 ans (limites des tables INSEE).");
  let dureeTerme = null;
  if (typeViager === "a_terme") {
    dureeTerme = parseInt($("duree-terme").value);
    if (!(dureeTerme >= 5 && dureeTerme <= 25)) err.push("Durée « à terme » entre 5 et 25 ans.");
  }

  // Valeur du bien : utilisateur > référentiel DVF (avec estimation DVF croisée)
  const pieces = parseInt($("pieces").value) || 0;
  let bien = null, refCp = (ETAT.prix && cp) ? ETAT.prix[cp] : null;
  // coefficient pièces (national, type × nb pièces) : affine le prix/m² du secteur ;
  // 1 si inconnu ou référentiel antérieur à la fonctionnalité.
  // Bins du référentiel : 1..8 — au-delà (9-12), on prend le plus grand bin disponible.
  let coefPieces = 1;
  if (pieces > 0 && ETAT.coefsPieces && ETAT.coefsPieces[typeBien]) {
    const table = ETAT.coefsPieces[typeBien];
    for (let k = Math.min(pieces, 8); k >= 1; k--) {
      if (table[String(k)]) { coefPieces = table[String(k)]; break; }
    }
  }
  const estimDvf = refCp ? surface * (refCp[typeBien] || refCp.median) * coefPieces : null;
  if (vvUser > 0) {
    bien = { vv_libre: vvUser, vv_basse: vvUser * 0.9, vv_haute: vvUser * 1.1,
             prix_m2: vvUser / surface, source_vv: "utilisateur",
             n_transactions: refCp ? refCp.n : null,
             tendance: refCp ? refCp.tendance_pct_an : null,
             vv_dvf_estimee: estimDvf, coef_pieces: coefPieces };
  } else if (refCp) {
    bien = { vv_libre: estimDvf, vv_basse: surface * refCp.p25 * coefPieces, vv_haute: surface * refCp.p75 * coefPieces,
             prix_m2: estimDvf / surface, source_vv: "dvf", n_transactions: refCp.n,
             tendance: refCp.tendance_pct_an,
             vv_dvf_estimee: estimDvf, coef_pieces: coefPieces };
  } else {
    err.push("Secteur absent du référentiel : indiquez la valeur du bien.");
  }
  if (bien) {
    if (bouquet >= bien.vv_libre) err.push("Bouquet ≥ valeur du bien : vérifiez la saisie.");
    bien.tension_zone = (ETAT.zones && cp) ? (ETAT.zones[cp] || null) : null;
    bien.type_bien = typeBien;   // utilisé pour la note terrain (maison) des hypothèses
  }

  const config = {
    taux_actualisation: parseFloat($("taux").value),
    indexation_rente: num("indexation") / 100 || 0,
    revalorisation_bien: parseFloat($("reval").value) / 100,
  };
  return { err, payload: { bien, contrat: {
      type_viager: typeViager, bouquet, rente_mensuelle: rente, tetes, travaux,
      frais_agence: fraisAgence,
      taux_reversion: nbTetes === 2 ? parseFloat($("reversion").value) : 1.0,
      duree_terme: dureeTerme, taxe: $("taxe").value,
      dpe_connu: $("dpe").value !== "inconnu", etat_connu: $("etat").value !== "inconnu",
    }, config } };
}

/* ══════════════ Analyse ══════════════ */
async function analyser() {
  if (!ETAT.pret) return;
  const { err, payload } = lireFormulaire();
  const zone = $("erreurs");
  if (err.length) { zone.innerHTML = err.map(e => "• " + e).join("<br>"); zone.style.display = "block"; return; }
  zone.style.display = "none";
  ETAT.dernierPayload = payload;
  $("btn-analyser").textContent = "Calcul en cours…"; $("btn-analyser").disabled = true;
  try {
    ETAT.pyodide.globals.set("PAYLOAD", JSON.stringify(payload));
    const res = JSON.parse(await ETAT.pyodide.runPythonAsync("analyse(PAYLOAD)"));
    // frais d'agence non renseignés : alerte en tête (jamais d'hypothèse inventée)
    const choixFa = $("frais-agence").value;
    if (choixFa === "inconnu" || (choixFa === "non" && !(payload.contrat.frais_agence > 0))) {
      res.alertes.unshift({ code: "A8", niveau: "attention", titre: "Frais d'agence à clarifier",
        message: "L'annonce inclut-elle les frais d'agence dans le bouquet (mention « FAI ») ? S'ils s'ajoutent, votre mise de départ augmente d'autant : demandez le montant à l'agence et renseignez-le dans le formulaire pour un coût total complet." });
    }
    rendre(res);
    document.body.classList.add("mode-analyse");   // landing -> volet gauche + résultats
    allerSlide(0);                                  // le carrousel repart du score global
    const bloc = $("resultats");                    // rejoue l'animation d'apparition
    bloc.classList.remove("reveal"); void bloc.offsetWidth; bloc.classList.add("reveal");
    $("resultats").scrollIntoView({ behavior: "smooth", block: "start" }); // arriver sur la 1re carte de score, pas en haut du formulaire
  } catch (e) {
    zone.innerHTML = "Erreur de calcul : " + e.message; zone.style.display = "block";
  } finally {
    $("btn-analyser").textContent = "Analyser mon projet"; $("btn-analyser").disabled = false;
  }
}

/* ══════════════ Rendu ══════════════ */
const VERDICTS = {
  favorable:  { chip: "chip-fav", lib: "Conditions favorables",        c: "#1F8A5B" },
  standard:   { chip: "chip-att", lib: "À négocier avant de signer",   c: "#B07C1A" },
  defavorable:{ chip: "chip-def", lib: "Défavorable en l'état",        c: "#C4525E" },
};

function rendre(r) {
  const v = VERDICTS[r.score.verdict];
  const mc = r.monte_carlo;
  const probDepasse = mc.prob_cout_depasse_vv_ref;
  const refBien = r.entrees.type_viager === "libre" ? "la valeur du bien" : "la valeur du bien occupé";

  // jauge animée (demi-cercle : flag toujours 0)
  animerJauge(r.score.valeur, v.c);
  $("verdict-chip").className = "chip " + v.chip;
  $("verdict-chip").textContent = "● " + v.lib;

  // phrase verdict — deux idées, langage novice
  // fin() : le moteur sérialise NaN en null (JSON) ; isNaN(null) vaut false en JS,
  // d'où cette normalisation systématique avant tout test.
  const fin = (v) => (v == null ? NaN : v);
  const prime = fin(r.marche.prime_implicite), pctM = r.marche.percentile;
  let phrasePrix;
  if (isNaN(prime)) {
    // cas particulier : bouquet ≥ valeur occupée => la rente d'équilibre
    // n'existe pas (elle serait négative). On le dit AVEC les chiffres.
    phrasePrix = `le bouquet demandé (<b>${eur(r.entrees.bouquet)}</b>) dépasse à lui seul ${refBien} (<b>${eur(r.valeurs.vv_ref)}</b>) : il n'existe donc pas de rente d'équilibre, et chaque euro de rente creuse l'écart ; l'annonce est <b>au-dessus du prix d'équilibre quel que soit le montant de la rente</b>`;
  } else {
    phrasePrix = prime <= 0
      ? `le prix demandé (bouquet + rente) est <b>${pct(Math.abs(prime), 0)} en dessous</b> du prix d'équilibre`
      : `le prix demandé (bouquet + rente) est <b>${pct(prime, 0)} au-dessus</b> du prix d'équilibre`;
    if (pctM != null) {
      phrasePrix += pctM > 50
        ? ` ; mais sur ce marché, la plupart des annonces se négocient encore plus bas : celle-ci reste <b>plus chère que ${Math.round(pctM)} %</b> des annonces comparables`
        : `, parmi les <b>${Math.round(100 - pctM)} % les plus abordables</b> des annonces comparables`;
    }
  }
  // rendement en langage clair + phrase de réconciliation quand les signaux divergent
  const t50 = fin(r.tri.p50), t10 = fin(r.tri.p10), t90 = fin(r.tri.p90);
  const phraseRendement = isNaN(t50) || t50 < 0
    ? `au final, vous risquez de payer plus que ce que le bien vous rapporte : l'opération perd de l'argent dans le scénario le plus probable`
    : t50 < 0.03
      ? `environ <b>${pct(t50, 1)} par an</b>, moins qu'un placement sans risque (~3 %) : l'opération ne rémunère pas le risque pris`
      : `environ <b>${pct(t50, 1)} par an</b>, davantage qu'un placement sans risque (~3 %)`;
  const signauxOpposes = !isNaN(prime) && prime <= 0 && (probDepasse > 0.3 || isNaN(t50) || t50 < 0.02);
  // trois lignes hiérarchisées (étiquette + texte) plutôt qu'un paragraphe compact
  $("verdict-phrase").innerHTML =
    `<ul class="verdict-liste">` +
    `<li><span class="vl-tag">Prix</span><span>${phrasePrix}.</span></li>` +
    `<li><span class="vl-tag">Risque</span><span>${chances(probDepasse)} que l'opération finisse par vous coûter plus que ${refBien}.</span></li>` +
    `<li><span class="vl-tag">Rendement</span><span>${phraseRendement}.</span></li>` +
    `</ul>` +
    (signauxOpposes
      ? `<div class="vl-note"><b>Pourquoi ces signaux opposés ?</b> Les termes du contrat (bouquet, rente) sont corrects, mais une fois ajoutés les frais de notaire (${eur(r.valeurs.frais_acquisition)})${(r.entrees.frais_agence || 0) > 0 ? `, les frais d'agence (${eur(r.entrees.frais_agence)})` : ""}${(r.entrees.travaux || 0) > 0 ? ` et vos travaux (${eur(r.entrees.travaux)})` : ""}, le coût total se rapproche de la valeur du bien : la marge fond.</div>`
      : "");

  // tooltip TRI : jauge dynamique (échelle 0-8 %, seuils 2 % et 4 % — mêmes
  // seuils que les couleurs du KPI et du tableau des scénarios)
  const aideTri = $("aide-tri");
  if (aideTri) {
    const triPos = isNaN(t50) ? 0 : Math.max(0, Math.min(1, t50 / 0.08));
    aideTri.dataset.tip =
      `<b>Le rendement (TRI), simplement</b><br>C'est le « taux d'intérêt » équivalent de l'opération : ce que rapporte chaque année l'argent engagé (bouquet, frais, travaux, rentes), une fois le bien reçu en contrepartie, compté prudemment à sa valeur d'aujourd'hui.` +
      `<div class="tip-jauge"><div class="tip-piste">` +
      `<div class="tip-seg" style="width:25%;background:#C4525E"></div>` +
      `<div class="tip-seg" style="width:25%;background:#B07C1A"></div>` +
      `<div class="tip-seg" style="width:50%;background:#1F8A5B"></div>` +
      `<div class="tip-curseur" style="left:${(triPos * 100).toFixed(1)}%"></div></div>` +
      `<div class="tip-echelle"><span style="position:absolute;left:0">0 %</span><span style="position:absolute;left:25%;transform:translateX(-50%)">2 %</span><span style="position:absolute;left:50%;transform:translateX(-50%)">4 %</span><span style="position:absolute;right:0">8 %</span></div>` +
      `<div class="tip-legende">rouge : défavorable (&lt; 2 %) · orange : correct · vert : intéressant (&ge; 4 %). Cette annonce : <b>${isNaN(t50) ? "perte" : pct(t50, 1) + "/an"}</b></div></div>`;
  }

  // KPI
  $("kpi-cout").textContent = eur(mc.cout_p50);
  $("kpi-cout-sous").textContent = `dont frais de notaire estimés : ${eur(r.valeurs.frais_acquisition)}${(r.entrees.frais_agence || 0) > 0 ? ` et frais d'agence : ${eur(r.entrees.frais_agence)}` : ""}. Le plus souvent (8 cas sur 10), le coût final se situe entre ${eur(mc.cout_p10)} et ${eur(mc.cout_p90)}`;
  $("kpi-tri").textContent = isNaN(t50) ? "perte" : pct(t50, 1) + " /an";
  // la couleur porte le verdict (mêmes seuils que le tableau des scénarios)
  $("kpi-tri").className = "val " + (isNaN(t50) || t50 < 0.02 ? "mauvais" : t50 < 0.04 ? "moyen" : "bon");
  $("kpi-tri-sous").textContent = `repère : ~3 % pour un placement sans risque. Monte à ${isNaN(t10) ? "n.d." : pct(t10, 1)} si l'occupation est courte, descend à ${isNaN(t90) ? "une perte" : pct(t90, 1)} si elle se prolonge`;
  // lisible sans tooltip : « 33 % au-dessus » plutôt qu'un « +33 % » abstrait ;
  // si bouquet ≥ valeur occupée, l'écart n'est pas chiffrable mais son SENS est
  // certain : au-dessus du prix d'équilibre (affiché en rouge, expliqué en dessous)
  $("kpi-prime").textContent = isNaN(prime) ? "au-dessus"
    : `${pct(Math.abs(prime), 0)} ${prime >= 0 ? "au-dessus" : "en dessous"}`;
  $("kpi-prime").style.fontSize = "19px";
  // Couleur alignée sur la POSITION MARCHÉ (ce que dit le sous-texte) quand elle
  // est connue : être « sous le prix d'équilibre » n'est PAS un bon prix si l'offre
  // reste plus chère que la majorité des annonces comparables. Sinon : repli sur
  // l'écart à l'équilibre.
  $("kpi-prime").className = "val " + (
    isNaN(prime) ? "mauvais"
      : pctM != null ? (pctM > 60 ? "mauvais" : pctM > 40 ? "moyen" : "bon")
      : (prime > 0.05 ? "mauvais" : prime > 0 ? "moyen" : "bon"));
  $("kpi-prime-sous").textContent = isNaN(prime)
    ? `le bouquet (${eur(r.entrees.bouquet)}) dépasse à lui seul la valeur de référence (${eur(r.valeurs.vv_ref)}) : écart non chiffrable, mais défavorable`
    : "du prix d'équilibre (bouquet + rente)" + (pctM != null
      ? ` ; ${pctM > 50 ? `plus chère que ${Math.round(pctM)} % des annonces comparables` : `parmi les ${Math.round(100 - pctM)} % les plus abordables`}`
      : "");

  // comparatif barème professionnel / modèle data
  const ba = r.bareme, deuxTetes = r.entrees.tetes.length === 2;
  const renteEq = fin(ba.rente_equilibre_annuelle);
  $("bar-duree").innerHTML = `${ba.duree_retenue} ans<span class="m-norm"> (espérance de vie${deuxTetes ? " jointe" : ""})</span>`;
  $("bar-rente").innerHTML = (isNaN(renteEq) || renteEq <= 0) ? `<span class="m-norm">non calculable (bouquet ≥ valeur de référence)</span>` : `<span class="m-norm">rente d'équilibre : </span>${eur(renteEq / 12)} /mois`;
  $("bar-cout").innerHTML = `${eur(ba.cout_attendu)}<span class="m-norm"> (un seul chiffre)</span>`;
  $("mod-duree").innerHTML = `${Math.round(mc.duree_p50)} ans<span class="m-norm"> le plus probable (de ${Math.round(mc.duree_p10)} à ${Math.round(mc.duree_p90)})</span>`;
  $("mod-cout").innerHTML = `${eur(mc.cout_p50)}<span class="m-norm"> le plus probable</span>`;
  $("mod-fourchette").innerHTML = `${eur(mc.cout_p10)}<span class="m-norm"> à </span>${eur(mc.cout_p90)}`;
  $("mod-risque").textContent = pct(probDepasse, 0);
  $("mod-marche").innerHTML = pctM == null ? `<span class="m-norm">position marché indisponible</span>`
    : (pctM > 50 ? `<span class="m-norm">plus chère que </span>${Math.round(pctM)} %<span class="m-norm"> des annonces</span>` : `<span class="m-norm">parmi les </span>${Math.round(100 - pctM)} %<span class="m-norm"> les plus abordables</span>`);
  const ecartCout = mc.cout_p50 - ba.cout_attendu;
  $("compare-phrase").innerHTML =
    `<b>Comprendre la différence :</b> le « barème actuariel », c'est le calcul classique des professionnels du viager (notaires, agences ; le barème Daubry en est l'exemple le plus connu) :
     il suppose que le vendeur vit exactement son espérance de vie (${ba.duree_retenue} ans ici) et en déduit un coût unique de ${eur(ba.cout_attendu)}.
     Le modèle Kairos ajoute deux choses : il rejoue l'opération sur <b>10 000 durées de vie possibles</b> (méthode de Monte Carlo : personne ne vit « exactement » son espérance de vie),
     et il compare l'annonce aux annonces réellement observées sur le marché du viager.
     Résultat : un coût le plus probable ${ecartCout >= 0 ? "plus élevé" : "plus bas"} de <b>${eur(Math.abs(ecartCout))}</b> que le barème,
     et une information que le barème ne peut pas donner, la probabilité de payer au final plus que la valeur du bien : <b>${pct(probDepasse, 0)}</b>.`;

  // ── conseil de négociation ────────────────────────────────────────
  // Cible : rendre l'opération NEUTRE POUR L'ACHETEUR (coût total probable ≈ valeur
  // du bien, FRAIS DE NOTAIRE ET TRAVAUX INCLUS) — même référentiel que le verdict et
  // le graphique. L'"équilibre du barème" ignore ces frais : un contrat "à l'équilibre"
  // au barème peut rester perdant une fois les frais ajoutés (c'était l'incohérence).
  const negoVvRef = r.valeurs.vv_ref;
  const negoOverpay = mc.cout_p50 - negoVvRef;   // > 0 : coût probable au-dessus de la valeur => trop cher
  if (negoOverpay > 0.005 * negoVvRef) {
    const bqDem = r.entrees.bouquet, rtDem = r.entrees.rente_mensuelle;
    // facteur d'annuité déduit de la rente d'équilibre du barème (rente_neutre = (vv-bouquet)/fa)
    const faAnnuite = (negoVvRef > bqDem && renteEq > 0) ? (negoVvRef - bqDem) / renteEq : NaN;
    const negoOpts = [];
    const nouvBouquet = bqDem - negoOverpay;   // baisser le bouquet de X baisse le coût de X (montant certain)
    if (nouvBouquet > 0) {
      negoOpts.push(`<div class="nego-opt"><div class="lev">Levier 1 · le bouquet</div>
        <div class="pctc">−${pct(negoOverpay / bqDem, 0)}</div>
        <div class="cible">Proposer <b>${eur(nouvBouquet)}</b> au lieu de ${eur(bqDem)} (rente inchangée) : le coût total probable retombe au niveau de la valeur du bien (${eur(negoVvRef)}).</div></div>`);
    }
    if (!isNaN(faAnnuite) && faAnnuite > 0) {
      const baisseRenteM = (negoOverpay / faAnnuite) / 12;
      const nouvRenteM = rtDem - baisseRenteM;
      if (nouvRenteM > 0) {
        negoOpts.push(`<div class="nego-opt"><div class="lev">Levier ${negoOpts.length + 1} · la rente</div>
          <div class="pctc">−${pct(baisseRenteM / rtDem, 0)}</div>
          <div class="cible">Proposer <b>${eur(nouvRenteM)} /mois</b> au lieu de ${eur(rtDem)} (bouquet inchangé) : même effet, le coût total revient au niveau de la valeur du bien.</div></div>`);
      }
    }
    if (!negoOpts.length) {
      negoOpts.push(`<div class="nego-opt nego-opt-neutre"><div class="lev">Écart trop large pour un seul levier</div>
        <div class="cible">Le coût probable (${eur(mc.cout_p50)}) dépasse la valeur du bien (${eur(negoVvRef)}) de <b>${eur(negoOverpay)}</b> : il faut renégocier le bouquet ET la rente à la baisse.</div></div>`);
    }
    $("nego").innerHTML = `<div class="nego-bloc">
      <div class="nego-intro">Frais de notaire (${eur(r.valeurs.frais_acquisition)})${(r.entrees.frais_agence || 0) > 0 ? `, frais d'agence (${eur(r.entrees.frais_agence)})` : ""}${(r.entrees.travaux || 0) > 0 ? ` et travaux (${eur(r.entrees.travaux)})` : ""} compris, le coût total probable dépasse la valeur du bien de <b>${eur(negoOverpay)}</b>. Pour une opération neutre pour vous, un seul levier à la fois :</div>
      <div class="nego-opts">${negoOpts.join("")}</div>
      <div class="nego-note">Cibles calculées pour ramener le coût total probable au niveau de la valeur du bien : présentez-les comme un calcul, pas comme une exigence, sans garantie d'acceptation par le vendeur. Pensez aussi aux clauses : taxe foncière, gros travaux, clause résolutoire, état du bien.</div></div>`;
  } else {
  // repli : l'opération est déjà neutre/favorable — cibles au sens du barème actuariel
  const renteDem = r.entrees.rente_mensuelle, bouquetDem = r.entrees.bouquet;
  const renteCibleM = isNaN(renteEq) ? NaN : renteEq / 12;
  const dRente = renteDem > 0 && renteCibleM > 0 ? renteCibleM / renteDem - 1 : NaN;
  const dBouquet = bouquetDem > 0 ? ba.bouquet_equilibre / bouquetDem - 1 : NaN;
  const opts = [];
  // On affiche TOUJOURS les deux leviers (rente ET bouquet) : s'il n'y a pas de
  // marge de baisse sur l'un, on l'affiche en « neutre » pour l'expliquer plutôt
  // que de le masquer (sinon l'utilisateur ne comprend pas pourquoi il manque).
  if (!isNaN(dRente) && dRente < -0.02) {
    opts.push(`<div class="nego-opt"><div class="lev">Levier 1 · la rente</div>
      <div class="pctc">−${pct(Math.abs(dRente), 0)}</div>
      <div class="cible">Proposer <b>${eur(renteCibleM)} /mois</b> au lieu de ${eur(renteDem)} (bouquet inchangé) : c'est la rente d'équilibre du barème.</div></div>`);
  } else {
    opts.push(`<div class="nego-opt nego-opt-neutre"><div class="lev">Levier 1 · la rente</div>
      <div class="cible">La rente demandée est déjà à l'équilibre du barème : pas de marge de baisse à attendre côté rente (le marché peut toutefois se négocier plus bas).</div></div>`);
  }
  if (!isNaN(dBouquet) && dBouquet < -0.02) {
    opts.push(`<div class="nego-opt"><div class="lev">Levier ${opts.length + 1} · le bouquet</div>
      <div class="pctc">−${pct(Math.abs(dBouquet), 0)}</div>
      <div class="cible">Proposer <b>${eur(ba.bouquet_equilibre)}</b> au lieu de ${eur(bouquetDem)} (rente inchangée) : c'est le bouquet d'équilibre du barème.</div></div>`);
  } else {
    opts.push(`<div class="nego-opt nego-opt-neutre"><div class="lev">Levier ${opts.length + 1} · le bouquet</div>
      <div class="cible">Le bouquet demandé (${eur(bouquetDem)}) est déjà à l'équilibre ou en dessous : pas de marge de baisse à attendre de ce côté.</div></div>`);
  }
  if (opts.length) {
    const margeMarche = (pctM != null && pctM > 50)
      ? ` Et le marché va plus loin : la majorité des annonces comparables se négocient <b>sous</b> cet équilibre ; l'objectif ci-dessus est un plancher de discussion, pas un plafond.`
      : "";
    $("nego").innerHTML = `<div class="nego-bloc">
      <div class="nego-opts">${opts.join("")}</div>
      <div class="nego-note">Ces cibles reposent sur l'espérance de vie et la valeur estimée du bien : présentez-les comme un calcul, pas comme une exigence.${margeMarche}</div></div>`;
  } else {
    // déjà sous l'équilibre du barème : la cible devient la MÉDIANE du marché
    // observé (la majorité des annonces se négocient sous le barème)
    const med = ETAT.marcheStats ? ETAT.marcheStats.mediane : null;
    const renteMedM = (med != null && renteCibleM > 0) ? renteCibleM * (1 + med) : NaN;
    const dMarche = (renteDem > 0 && renteMedM > 0) ? renteMedM / renteDem - 1 : NaN;
    if (!isNaN(dMarche) && dMarche < -0.02) {
      $("nego").innerHTML = `<div class="nego-bloc">
        <div class="nego-titre">Comment négocier<button class="aide" aria-label="explication" data-tip="<b>Pourquoi viser sous l'équilibre ?</b><br>La rente demandée est déjà au niveau ou sous la rente d'équilibre du barème. Mais sur les annonces observées, la rente médiane se situe nettement SOUS cet équilibre : le marché du viager se négocie en dessous du barème. La cible affichée aligne l'annonce sur cette médiane observée (prix demandés, pas transactions conclues)."></button></div>
        <div class="nego-intro">La rente demandée respecte déjà l'équilibre du barème, mais sur ce marché, la <b>médiane des annonces observées</b> se situe en dessous :</div>
        <div class="nego-opts"><div class="nego-opt"><div class="lev">Levier · la rente (référence marché)</div>
          <div class="pctc">−${pct(Math.abs(dMarche), 0)}</div>
          <div class="cible">Viser <b>${eur(renteMedM)} /mois</b> au lieu de ${eur(renteDem)} (bouquet inchangé) : c'est la médiane des annonces comparables.</div></div></div>
        <div class="nego-note">Référence : annonces observées (prix demandés, pas des transactions). Une contre-proposition dans cette zone est courante sur ce marché, sans garantie d'acceptation.</div></div>`;
    } else {
      $("nego").innerHTML = `<div class="nego-bloc">
        <div class="nego-titre">Comment négocier</div>
        <div class="nego-intro">Bonne nouvelle : la rente et le bouquet demandés sont déjà <b>sous l'équilibre actuariel et dans le bas du marché observé</b> : la marge de négociation financière est faible. Concentrez la discussion sur les clauses : répartition de la taxe foncière et des gros travaux, clause résolutoire, état du bien (cf. « À vérifier avant de signer »).</div></div>`;
    }
  }
  }

  dessinerBascule(r);

  // scénarios de durée — libellés neutres, ADAPTÉS au type de viager :
  // en viager libre il n'y a pas d'occupation, seul le versement se prolonge
  const estLibre = r.entrees.type_viager === "libre";
  const estTerme = r.entrees.type_viager === "a_terme";
  $("stress-titre").textContent = estLibre ? "Si le versement des rentes se prolonge"
    : estTerme ? "Selon la durée retenue" : "Si l'occupation se prolonge";
  $("stress-sous-titre").textContent = estLibre
    ? "Trois durées de versement possibles, pour se projeter concrètement."
    : estTerme ? "Trois durées possibles, pour se projeter concrètement."
    : "Trois durées d'occupation possibles, pour se projeter concrètement.";
  const nomsScenarios = {
    "espérance de vie": "Durée attendue (espérance de vie)",
    "+ 5 ans": "Cinq ans de plus",
    "jusqu'à 105 ans": "Jusqu'aux 105 ans du vendeur",
  };
  $("stress-corps").innerHTML = r.stress_tests.map(s => {
    const st = fin(s.tri);
    const c = isNaN(st) || st < 0.02 ? "#C4525E" : st < 0.04 ? "#B07C1A" : "#1F8A5B";
    return `<tr><td style="text-align:left">${nomsScenarios[s.scenario] || s.scenario}</td><td>${s.duree} ans</td><td>${eur(s.cout)}</td>
      <td style="color:${c};font-weight:700">${isNaN(st) ? "perte" : pct(st, 1) + " /an"}</td></tr>`;
  }).join("");

  // décomposition
  const noms = { prix: "Prix", risque: "Risque de durée", rendement: "Rendement", confiance: "Fiabilité des données" };
  const poids = { prix: 35, risque: 30, rendement: 20, confiance: 15 };
  const tipsIdx = {
    prix: "<b>Indice prix</b><br>Où se situe la rente demandée parmi les annonces observées sur le marché du viager (comparées au même barème actuariel). 100 = parmi les moins chères, 0 = parmi les plus chères. Plafonné si l'offre paraît « trop belle » (vérifications à faire).",
    risque: "<b>Indice risque de durée</b><br>Moyenne de deux mesures : la probabilité que le coût reste sous la valeur du bien, et l'étroitesse de la fourchette de coût (un P90 très au-dessus du P50 = résultat très incertain). Malus si le vendeur a moins de 65 ans.",
    rendement: "<b>Indice rendement</b><br>Le TRI médian placé sur une grille : 0 % → 0 point, 4 % → 50 points, 8 % → 100 points. Bonus en zone tendue (A/A bis), malus en zone détendue (C) où la revente est plus difficile.",
    confiance: "<b>Indice fiabilité</b><br>Part de 100 et retire des points pour chaque donnée manquante ou approximative : secteur absent des ventes DVF, peu de transactions, valeur fournie par vous, DPE ou état inconnus, âge en bord de table. Il qualifie la solidité de l'analyse, pas l'annonce.",
  };
  $("indices").innerHTML = Object.entries(noms).map(([k, lib]) => {
    const val = r.indices[k];
    const c = val >= 70 ? "#1F8A5B" : val >= 40 ? "#B07C1A" : "#C4525E";
    return `<div class="ligne-barre"><span><span class="pastille" style="background:${c}"></span>${lib}<button class="aide" data-tip="${tipsIdx[k].replace(/"/g, "&quot;")}"></button></span>
      <div class="piste"><div class="rempli" style="width:${val}%;background:${c}"></div></div>
      <span><b>${Math.round(val)}</b><span class="poids">/100 · ${poids[k]} % du score</span></span></div>`;
  }).join("") + (r.indices.raisons_confiance.length ?
    `<div style="font-size:12px;color:var(--texte2);margin-top:10px">Fiabilité : ${r.indices.raisons_confiance.join(", ")}.</div>` : "");

  // alertes
  const styles = { critique: ["a-clarifier", "b-att", "VIGILANCE"], attention: ["a-clarifier", "b-att", "À CLARIFIER"], info: ["a-exiger", "b-acc", "BON À SAVOIR"] };
  $("alertes").innerHTML = r.alertes.map(a => {
    const [cl, bd, lab] = styles[a.niveau] || styles.info;
    return `<div class="alerte ${cl}"><span class="badge ${bd}">${a.code === "A3" ? "À EXIGER" : lab}</span>
      <div><b>${a.titre}</b>${a.message}</div></div>`;
  }).join("");

  // hypothèses
  const bi = r.bien, travaux = r.entrees.travaux || 0;
  const pb2 = ETAT.dernierPayload ? ETAT.dernierPayload.bien : {};
  let croisement = "";
  if (bi.source_vv === "utilisateur" && pb2.vv_dvf_estimee > 0) {
    const ec = bi.vv_libre / pb2.vv_dvf_estimee - 1;
    croisement = ` Estimation croisée sur les ventes réelles du secteur : <b>${eur(pb2.vv_dvf_estimee)}</b>, soit un écart de <b style="color:${Math.abs(ec) > 0.25 ? "#C4525E" : "inherit"}">${ec >= 0 ? "+" : "−"}${pct(Math.abs(ec), 0)}</b> avec votre valeur${Math.abs(ec) > 0.25 ? " ; écart important : faites vérifier l'estimation" : ""}.`;
  }
  const notePieces = pb2.coef_pieces && pb2.coef_pieces !== 1 ? ` Ajustement selon le nombre de pièces : ×${pb2.coef_pieces.toFixed(2).replace(".", ",")} (coefficient DVF national).` : "";
  // une ligne par hypothèse (retour utilisateur : le paragraphe unique à
  // séparateurs « · » se lisait mal), aucune ligne vide conditionnelle
  const fraisAg = r.entrees.frais_agence || 0;
  const hyp = [];
  hyp.push(`Valeur du bien : ${bi.source_vv === "dvf" ? `estimée sur les ventes réelles du secteur (${bi.millesime}${bi.n_transactions ? `, ${bi.n_transactions.toLocaleString("fr-FR")} ventes` : ""}, pondérées vers les années récentes)` : "fournie par vous"} :
    <b>${eur(bi.vv_libre)}</b>, fourchette ${eur(bi.vv_basse)} – ${eur(bi.vv_haute)} (ce n'est pas une expertise).${croisement}${notePieces}${bi.tendance_annuelle != null ? ` Tendance du secteur : <b>${bi.tendance_annuelle >= 0 ? "+" : ""}${pct(bi.tendance_annuelle)}/an</b> (informatif, non extrapolé dans le calcul).` : ""}`);
  if (pb2.type_bien === "maison" && bi.source_vv === "dvf") {
    hyp.push(`Terrain : l'estimation repose sur le prix au m² habitable (bâti) ; le terrain n'est pas valorisé. Si le terrain a une vraie valeur, renseignez la valeur du bien dans le formulaire : elle remplacera l'estimation au m².`);
  }
  if (travaux > 0) hyp.push(`Travaux prévus : <b>${eur(travaux)}</b>, intégrés au coût total, au rendement et au point de bascule.`);
  if (fraisAg > 0) hyp.push(`Frais d'agence non inclus dans le bouquet : <b>${eur(fraisAg)}</b>, ajoutés à la mise de départ (coût total, rendement, bascule).`);
  hyp.push(`Frais d'acquisition estimés : <b>${eur(r.valeurs.frais_acquisition)}</b>, soit ≈ 8 % de la valeur transmise (assiette réduite en viager occupé car calculée sur la valeur occupée), inclus dans le coût total, le rendement et la bascule ; estimation indicative, le décompte exact relève du notaire.`);
  hyp.push(`Valeur occupée de référence : <b>${eur(r.valeurs.vv_ref)}</b> (droit d'y habiter estimé : ${eur(r.valeurs.duh)}).`);
  hyp.push(`Durées de vie : tables générationnelles INSEE (scénario ${r.hypotheses.scenario_mortalite}), ${(10000).toLocaleString("fr-FR")} simulations, taux ${pct(r.hypotheses.taux, 0)}, rente indexée ${pct(r.hypotheses.indexation, 0)}/an${r.hypotheses.revalorisation > 0 ? `, bien revalorisé ${pct(r.hypotheses.revalorisation, 0)}/an (hypothèse spéculative)` : ""}.`);
  hyp.push(`Position marché : annonces observées (prix demandés, pas des transactions).`);
  hyp.push(`<b>Cet outil aide à décider ; il ne remplace ni l'expertise du bien, ni le conseil notarial.</b>`);
  $("hypotheses").innerHTML = hyp.map(h => `<div class="hyp-item">${h}</div>`).join("");
}

/* ══════════════ Jauge animée ══════════════ */
function animerJauge(score, couleur) {
  // géométrie maquette 2a : centre (100,105), rayon 80, viewBox 200×120
  const arc = $("jauge-arc"), val = $("jauge-val");
  arc.setAttribute("stroke", couleur);
  const dessiner = (s) => {
    const angle = Math.PI * (1 - s / 100);
    const x = 100 + 80 * Math.cos(angle), y = 105 - 80 * Math.sin(angle);
    arc.setAttribute("d", s < 0.5 ? "" : `M 20 105 A 80 80 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`);
    val.textContent = Math.round(s);
  };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { dessiner(score); return; }
  const t0 = performance.now(), duree = 900;
  const pas = (t) => {
    const p = Math.min(1, (t - t0) / duree);
    dessiner(score * (1 - Math.pow(1 - p, 3)));   // easeOutCubic
    if (p < 1) requestAnimationFrame(pas);
  };
  requestAnimationFrame(pas);
}

/* ══════════════ Courbe de bascule (SVG) ══════════════ */
function dessinerBascule(r) {
  const x0 = 60, x1 = 830, y0 = 266, y1 = 14;
  const ANS = 30;
  const courbe = r.bascule.courbe_cout.slice(0, ANS + 1);
  const pSurvie = r.bascule.p_survie_occupation;
  const vvRef = r.valeurs.vv_ref, vvLibre = r.bien.vv_libre;
  const maxY = Math.max(vvLibre * 1.12, courbe[courbe.length - 1] * 1.05);
  const X = (t) => x0 + (x1 - x0) * t / ANS;
  const Y = (v) => y0 - (y0 - y1) * v / maxY;
  const Tb = r.bascule.T_bascule, pb = r.bascule.prob_occupation_a_bascule;
  const esp = r.survie.esperance_occupation;
  const occupe = r.entrees.type_viager !== "libre";

  let s = "";
  const xb = Tb ? X(Math.min(Tb, ANS)) : x1;
  // zone favorable en vert, zone défavorable en ROUGE clair : la couleur doit
  // dire le verdict avant la lecture des libellés — formulation neutre (pas de
  // « gagnant/perdant » à la 1ʳᵉ personne, respect du vendeur)
  s += `<rect x="${x0}" y="${y1}" width="${xb - x0}" height="${y0 - y1}" fill="#EAF4EF" opacity="0.7" rx="8"/>`;
  if (Tb && Tb <= ANS) {
    s += `<rect x="${xb}" y="${y1}" width="${x1 - xb}" height="${y0 - y1}" fill="#F9EAEC" opacity="0.75" rx="8"/>`;
    if (x1 - xb > 260)
      s += `<text x="${(xb + x1) / 2}" y="${y1 + 16}" font-size="11.5" font-weight="800" fill="#C4525E" text-anchor="middle">Opération défavorable (coût &gt; valeur de référence)</text>`;
    else if (x1 - xb > 90)
      s += `<text x="${(xb + x1) / 2}" y="${y1 + 16}" font-size="11.5" font-weight="800" fill="#C4525E" text-anchor="middle">Défavorable</text>`;
  }
  if (xb - x0 > 170)
    s += `<text x="${(x0 + xb) / 2}" y="${y1 + 16}" font-size="11.5" font-weight="800" fill="#1F8A5B" text-anchor="middle">Opération favorable</text>`;
  else if (xb - x0 > 60)
    s += `<text x="${(x0 + xb) / 2}" y="${y1 + 16}" font-size="11.5" font-weight="800" fill="#1F8A5B" text-anchor="middle">Favorable</text>`;
  for (let i = 1; i <= 3; i++) {
    const val = maxY * i / 4, yy = Y(val);
    s += `<line x1="${x0}" y1="${yy}" x2="${x1}" y2="${yy}" stroke="#EEECF9"/>
          <text x="${x0 - 6}" y="${yy + 4}" font-size="10" fill="#8B88A0" text-anchor="end">${Math.round(val / 1000)} k€</text>`;
  }
  s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y0}" stroke="#E8E6EF"/>`;
  // libellés des seuils SOUS leur ligne, fond blanc (anti-chevauchement)
  const seuil = (yv, txt, coul, gras) => {
    const yy = Y(yv), larg = txt.length * 6.3 + 12;
    return `<line x1="${x0}" y1="${yy}" x2="${x1}" y2="${yy}" stroke="${coul}" stroke-width="${gras ? 1.8 : 1.5}" stroke-dasharray="${gras ? "8 5" : "3 5"}"/>
            <rect x="${x1 - larg - 2}" y="${yy + 4}" width="${larg}" height="16" rx="8" fill="#fff" opacity="0.92"/>
            <text x="${x1 - 8}" y="${yy + 16}" font-size="10.5" fill="${coul}" text-anchor="end" ${gras ? 'font-weight="700"' : ""}>${txt}</text>`;
  };
  if (occupe) s += seuil(vvRef, `Valeur du bien occupé · ${eur(vvRef)}`, "#1E1B33", true);
  s += seuil(vvLibre, `Valeur du bien libre · ${eur(vvLibre)}`, "#8B88A0", false);
  // courbe violette
  s += `<path d="${courbe.map((c, t) => (t ? "L" : "M") + X(t).toFixed(1) + " " + Y(c).toFixed(1)).join(" ")}"
        fill="none" stroke="#5646C6" stroke-width="3.5" stroke-linecap="round"/>`;
  // espérance
  if (esp <= ANS) {
    const xe = X(esp);
    const libEsp = r.entrees.tetes.length === 2 ? `espérance jointe : ${esp.toFixed(0)} ans` : `espérance : ${esp.toFixed(0)} ans`;
    s += `<line x1="${xe}" y1="${y1}" x2="${xe}" y2="${y0}" stroke="#B07C1A" stroke-width="1.5" stroke-dasharray="2 5"/>
          <text x="${xe}" y="${y0 + 17}" font-size="10.5" fill="#B07C1A" text-anchor="middle" font-weight="700">${libEsp}</text>`;
  }
  // bascule
  if (Tb && Tb <= ANS) {
    const bx = Math.min(Math.max(xb - 100, x0), x1 - 205);
    s += `<circle cx="${xb}" cy="${Y(courbe[Tb])}" r="7.5" fill="#5646C6" stroke="#fff" stroke-width="3"/>
          <line x1="${xb}" y1="${Y(courbe[Tb])}" x2="${xb}" y2="${y0}" stroke="#5646C6" stroke-width="1.5" stroke-dasharray="4 4"/>
          <rect x="${bx}" y="${Y(courbe[Tb]) + 20}" width="205" height="48" rx="10" fill="#fff" stroke="#5646C6" stroke-width="1.5"/>
          <text x="${bx + 102}" y="${Y(courbe[Tb]) + 40}" font-size="12.5" font-weight="800" fill="#5646C6" text-anchor="middle">Point de bascule · ${Tb} an${Tb > 1 ? "s" : ""}</text>
          <text x="${bx + 102}" y="${Y(courbe[Tb]) + 57}" font-size="11" fill="#1E1B33" text-anchor="middle">probabilité d'aller au-delà : ${Math.round(pb * 100)} %</text>`;
  }
  for (let t = 0; t <= ANS; t += 5) {
    s += `<text x="${X(t)}" y="${y0 + 34}" font-size="10" fill="#8B88A0" text-anchor="middle">${t === 0 ? "aujourd'hui" : t + " ans"}</text>`;
  }
  $("bascule-svg").innerHTML = s;
  interactiviteBascule(courbe, X, Y, { x0, x1, y0, y1, ANS });

  // phrase de synthèse — formulation neutre (ni « ça », ni « gagnant/perdant »)
  // + distinction explicite valeur occupée / valeur libre : dépasser la valeur
  // occupée = moins avantageux qu'un achat équivalent ; dépasser la valeur
  // libre = payer plus que ce que vaut le bien. Les deux seuils coexistent.
  const probA = (t) => t - 1 < pSurvie.length ? pSurvie[t - 1] : 0;
  const bandeau = [10, 15, 20, 25].map(t => `${t} ans → ${Math.round(probA(t) * 100)} %`).join(" · ");
  const duree = occupe ? "l'occupation" : "le versement des rentes";
  const sousValeurLibre = occupe && courbe[Math.min(ANS, courbe.length - 1)] < vvLibre;
  $("bascule-phrase").innerHTML = Tb
    ? `<b>En une phrase :</b> l'opération reste favorable si ${duree} s'achève avant <b>${Tb} an${Tb > 1 ? "s" : ""}</b> ;
       la probabilité que ${duree} se poursuive au-delà est d'environ <b>${Math.round(pb * 100)} %</b>.
       ${sousValeurLibre ? `À noter : au-delà de ce seuil, le coût dépasse la <b>valeur occupée</b> du bien (${eur(vvRef)}), la référence d'un achat équivalent, mais resterait sous sa <b>valeur libre</b> (${eur(vvLibre)}) sur les 30 ans simulés : le bien détenu au terme vaudrait toujours plus que le coût total engagé ; l'opération serait simplement moins avantageuse qu'un achat classique.` : ""}
       <span style="color:var(--texte3)"> · Probabilité que ${duree} atteigne : ${bandeau}</span>`
    : `<b>En une phrase :</b> sur 30 ans simulés, le coût cumulé ne dépasse jamais ${occupe ? "la valeur occupée du bien" : "la valeur du bien"} : le seuil n'est pas atteint sur l'horizon.
       <span style="color:var(--texte3)"> · Probabilité que ${duree} atteigne : ${bandeau}</span>`;
}

/* Survol de la courbe : année + coût cumulé au point le plus proche.
   Les éléments sont recréés à chaque rendu (innerHTML écrase le SVG). */
function interactiviteBascule(courbe, X, Y, g) {
  const svg = $("bascule-svg");
  const ns = "http://www.w3.org/2000/svg";
  const zone = document.createElementNS(ns, "rect");
  zone.setAttribute("x", g.x0); zone.setAttribute("y", g.y1);
  zone.setAttribute("width", g.x1 - g.x0); zone.setAttribute("height", g.y0 - g.y1);
  zone.setAttribute("fill", "transparent"); zone.style.cursor = "crosshair";
  const dot = document.createElementNS(ns, "circle");
  dot.setAttribute("r", "6"); dot.setAttribute("fill", "#5646C6");
  dot.setAttribute("stroke", "#fff"); dot.setAttribute("stroke-width", "2.5");
  dot.style.display = "none"; dot.style.pointerEvents = "none";
  const lbl = document.createElementNS(ns, "g");
  lbl.style.display = "none"; lbl.style.pointerEvents = "none";
  const fond = document.createElementNS(ns, "rect");
  fond.setAttribute("height", "36"); fond.setAttribute("rx", "8");
  fond.setAttribute("fill", "#1E1B33"); fond.setAttribute("opacity", "0.94");
  const t1 = document.createElementNS(ns, "text");
  t1.setAttribute("font-size", "10.5"); t1.setAttribute("fill", "#C9C3EE");
  t1.setAttribute("text-anchor", "middle"); t1.setAttribute("font-weight", "700");
  const t2 = document.createElementNS(ns, "text");
  t2.setAttribute("font-size", "11.5"); t2.setAttribute("fill", "#fff");
  t2.setAttribute("text-anchor", "middle"); t2.setAttribute("font-weight", "700");
  lbl.append(fond, t1, t2);
  svg.append(zone, dot, lbl);
  zone.style.touchAction = "none";   // le glissé du doigt sur la courbe ne fait pas défiler la page
  const bouger = (evt) => {
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const p = svg.createSVGPoint();
    p.x = evt.clientX; p.y = evt.clientY;
    const loc = p.matrixTransform(ctm.inverse());   // écran -> viewBox (gère rotation ET échelle)
    let t = Math.round((loc.x - g.x0) / (g.x1 - g.x0) * g.ANS);
    t = Math.max(0, Math.min(Math.min(g.ANS, courbe.length - 1), t));
    const cx = X(t), cy = Y(courbe[t]);
    dot.setAttribute("cx", cx); dot.setAttribute("cy", cy); dot.style.display = "";
    const l1 = t === 0 ? "aujourd'hui" : `année ${t}`;
    const l2 = `coût cumulé : ${eur(courbe[t])}`;
    const larg = Math.max(l1.length, l2.length) * 6.6 + 22;
    let lx = Math.max(g.x0, Math.min(cx - larg / 2, g.x1 - larg));
    const ly = cy - 50 < g.y1 ? cy + 14 : cy - 50;
    fond.setAttribute("x", lx); fond.setAttribute("y", ly); fond.setAttribute("width", larg);
    t1.setAttribute("x", lx + larg / 2); t1.setAttribute("y", ly + 14); t1.textContent = l1;
    t2.setAttribute("x", lx + larg / 2); t2.setAttribute("y", ly + 29); t2.textContent = l2;
    lbl.style.display = "";
  };
  const cacherPoint = () => { dot.style.display = "none"; lbl.style.display = "none"; };
  zone.addEventListener("pointermove", bouger);   // souris ET tactile (un seul jeu d'écouteurs)
  zone.addEventListener("pointerdown", bouger);
  zone.addEventListener("pointerleave", cacherPoint);
}

/* ══════════════ Tooltips pédagogiques ══════════════ */
/* Un seul élément flottant, délégation d'événements : fonctionne aussi sur le
   contenu injecté dynamiquement. Survol (desktop) + appui (mobile). */
function initTooltips() {
  const box = $("tipbox");
  let ancre = null;
  const montrer = (el) => {
    ancre = el;
    box.innerHTML = el.dataset.tip;
    box.style.display = "block";
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    let x = r.left + r.width / 2 - b.width / 2;
    x = Math.max(10, Math.min(x, window.innerWidth - b.width - 10));
    let y = r.bottom + 8;
    if (y + b.height > window.innerHeight - 10) y = r.top - b.height - 8;
    box.style.left = x + "px";
    box.style.top = Math.max(10, y) + "px";
  };
  const cacher = () => { ancre = null; box.style.display = "none"; };
  document.addEventListener("mouseover", (e) => {
    const el = e.target.closest("[data-tip]");
    if (el) montrer(el); else if (ancre) cacher();
  });
  document.addEventListener("click", (e) => {           // tactile : appui pour ouvrir/fermer
    const el = e.target.closest("[data-tip]");
    if (el) { e.preventDefault(); ancre === el && box.style.display === "block" ? cacher() : montrer(el); }
    else cacher();
  });
  window.addEventListener("scroll", cacher, true);
}

/* ══════════════ Carrousel des 5 indicateurs (coverflow) ══════════════ */
/* La carte active est centrée sur une piste horizontale ; ses voisines
   dépassent de chaque côté (estompées, cliquables) pour inciter à naviguer.
   Navigation : onglets, flèches, clic sur une carte voisine, flèches
   clavier, balayage tactile. « À vérifier » et « Hypothèses » restent fixes. */
const CARR = { idx: 0, n: 5 };
const CARR_POSITIONS = ["pos-actif", "pos-prec", "pos-suiv", "pos-prec2", "pos-suiv2", "pos-cache-g", "pos-cache-d"];
function majCarrousel(anime = true) {
  const carrousel = $("carrousel");
  const scene = document.querySelector(".carr-scene");
  const slides = [...document.querySelectorAll(".carr-slide")];
  if (!carrousel || !scene || !slides.length) return;
  CARR.n = slides.length;   // nombre de cartes déduit du DOM (et non figé à 5)
  if (!anime) carrousel.classList.add("sans-anim");
  // chaque carte reçoit sa position RELATIVE à la carte active : le CSS fait
  // glisser la pile (transform) — la carte active vient devant, les voisines
  // reculent derrière elle
  slides.forEach((s, k) => {
    const d = k - CARR.idx;
    s.classList.remove(...CARR_POSITIONS);
    s.classList.toggle("actif", d === 0);
    s.classList.add(
      d === 0 ? "pos-actif" : d === -1 ? "pos-prec" : d === 1 ? "pos-suiv"
      : d === -2 ? "pos-prec2" : d === 2 ? "pos-suiv2"
      : d < 0 ? "pos-cache-g" : "pos-cache-d");
  });
  document.querySelectorAll(".carr-tab").forEach((t, k) => {
    t.classList.toggle("actif", k === CARR.idx);
    t.setAttribute("aria-selected", k === CARR.idx ? "true" : "false");
  });
  // les cartes sont en position absolue : la scène prend la hauteur de l'active
  scene.style.height = (slides[CARR.idx].offsetHeight + 12) + "px";
  if (!anime) { void scene.offsetWidth; carrousel.classList.remove("sans-anim"); }
  $("carr-compte").textContent = `${CARR.idx + 1} / ${CARR.n}`;
  const debut = CARR.idx === 0, fin = CARR.idx === CARR.n - 1;
  [["carr-prec", debut], ["carr-prec-lat", debut], ["carr-suiv", fin], ["carr-suiv-lat", fin]]
    .forEach(([id, off]) => { const b = $(id); if (b) b.disabled = off; });
}
function allerSlide(i) {
  CARR.idx = Math.max(0, Math.min(CARR.n - 1, i));
  majCarrousel();
}
function initCarrousel() {
  document.querySelectorAll(".carr-tab").forEach((t) =>
    t.addEventListener("click", () => allerSlide(parseInt(t.dataset.slide))));
  $("carr-prec").addEventListener("click", () => allerSlide(CARR.idx - 1));
  $("carr-suiv").addEventListener("click", () => allerSlide(CARR.idx + 1));
  $("carr-prec-lat").addEventListener("click", () => allerSlide(CARR.idx - 1));
  $("carr-suiv-lat").addEventListener("click", () => allerSlide(CARR.idx + 1));
  // clic sur une carte voisine -> on y va (capture : neutralise les clics
  // internes — boutons d'aide, etc. — des cartes non actives)
  document.querySelector(".carr-piste").addEventListener("click", (e) => {
    const slide = e.target.closest(".carr-slide");
    if (!slide || slide.classList.contains("actif")) return;
    e.preventDefault(); e.stopPropagation();
    allerSlide([...document.querySelectorAll(".carr-slide")].indexOf(slide));
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!document.body.classList.contains("mode-analyse")) return;
    if (e.target.matches("input,select,textarea")) return;
    if (e.key === "ArrowLeft") allerSlide(CARR.idx - 1);
    if (e.key === "ArrowRight") allerSlide(CARR.idx + 1);
  });
  /* Balayage tactile PROGRESSIF : la carte active suit le doigt pendant le
     glissement (transition coupée pour un suivi 1:1), puis au relâcher soit
     elle bascule vers la voisine, soit elle revient s'aligner — dans les
     deux cas la transition CSS reprend et anime le mouvement. */
  let departX = null, departY = null, glisse = false;
  const scene = document.querySelector(".carr-scene");
  const slideActive = () => document.querySelector(".carr-slide.pos-actif");
  scene.addEventListener("touchstart", (e) => {
    // pas de navigation quand le geste commence sur un contenu qui défile
    // lui-même horizontalement (graphique, tableau des scénarios)
    const defilant = e.target.closest(".defile-x, table.stress");
    departX = defilant ? null : e.touches[0].clientX;
    departY = defilant ? null : e.touches[0].clientY;
    glisse = false;
  }, { passive: true });
  scene.addEventListener("touchmove", (e) => {
    if (departX == null) return;
    const dx = e.touches[0].clientX - departX;
    const dy = e.touches[0].clientY - departY;
    if (!glisse) {
      if (Math.abs(dx) < 12) return;                       // zone morte
      if (Math.abs(dy) > Math.abs(dx)) { departX = null; return; }  // geste vertical : laisser défiler la page
      glisse = true;
    }
    const actif = slideActive();
    if (!actif) return;
    // butée douce aux extrémités (pas de slide au-delà), suivi amorti sinon
    const bord = (CARR.idx === 0 && dx > 0) || (CARR.idx === CARR.n - 1 && dx < 0);
    actif.style.transition = "none";
    actif.style.transform = `translateX(calc(-50% + ${(dx * (bord ? 0.12 : 0.45)).toFixed(1)}px)) scale(1)`;
  }, { passive: true });
  scene.addEventListener("touchend", (e) => {
    if (departX == null) return;
    const dx = e.changedTouches[0].clientX - departX;
    const actif = slideActive();
    if (actif) { actif.style.transition = ""; actif.style.transform = ""; }
    if (glisse && Math.abs(dx) > 45) allerSlide(CARR.idx + (dx < 0 ? 1 : -1));
    departX = null; glisse = false;
  }, { passive: true });
  // la géométrie dépend de la largeur : recadrage sans animation au resize
  window.addEventListener("resize", () => {
    if (document.body.classList.contains("mode-analyse")) majCarrousel(false);
  });
}

/* ══════════════ Boutons d'appel à l'action (hero + header) ══════════════ */
function initCta() {
  const versFormulaire = () => {
    $("formulaire").scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => $("cp").focus(), 400);
  };
  const cta1 = $("btn-hero-cta"), cta2 = $("btn-header-cta");
  if (cta1) cta1.addEventListener("click", versFormulaire);
  if (cta2) cta2.addEventListener("click", versFormulaire);
}

/* ══════════════ Interactions formulaire ══════════════ */
function majVisibilite() {
  const deux = $("nb-tetes").value === "2";
  $("bloc-tete2").style.display = deux ? "" : "none";
  $("bloc-reversion").style.display = deux ? "" : "none";
  $("bloc-terme").style.display = $("type-viager").value === "a_terme" ? "" : "none";
  $("bloc-frais-agence").style.display = $("frais-agence").value === "non" ? "" : "none";
}

/* Repartir d'une annonce vierge (retour utilisateur : pouvoir analyser un
   autre projet sans mélanger les saisies) : remise à zéro du formulaire,
   retour à l'accueil, focus sur le premier champ. */
function reinitialiserFormulaire() {
  ["cp", "surface", "bouquet", "rente", "vv-user", "age1", "age2", "frais-agence-montant"]
    .forEach((id) => { $(id).value = ""; });
  $("type-bien").value = "appartement"; $("pieces").value = "0";
  $("etat").value = "inconnu"; $("dpe").value = "inconnu";
  $("travaux").value = 0; $("travaux-val").textContent = "0 €";
  $("type-viager").value = "occupe"; $("duree-terme").value = "15";
  $("indexation").value = "1,0"; $("taxe").value = "inconnu";
  $("frais-agence").value = "inconnu";
  $("nb-tetes").value = "1"; $("sexe1").value = "F"; $("sexe2").value = "H";
  $("reversion").value = "1.0"; $("taux").value = "0.04"; $("reval").value = "0";
  $("erreurs").style.display = "none";
  ETAT.dernierPayload = null;
  majVisibilite();
  document.body.classList.remove("mode-analyse");
  window.scrollTo({ top: 0, behavior: "smooth" });
  setTimeout(() => $("cp").focus(), 400);
}
window.addEventListener("DOMContentLoaded", () => {
  // le navigateur restaure sinon la position de scroll précédente : on force
  // l'arrivée en haut de page à chaque (re)chargement
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.scrollTo(0, 0);
  init();
  initTooltips();
  initCta();
  initCarrousel();
  $("btn-analyser").addEventListener("click", analyser);

  // Clic sur le logo -> retour à l'accueil (état "landing", comme à l'arrivée)
  const logo = document.getElementById("logo-accueil");
  if (logo) {
    const retourAccueil = () => {
      document.body.classList.remove("mode-analyse");
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    logo.addEventListener("click", retourAccueil);
    logo.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); retourAccueil(); }
    });
  }

  // Agrandir le graphique en plein écran (mobile) : format paysage, croix, ET interactif.
  // On DÉPLACE le vrai <svg> (au lieu de le cloner) : il garde ses écouteurs -> interactivité conservée.
  const zoomMobile = () => window.matchMedia("(max-width:640px)").matches;
  const grapheHote = document.querySelector(".defile-x");   // emplacement d'origine du graphe
  const ouvrirZoomGraphe = () => {
    const svg = document.getElementById("bascule-svg");
    if (!svg) return;
    document.getElementById("graph-zoom-inner").appendChild(svg);   // déplace le vrai graphe
    document.getElementById("graph-zoom").classList.add("actif");
  };
  const fermerZoomGraphe = () => {
    const svg = document.getElementById("bascule-svg");
    if (svg && grapheHote) grapheHote.appendChild(svg);            // remet le graphe à sa place
    document.getElementById("graph-zoom").classList.remove("actif");
    if (document.body.classList.contains("mode-analyse")) majCarrousel(false);  // recale la hauteur de la carte
  };
  if (grapheHote) grapheHote.addEventListener("click", () => { if (zoomMobile()) ouvrirZoomGraphe(); });
  document.getElementById("graph-zoom-close").addEventListener("click", fermerZoomGraphe);
  document.getElementById("graph-zoom").addEventListener("click", (e) => {
    if (e.target.id === "graph-zoom") fermerZoomGraphe();   // clic sur le fond
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fermerZoomGraphe(); });

  $("nb-tetes").addEventListener("change", majVisibilite);
  $("type-viager").addEventListener("change", majVisibilite);
  $("frais-agence").addEventListener("change", majVisibilite);
  $("btn-reset").addEventListener("click", reinitialiserFormulaire);
  $("travaux").addEventListener("input", () => {
    $("travaux-val").textContent = parseInt($("travaux").value).toLocaleString("fr-FR") + " €";
  });
  ["taux", "reval"].forEach(id => $(id).addEventListener("change", () => {
    if (ETAT.dernierPayload) analyser();
  }));
  majVisibilite();
});
