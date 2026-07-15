# -*- coding: utf-8 -*-
"""deploy_check — prépare et vérifie site/ avant déploiement Netlify/Vercel.

Usage : python deploy_check.py   (depuis mvp/)
1. Vérifie que site/viager_core.py == viager_core.py (source unique — bloquant)
2. Copie referentiels/*.json dans site/referentiels/
3. Valide les JSON (parse + contrôles de vraisemblance)
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

MVP = Path(__file__).resolve().parent
SITE = MVP / "site"
REF = MVP / "referentiels"


def md5(p):
    return hashlib.md5(p.read_bytes()).hexdigest()


ok = True

# 1. source unique du moteur
a, b = MVP / "viager_core.py", SITE / "viager_core.py"
if md5(a) != md5(b):
    print("BLOQUANT : mvp/viager_core.py et site/viager_core.py DIFFÈRENT.")
    print("  → copier la version canonique :  copy viager_core.py site\\viager_core.py")
    ok = False
else:
    print("OK  moteur identique (md5", md5(a)[:10], ")")

# 2. copie des référentiels
(SITE / "referentiels").mkdir(exist_ok=True)
attendus = ["qx.json", "zones.json", "marche.json", "prix_cp.json"]
for f in attendus:
    src = REF / f
    if not src.exists():
        print(f"MANQUANT : referentiels/{f} — lancer build_referentiels.py")
        ok = False
        continue
    shutil.copy(src, SITE / "referentiels" / f)
    print(f"OK  copié {f} ({src.stat().st_size/1024:.0f} Ko)")

# 3. validation
try:
    qx = json.loads((SITE / "referentiels" / "qx.json").read_text(encoding="utf-8"))
    q75 = qx["qx"]["F"]["75"]["75"]
    assert 0.005 < q75 < 0.06, q75
    print(f"OK  qx.json vraisemblable (qx(F,75)={q75:.4f})")
    m = json.loads((SITE / "referentiels" / "marche.json").read_text(encoding="utf-8"))
    assert m["meta"]["n"] >= 50, "distribution marché trop petite"
    print(f"OK  marche.json (n={m['meta']['n']}, médiane {m['meta']['stats']['mediane']:+.1%})")
    p = json.loads((SITE / "referentiels" / "prix_cp.json").read_text(encoding="utf-8"))
    n_cp = len(p["prix"])
    assert n_cp > 3000, f"seulement {n_cp} CP"
    ex = p["prix"].get("44000") or next(iter(p["prix"].values()))
    print(f"OK  prix_cp.json ({n_cp} CP ; ex. 44000 : {ex})")
except FileNotFoundError as e:
    print("MANQUANT :", e)
    ok = False
except AssertionError as e:
    print("INVALIDE :", e)
    ok = False

print("\nPRÊT À DÉPLOYER (glisser site/ sur Netlify Drop)" if ok else "\nCORRIGER AVANT DÉPLOIEMENT")
sys.exit(0 if ok else 1)
