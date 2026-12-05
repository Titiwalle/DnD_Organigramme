"""Accès à MongoDB pour le Registre.

Collections de la base (nom tiré de MONGODB_URI, « registre » par défaut) :
- characters     : une fiche par document (_id = id de la fiche) ;
- users          : un compte par document (_id = pseudo en minuscules). Le mot de passe n'est
                   JAMAIS stocké en clair : seul son hachage (passwordHash, scrypt via Werkzeug)
                   est enregistré, et il n'est jamais renvoyé par l'API ;
- relations      : un lien par document (_id = id du lien) ;
- canvas_layouts : la vue « Liens » de chaque compte (_id = pseudo) ;
- settings       : listes et réglages partagés, un document par clé
                   (statuts, affectations, roles, relation_types, mascot_config).
"""
import copy
import os
import threading

from pymongo import MongoClient
from pymongo.uri_parser import parse_uri

_lock = threading.Lock()
_db = None


def get_db():
    global _db
    if _db is None:
        with _lock:
            if _db is None:
                uri = os.environ.get("MONGODB_URI", "mongodb://localhost:27017/registre")
                name = parse_uri(uri).get("database") or "registre"
                client = MongoClient(uri, serverSelectionTimeoutMS=5000, tz_aware=False)
                _db = client[name]
    return _db


def strip_id(doc):
    """Retire le champ interne _id avant de renvoyer un document au navigateur."""
    if doc is None:
        return None
    doc = dict(doc)
    doc.pop("_id", None)
    return doc


def get_setting(key, default):
    doc = get_db().settings.find_one({"_id": key})
    return doc["value"] if doc else copy.deepcopy(default)


def set_setting(key, value):
    get_db().settings.replace_one({"_id": key}, {"_id": key, "value": value}, upsert=True)


def ensure_indexes():
    db = get_db()
    db.characters.create_index("updatedAt")
    db.relations.create_index("fromId")
    db.relations.create_index("toId")
    db.scenes.create_index("order")
    db.scenes.create_index("tokens.characterId")
    db.game_images.create_index("sceneId")
    db.character_media.create_index("characterId")
    db.enemies.create_index("name")
    db.duels.create_index("updatedAt")
