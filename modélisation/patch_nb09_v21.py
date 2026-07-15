# -*- coding: utf-8 -*-
"""Patch nb09 v2.1 — à exécuter depuis le dossier modélisation/ :  python patch_nb09_v21.py

Corrige deux points révélés par la ré-exécution du 06/07/2026 :
1. Cellule 7 : la détection des colonnes cherchait 'rente_annuelle' / 'bouquet'
   alors que le dataset contient 'rente_annuelle_eur' / 'bouquet_eur'
   → l'analyse de PRIME IMPLICITE ne s'est jamais exécutée (v1 comprise).
2. Cellule 12 : note de non-comparabilité entre le Ridge baseline du nb09
   (N≈129, 8 features) et le R²=0.655 du nb07 (N=86, 13 features).

Le script crée 09_decote_occupation.ipynb.bak avant modification et échoue
proprement si les signatures attendues sont absentes (aucune modif partielle).
Après le patch : ré-exécuter uniquement le notebook 09 (Restart & Run All).
"""
import json
import shutil
from pathlib import Path

NB = Path(__file__).parent / "09_decote_occupation.ipynb"

nb = json.loads(NB.read_text(encoding="utf-8"))
cells = nb["cells"]

def cell_src(i):
    return "".join(cells[i]["source"])

def set_src(i, text):
    cells[i]["source"] = text.splitlines(keepends=True)
    cells[i]["outputs"] = []
    cells[i]["execution_count"] = None

# ── Localiser les cellules par signature (indépendant des index) ────────────
idx_rente = next(i for i, c in enumerate(cells)
                 if c["cell_type"] == "code" and "Detection colonne rente" in "".join(c["source"]))
idx_ridge = next(i for i, c in enumerate(cells)
                 if c["cell_type"] == "code" and "RIDGE AMELIORE" in "".join(c["source"]))

# ── Patch 1 : cellule prime implicite ───────────────────────────────────────
s = cell_src(idx_rente)

old_r = ("for c in ['rente_annuelle','rente_mensuelle','rente','montant_rente',\n"
         "          'rente_ann','rente_an','loyer_annuel']:")
new_r = ("# v2.1 — les colonnes du dataset s'appellent rente_annuelle_eur / rente_mensuelle_eur\n"
         "for c in ['rente_annuelle_eur','rente_annuelle','rente_mensuelle_eur','rente_mensuelle',\n"
         "          'rente','montant_rente','rente_ann','rente_an','loyer_annuel']:")
assert old_r in s, "Signature 'liste rente' absente — cellule déjà patchée ?"
s = s.replace(old_r, new_r)

old_b = ("bouquet_col = next((c for c in ['bouquet','bouquet_euros','montant_bouquet']\n"
         "                        if c in df.columns), None)")
new_b = ("bouquet_col = next((c for c in ['bouquet_eur','bouquet','bouquet_euros','montant_bouquet']\n"
         "                        if c in df.columns), None)")
assert old_b in s, "Signature 'liste bouquet' absente — cellule déjà patchée ?"
s = s.replace(old_b, new_b)

# ── Patch 2 : note de non-comparabilité ─────────────────────────────────────
s12 = cell_src(idx_ridge)
old_n = "print(f'N observations pour Ridge : {len(df_ml)}')"
new_n = (
    "print(f'N observations pour Ridge : {len(df_ml)}')\n"
    "print(\"NB : ce baseline (N~129, 8 features, sans dpe/tension/etat) n'est PAS\")\n"
    "print('     comparable au R2=0.655 du nb07 (N=86, 13 features) — périmètres différents.')"
)
assert old_n in s12, "Signature cellule Ridge absente — cellule déjà patchée ?"
s12 = s12.replace(old_n, new_n)

# ── Écriture (backup d'abord, syntaxe vérifiée) ─────────────────────────────
compile(s, "cell_rente", "exec")
compile(s12, "cell_ridge", "exec")
shutil.copy(NB, NB.with_suffix(".ipynb.bak"))
set_src(idx_rente, s)
set_src(idx_ridge, s12)
NB.write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf-8")

print("Patch v2.1 appliqué (backup : 09_decote_occupation.ipynb.bak)")
print(f"  - cellule {idx_rente} : détection rente_annuelle_eur / bouquet_eur")
print(f"  - cellule {idx_ridge} : note de non-comparabilité des baselines")
print()
print("→ Ré-exécuter le notebook 09 (Restart & Run All).")
print("→ Attendu cellule prime implicite : médiane ≈ -50 %, ~16 % des annonces")
print("  au-dessus du barème CGI (vérifié par calcul indépendant le 06/07/2026).")
