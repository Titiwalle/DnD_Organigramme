"""Importe les anciennes données JSON (export ZIP de l'onglet Admin, ou dossier data/) dans MongoDB.

Usage (dans le conteneur, sur le VPS) :
    python import_json.py /chemin/registre-sauvegarde.zip            # base vide uniquement
    python import_json.py /chemin/registre-sauvegarde.zip --replace  # efface puis réimporte

- Les mots de passe restent hachés : seuls les hachages (passwordHash) de l'export sont copiés.
- Si ADMIN_PASSWORD est définie, le mot de passe du compte Admin est remplacé par celui-ci
  (haché avant d'être enregistré ; le compte est créé s'il manque).
"""
import argparse
import json
import os
import sys
import time
import zipfile

from werkzeug.security import generate_password_hash

from db import ensure_indexes, get_db, set_setting

FILES = (
    "characters.json", "users.json", "relations.json", "statuts.json", "affectations.json",
    "roles.json", "relation_types.json", "canvas_layouts.json", "mascot_config.json",
)
SETTING_FILES = {
    "statuts.json": "statuts",
    "affectations.json": "affectations",
    "roles.json": "roles",
    "relation_types.json": "relation_types",
    "mascot_config.json": "mascot_config",
}


def read_source(path):
    data = {}
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as zf:
            names = {os.path.basename(n): n for n in zf.namelist()}
            for f in FILES:
                if f in names:
                    data[f] = json.loads(zf.read(names[f]).decode("utf-8"))
    else:
        for f in FILES:
            p = os.path.join(path, f)
            if os.path.exists(p):
                with open(p, encoding="utf-8") as fh:
                    data[f] = json.load(fh)
    return data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", help="ZIP exporté depuis l'onglet Admin, ou dossier contenant les .json")
    parser.add_argument("--replace", action="store_true", help="vide la base avant d'importer")
    args = parser.parse_args()

    db = get_db()
    data = read_source(args.source)
    if "characters.json" not in data:
        sys.exit("characters.json introuvable dans la source : rien importé.")

    existing = db.characters.count_documents({}) + db.relations.count_documents({})
    if existing and not args.replace:
        sys.exit(f"La base contient déjà {existing} fiches/liens. Relance avec --replace pour l'écraser.")
    if args.replace:
        for name in ("characters", "users", "relations", "canvas_layouts", "settings"):
            db[name].delete_many({})

    ensure_indexes()

    characters = [{"_id": c["id"], **c} for c in data.get("characters.json", [])]
    if characters:
        db.characters.insert_many(characters)

    relations = [{"_id": r["id"], **r} for r in data.get("relations.json", [])]
    if relations:
        db.relations.insert_many(relations)

    users = []
    for u in data.get("users.json", []):
        if "passwordHash" not in u:
            print(f"  compte {u['username']} sans hachage de mot de passe : ignoré")
            continue
        users.append({"_id": u["username"].lower(), **u})
    if users:
        db.users.insert_many(users)

    for username, layout in (data.get("canvas_layouts.json") or {}).items():
        db.canvas_layouts.replace_one({"_id": username}, {"_id": username, **layout}, upsert=True)

    for filename, key in SETTING_FILES.items():
        if filename in data:
            set_setting(key, data[filename])

    admin_password = os.environ.get("ADMIN_PASSWORD")
    if admin_password:
        db.users.update_one(
            {"_id": "admin"},
            {
                "$set": {"passwordHash": generate_password_hash(admin_password), "role": "admin"},
                "$setOnInsert": {"username": "Admin", "createdAt": int(time.time() * 1000)},
            },
            upsert=True,
        )
        print("  mot de passe Admin remplacé par ADMIN_PASSWORD (haché)")

    print(
        f"Import terminé : {len(characters)} fiches, {len(relations)} liens, "
        f"{db.users.count_documents({})} comptes, {len(data.get('canvas_layouts.json') or {})} vues Liens."
    )


if __name__ == "__main__":
    main()
