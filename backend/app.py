import base64
import io
import json
import os
import re
import secrets
import sys
import threading
import time
import uuid
import zipfile
from functools import wraps

from bson.binary import Binary
from flask import Flask, abort, jsonify, request, send_file, session
from pymongo.errors import DuplicateKeyError
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

from db import ensure_indexes, get_db, get_setting, set_setting, strip_id

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

MAX_MASCOT_VALUE_LENGTH = 1_800_000  # ~ image de 1.3 Mo encodée en base64, ou du texte largement suffisant
MASCOT_STATES = ("talking", "clicked", "hover")

DEFAULT_STATUTS = [
    "Professeur",
    "Étudiant",
    "Chef de guilde",
    "Membre",
    "Recrue",
    "Garde",
    "Marchand",
    "Apprenti",
    "Ancien",
    "Fondatrice",
]

DEFAULT_AFFECTATION_COLOR = "#c9a227"

DEFAULT_AFFECTATIONS = [
    {"name": "Ville", "color": "#c9a227"},
    {"name": "Académie", "color": "#4a7566"},
    {"name": "Guilde", "color": "#b25656"},
    {"name": "Patapote", "color": "#8f7fe0"},
]

DEFAULT_ROLES = [
    {"name": "Principal", "color": "#c9a227"},
    {"name": "Secondaire", "color": "#4a7566"},
    {"name": "TAV", "color": "#c97ad1"},
]

MAX_AVATAR_LENGTH = 1_800_000  # ~ image de 1.3 Mo encodée en base64

DEFAULT_RELATION_TYPES = [
    {"name": "Parent", "color": "#e6c458", "showArrow": True},
    {"name": "Enfant", "color": "#e6c458", "showArrow": True},
    {"name": "Grand-parent", "color": "#e6c458", "showArrow": True},
    {"name": "Petit-enfant", "color": "#e6c458", "showArrow": True},
    {"name": "Frère/Sœur", "color": "#e6c458", "showArrow": True},
    {"name": "Oncle/Tante", "color": "#e6c458", "showArrow": True},
    {"name": "Neveu/Nièce", "color": "#e6c458", "showArrow": True},
    {"name": "Cousin/Cousine", "color": "#e6c458", "showArrow": True},
    {"name": "Allié", "color": "#62967f", "showArrow": True},
    {"name": "Rival", "color": "#b25656", "showArrow": True},
    {"name": "Ami", "color": "#62967f", "showArrow": True},
    {"name": "Mentor", "color": "#62967f", "showArrow": True},
    {"name": "Élève", "color": "#62967f", "showArrow": True},
    {"name": "Autre", "color": "#786c56", "showArrow": True},
]

# Réglages partagés (collection settings) : clé -> valeur par défaut
SETTINGS_DEFAULTS = {
    "statuts": DEFAULT_STATUTS,
    "affectations": DEFAULT_AFFECTATIONS,
    "roles": DEFAULT_ROLES,
    "relation_types": DEFAULT_RELATION_TYPES,
    "mascot_config": {},
}

FRONTEND_DIST = os.environ.get("FRONTEND_DIST") or os.path.join(BASE_DIR, "..", "frontend", "dist")

app = Flask(__name__, static_folder=FRONTEND_DIST, static_url_path="")

# Clé qui signe les cookies de session. Sans SECRET_KEY, une clé aléatoire est tirée à chaque
# démarrage (les sessions sautent au redémarrage, mais personne ne peut deviner la clé).
_secret = os.environ.get("SECRET_KEY")
if not _secret:
    print("ATTENTION : SECRET_KEY absente, clé de session aléatoire (sessions perdues au redémarrage).",
          file=sys.stderr)
    _secret = secrets.token_hex(32)
app.secret_key = _secret
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    # En production (HTTPS), le cookie n'est jamais envoyé en clair.
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE") == "1",
)
# Derrière Caddy : la vraie adresse du visiteur est dans X-Forwarded-For (sert à la limite de tentatives).
if os.environ.get("BEHIND_PROXY") == "1":
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)


@app.get("/")
def serve_frontend():
    return app.send_static_file("index.html")


def now_ms():
    return int(time.time() * 1000)


def db():
    return get_db()


def ensure_storage():
    """Crée les index, les réglages par défaut et, si aucun compte n'existe, le compte Admin
    (mot de passe lu dans ADMIN_PASSWORD : il n'y a plus de mot de passe par défaut dans le code)."""
    ensure_indexes()
    for key, default in SETTINGS_DEFAULTS.items():
        db().settings.update_one({"_id": key}, {"$setOnInsert": {"value": default}}, upsert=True)
    if db().users.count_documents({}) == 0:
        admin_password = os.environ.get("ADMIN_PASSWORD")
        if admin_password:
            try:
                db().users.insert_one({
                    "_id": "admin",
                    "username": "Admin",
                    "passwordHash": generate_password_hash(admin_password),
                    "role": "admin",
                    "createdAt": now_ms(),
                })
                print("Compte Admin créé (mot de passe tiré de ADMIN_PASSWORD).", file=sys.stderr)
            except DuplicateKeyError:
                pass  # un autre processus l'a créé en même temps
        else:
            print("ATTENTION : aucun compte et ADMIN_PASSWORD absente, personne ne peut se connecter.",
                  file=sys.stderr)


_storage_ready = False
_storage_lock = threading.Lock()


@app.before_request
def _init_storage_once():
    global _storage_ready
    if not _storage_ready:
        with _storage_lock:
            if not _storage_ready:
                ensure_storage()
                _storage_ready = True


def ci_regex(value):
    """Filtre MongoDB « égal à value, sans tenir compte de la casse »."""
    return {"$regex": f"^{re.escape(value)}$", "$options": "i"}


# ---------- Réglages partagés ----------

def load_statuts():
    return get_setting("statuts", DEFAULT_STATUTS)


def save_statuts(statuts):
    set_setting("statuts", statuts)


def remember_statut(value):
    """Ajoute une nouvelle valeur de fonction/statut à la liste connue, si elle n'y est pas déjà (comparaison insensible à la casse)."""
    value = (value or "").strip()
    if not value:
        return
    statuts = load_statuts()
    if not any(s.lower() == value.lower() for s in statuts):
        statuts.append(value)
        save_statuts(statuts)


def load_affectations():
    raw = get_setting("affectations", DEFAULT_AFFECTATIONS)
    # Compatibilité : d'anciennes installations stockent une simple liste de noms (chaînes).
    return [a if isinstance(a, dict) else {"name": a, "color": DEFAULT_AFFECTATION_COLOR} for a in raw]


def save_affectations(affectations):
    set_setting("affectations", affectations)


def find_affectation(affectations, name):
    return next((a for a in affectations if a["name"].lower() == name.lower()), None)


def load_roles():
    raw = get_setting("roles", DEFAULT_ROLES)
    return [r if isinstance(r, dict) else {"name": r, "color": DEFAULT_AFFECTATION_COLOR} for r in raw]


def save_roles(roles):
    set_setting("roles", roles)


def find_role(roles, name):
    return next((r for r in roles if r["name"].lower() == name.lower()), None)


def load_relation_types():
    raw = get_setting("relation_types", DEFAULT_RELATION_TYPES)
    # Compatibilité : d'anciennes installations stockent une simple liste de noms (chaînes),
    # ou des objets sans showArrow (ajouté plus tard).
    result = []
    for t in raw:
        if not isinstance(t, dict):
            result.append({"name": t, "color": DEFAULT_AFFECTATION_COLOR, "showArrow": True})
        else:
            t.setdefault("showArrow", True)
            result.append(t)
    return result


def save_relation_types(types):
    set_setting("relation_types", _autre_last(types))


def load_mascot_config():
    return get_setting("mascot_config", {})


def save_mascot_config(config):
    set_setting("mascot_config", config)


def _autre_last(types):
    """Garde 'Autre' en dernière position de la liste, s'il y est présent."""
    others = [t for t in types if t["name"].lower() != "autre"]
    autres = [t for t in types if t["name"].lower() == "autre"]
    return others + autres


def find_relation_type(types, name):
    return next((t for t in types if t["name"].lower() == name.lower()), None)


def remember_relation_type(value):
    """Ajoute un type de lien personnalisé (saisi via 'Autre') à la liste connue, s'il n'y
    est pas déjà — pour qu'il devienne un vrai type sélectionnable la prochaine fois."""
    value = (value or "").strip()
    if not value:
        return
    types = load_relation_types()
    if not find_relation_type(types, value):
        types.append({"name": value, "color": DEFAULT_AFFECTATION_COLOR, "showArrow": True})
        save_relation_types(types)


# ---------- Comptes ----------

def find_user(username):
    return db().users.find_one({"_id": (username or "").lower()})


def public_user(u):
    """Ce que l'API montre d'un compte : jamais le hachage du mot de passe."""
    return {
        "username": u["username"],
        "role": u["role"],
        "mj": bool(u.get("mj")),
        "characterId": u.get("characterId"),
        "color": u.get("color"),
        "createdAt": u["createdAt"],
    }


def other_admins_count(username):
    return db().users.count_documents({"role": "admin", "_id": {"$ne": username.lower()}})


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if "username" not in session:
            return jsonify({"error": "Connexion requise."}), 401
        return fn(*args, **kwargs)
    return wrapper


def write_access_required(fn):
    """Bloque l'écriture pour les comptes en lecture seule (rôle 'lecteur'). Le canvas Liens
    (positions, zoom, cadrage) n'utilise pas ce décorateur : chacun peut toujours réarranger
    sa propre vue, lecture seule ou non."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        current = find_user(session.get("username", ""))
        if current and current["role"] == "lecteur":
            return jsonify({"error": "Ton compte est en lecture seule."}), 403
        return fn(*args, **kwargs)
    return wrapper


def admin_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        current = find_user(session.get("username", ""))
        if not current or current["role"] != "admin":
            return jsonify({"error": "Réservé aux comptes admin."}), 403
        return fn(*args, **kwargs)
    return wrapper


def main_admin_required(fn):
    """Réservé au compte Admin lui-même, pas aux autres comptes qui ont juste le rôle admin
    (ceux-là ont accès à l'onglet Admin, mais pas à la gestion des comptes)."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if session.get("username", "").lower() != "admin":
            return jsonify({"error": "Réservé au compte Admin."}), 403
        return fn(*args, **kwargs)
    return wrapper


def thetas_required(fn):
    """Réservé au compte Thêtas Skoupa : seul lui peut personnaliser la mascotte."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if session.get("username", "").lower() != "thêtas skoupa":
            return jsonify({"error": "Réservé au compte Thêtas Skoupa."}), 403
        return fn(*args, **kwargs)
    return wrapper


# ---------- Limite de tentatives de connexion ----------
# 10 échecs en 15 min, par adresse IP ou par pseudo, bloquent les essais suivants (en mémoire :
# le serveur tourne avec un seul processus).
LOGIN_WINDOW_S = 15 * 60
LOGIN_MAX_FAILURES = 10
_login_failures = {}
_login_lock = threading.Lock()


def _recent_failures(key, now):
    stamps = [t for t in _login_failures.get(key, []) if now - t < LOGIN_WINDOW_S]
    if stamps:
        _login_failures[key] = stamps
    else:
        _login_failures.pop(key, None)
    return stamps


def login_blocked(keys):
    now = time.time()
    with _login_lock:
        return any(len(_recent_failures(k, now)) >= LOGIN_MAX_FAILURES for k in keys)


def record_login_failure(keys):
    now = time.time()
    with _login_lock:
        for k in keys:
            _login_failures.setdefault(k, []).append(now)


# ---------- Fiches ----------

def find_character(char_id):
    return db().characters.find_one({"_id": char_id})


def can_view_character(character, username):
    """Une fiche 'Not Release' n'est visible que par sa créatrice et le compte 'Maitre'."""
    if not character.get("notRelease"):
        return True
    username = (username or "").lower()
    if (character.get("createdBy") or "").lower() == username:
        return True
    if username == "maitre":
        return True
    return False


def characters_visibility_index():
    """{id: fiche réduite} pour décider vite de la visibilité des liens (sans les avatars)."""
    return {
        c["_id"]: c
        for c in db().characters.find({}, {"notRelease": 1, "createdBy": 1})
    }


def relation_endpoint_visible(kind, char_id, username, index=None):
    if kind != "character":
        return True
    character = index.get(char_id) if index is not None else find_character(char_id)
    if not character:
        return True  # personnage supprimé : rien à cacher, laisse la route gérer le 404
    return can_view_character(character, username)


def save_character(character):
    doc = dict(character)
    doc["_id"] = character["id"]
    db().characters.replace_one({"_id": doc["_id"]}, doc, upsert=True)


@app.get("/api/health")
def health():
    try:
        db().command("ping")
    except Exception:
        return jsonify({"status": "db-unreachable"}), 503
    return jsonify({"status": "ok"})


@app.post("/api/login")
def login():
    body = request.get_json(force=True, silent=True) or {}
    username = (body.get("username") or "").strip()
    password = body.get("password") or ""
    keys = ("ip:" + (request.remote_addr or "?"), "user:" + username.lower())
    if login_blocked(keys):
        return jsonify({"error": "Trop de tentatives. Réessaie dans 15 minutes."}), 429
    user = find_user(username)
    if not user or not check_password_hash(user["passwordHash"], password):
        record_login_failure(keys)
        return jsonify({"error": "Identifiants incorrects."}), 401
    session.clear()
    session["username"] = user["username"]
    session["role"] = user["role"]
    return jsonify(public_user(user))


@app.post("/api/logout")
def logout():
    session.clear()
    return "", 204


@app.get("/api/me")
def me():
    if "username" not in session:
        return jsonify(None)
    current = find_user(session["username"])
    if not current:
        session.clear()
        return jsonify(None)
    session["role"] = current["role"]
    return jsonify({
        "username": current["username"],
        "role": current["role"],
        "mj": bool(current.get("mj")),
        "characterId": current.get("characterId"),
        "color": current.get("color"),
    })


COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


@app.put("/api/me/color")
@login_required
def set_my_color():
    """Couleur choisie par le compte qui a un personnage rattaché (nom en haut, dessins)."""
    user = find_user(session["username"])
    if not user or not user.get("characterId"):
        return jsonify({"error": "Il faut un personnage rattaché pour choisir une couleur."}), 403
    color = (request.get_json(force=True, silent=True) or {}).get("color")
    if not isinstance(color, str) or not COLOR_RE.match(color):
        return jsonify({"error": "Couleur invalide."}), 400
    db().users.update_one({"_id": user["_id"]}, {"$set": {"color": color.lower()}})
    return jsonify({"color": color.lower()})


@app.get("/api/users")
@login_required
@main_admin_required
def list_users():
    users = db().users.find({}, {"passwordHash": 0}).sort("createdAt", 1)
    return jsonify([public_user(u) for u in users])


@app.post("/api/users")
@login_required
@main_admin_required
def create_user():
    body = request.get_json(force=True) or {}
    username = (body.get("username") or "").strip()
    password = body.get("password") or ""
    role = body.get("role") if body.get("role") in ("admin", "member", "lecteur") else "member"

    if not username or len(password) < 4:
        return jsonify({"error": "Pseudo requis, mot de passe de 4 caractères minimum."}), 400

    user = {
        "_id": username.lower(),
        "username": username,
        "passwordHash": generate_password_hash(password),
        "role": role,
        "createdAt": now_ms(),
    }
    try:
        db().users.insert_one(user)
    except DuplicateKeyError:
        return jsonify({"error": "Ce pseudo existe déjà."}), 400
    return jsonify(public_user(user)), 201


@app.put("/api/users/<username>")
@login_required
@main_admin_required
def update_user(username):
    body = request.get_json(force=True) or {}
    user = find_user(username)
    if not user:
        abort(404)

    changes = {}
    new_role = body.get("role")
    if new_role in ("admin", "member", "lecteur") and new_role != user["role"]:
        if user["role"] == "admin" and new_role != "admin" and other_admins_count(user["username"]) == 0:
            return jsonify({"error": "Il doit rester au moins un compte admin."}), 400
        changes["role"] = new_role

    if "mj" in body and bool(body["mj"]) != bool(user.get("mj")):
        changes["mj"] = bool(body["mj"])

    if "characterId" in body:
        char_id = body.get("characterId") or None
        if char_id and not find_character(char_id):
            return jsonify({"error": "Personnage introuvable."}), 400
        changes["characterId"] = char_id

    new_password = body.get("password")
    if new_password:
        if len(new_password) < 4:
            return jsonify({"error": "Mot de passe de 4 caractères minimum."}), 400
        changes["passwordHash"] = generate_password_hash(new_password)

    if changes:
        db().users.update_one({"_id": user["_id"]}, {"$set": changes})
        user.update(changes)
    if user["username"].lower() == session.get("username", "").lower():
        session["role"] = user["role"]
    return jsonify(public_user(user))


@app.delete("/api/users/<username>")
@login_required
@main_admin_required
def delete_user(username):
    user = find_user(username)
    if not user:
        abort(404)
    if user["username"].lower() == session.get("username", "").lower():
        return jsonify({"error": "Impossible de supprimer ton propre compte."}), 400
    if user["role"] == "admin" and other_admins_count(user["username"]) == 0:
        return jsonify({"error": "Impossible de supprimer le dernier compte admin."}), 400

    db().users.delete_one({"_id": user["_id"]})
    return "", 204


@app.get("/api/statuts")
@login_required
def list_statuts():
    statuts = load_statuts()
    return jsonify(sorted(statuts, key=lambda s: s.lower()))


@app.post("/api/statuts")
@login_required
@admin_required
def create_statut():
    body = request.get_json(force=True) or {}
    value = (body.get("value") or "").strip()
    if not value:
        return jsonify({"error": "Valeur requise."}), 400
    statuts = load_statuts()
    if any(s.lower() == value.lower() for s in statuts):
        return jsonify({"error": "Ce statut existe déjà."}), 400
    statuts.append(value)
    save_statuts(statuts)
    return jsonify(sorted(statuts, key=lambda s: s.lower())), 201


@app.delete("/api/statuts/<path:value>")
@login_required
@admin_required
def delete_statut(value):
    statuts = load_statuts()
    statuts = [s for s in statuts if s.lower() != value.lower()]
    save_statuts(statuts)
    return jsonify(sorted(statuts, key=lambda s: s.lower()))


@app.get("/api/roles")
@login_required
def list_roles():
    roles = load_roles()
    return jsonify(sorted(roles, key=lambda r: r["name"].lower()))


@app.post("/api/roles")
@login_required
@admin_required
def create_role():
    body = request.get_json(force=True) or {}
    value = (body.get("value") or "").strip()
    color = (body.get("color") or DEFAULT_AFFECTATION_COLOR).strip()
    if not value:
        return jsonify({"error": "Valeur requise."}), 400
    roles = load_roles()
    if find_role(roles, value):
        return jsonify({"error": "Ce rôle existe déjà."}), 400
    roles.append({"name": value, "color": color})
    save_roles(roles)
    return jsonify(sorted(roles, key=lambda r: r["name"].lower())), 201


@app.put("/api/roles/<path:value>")
@login_required
@admin_required
def update_role(value):
    body = request.get_json(force=True) or {}
    roles = load_roles()
    entry = find_role(roles, value)
    if not entry:
        abort(404)

    new_name = (body.get("name") or "").strip()
    if new_name and new_name.lower() != entry["name"].lower():
        if find_role(roles, new_name):
            return jsonify({"error": "Un rôle porte déjà ce nom."}), 400
        old_name = entry["name"]
        entry["name"] = new_name
        # Les fiches qui utilisaient l'ancien nom suivent le renommage.
        db().characters.update_many({"role": ci_regex(old_name)}, {"$set": {"role": new_name}})

    color = (body.get("color") or "").strip()
    if color:
        entry["color"] = color

    save_roles(roles)
    return jsonify(sorted(roles, key=lambda r: r["name"].lower()))


@app.delete("/api/roles/<path:value>")
@login_required
@admin_required
def delete_role(value):
    roles = load_roles()
    roles = [r for r in roles if r["name"].lower() != value.lower()]
    save_roles(roles)
    return jsonify(sorted(roles, key=lambda r: r["name"].lower()))


@app.get("/api/affectations")
@login_required
def list_affectations():
    affectations = load_affectations()
    return jsonify(sorted(affectations, key=lambda a: a["name"].lower()))


@app.post("/api/affectations")
@login_required
@admin_required
def create_affectation():
    body = request.get_json(force=True) or {}
    value = (body.get("value") or "").strip()
    color = (body.get("color") or DEFAULT_AFFECTATION_COLOR).strip()
    if not value:
        return jsonify({"error": "Valeur requise."}), 400
    affectations = load_affectations()
    if find_affectation(affectations, value):
        return jsonify({"error": "Cette affectation existe déjà."}), 400
    affectations.append({"name": value, "color": color})
    save_affectations(affectations)
    return jsonify(sorted(affectations, key=lambda a: a["name"].lower())), 201


@app.put("/api/affectations/<path:value>")
@login_required
@admin_required
def update_affectation_color(value):
    body = request.get_json(force=True) or {}
    affectations = load_affectations()
    entry = find_affectation(affectations, value)
    if not entry:
        abort(404)

    new_name = (body.get("name") or "").strip()
    if new_name and new_name.lower() != entry["name"].lower():
        if find_affectation(affectations, new_name):
            return jsonify({"error": "Une affectation porte déjà ce nom."}), 400
        old_name = entry["name"]
        entry["name"] = new_name
        # Les fiches qui utilisaient l'ancien nom suivent le renommage.
        db().characters.update_many(
            {"affectationType": ci_regex(old_name)}, {"$set": {"affectationType": new_name}}
        )

    color = (body.get("color") or "").strip()
    if color:
        entry["color"] = color

    save_affectations(affectations)
    return jsonify(sorted(affectations, key=lambda a: a["name"].lower()))


@app.delete("/api/affectations/<path:value>")
@login_required
@admin_required
def delete_affectation(value):
    affectations = load_affectations()
    affectations = [a for a in affectations if a["name"].lower() != value.lower()]
    save_affectations(affectations)
    return jsonify(sorted(affectations, key=lambda a: a["name"].lower()))


@app.get("/api/relation-types")
@login_required
def list_relation_types():
    return jsonify(load_relation_types())


@app.post("/api/relation-types")
@login_required
@admin_required
def create_relation_type():
    body = request.get_json(force=True) or {}
    value = (body.get("value") or "").strip()
    color = (body.get("color") or DEFAULT_AFFECTATION_COLOR).strip()
    if not value:
        return jsonify({"error": "Valeur requise."}), 400
    types = load_relation_types()
    if find_relation_type(types, value):
        return jsonify({"error": "Ce type de lien existe déjà."}), 400
    types.append({"name": value, "color": color, "showArrow": True})
    save_relation_types(types)
    return jsonify(load_relation_types()), 201


@app.put("/api/relation-types/<path:value>")
@login_required
@admin_required
def update_relation_type(value):
    body = request.get_json(force=True) or {}
    types = load_relation_types()
    entry = find_relation_type(types, value)
    if not entry:
        abort(404)

    new_name = (body.get("name") or "").strip()
    if new_name and new_name.lower() != entry["name"].lower():
        if value.lower() == "autre":
            return jsonify({"error": "Impossible de renommer 'Autre'."}), 400
        if find_relation_type(types, new_name):
            return jsonify({"error": "Un type de lien porte déjà ce nom."}), 400
        entry["name"] = new_name

    color = (body.get("color") or "").strip()
    if color:
        entry["color"] = color

    if "showArrow" in body:
        entry["showArrow"] = bool(body.get("showArrow"))

    save_relation_types(types)
    return jsonify(load_relation_types())


@app.delete("/api/relation-types/<path:value>")
@login_required
@admin_required
def delete_relation_type(value):
    if value.lower() == "autre":
        return jsonify({"error": "Impossible de supprimer 'Autre'."}), 400
    types = load_relation_types()
    types = [t for t in types if t["name"].lower() != value.lower()]
    save_relation_types(types)
    return jsonify(load_relation_types())


@app.get("/api/canvas-layout")
@login_required
def get_canvas_layout():
    saved = db().canvas_layouts.find_one({"_id": session["username"]}) or {}
    return jsonify({
        "overrides": saved.get("overrides", {}),
        "zoom": saved.get("zoom", 1),
        "panOffset": saved.get("panOffset", {"x": 0, "y": 0}),
    })


@app.put("/api/canvas-layout")
@login_required
def save_canvas_layout():
    body = request.get_json(force=True) or {}
    overrides = body.get("overrides")
    if not isinstance(overrides, dict):
        return jsonify({"error": "Format invalide."}), 400
    layout_data = {
        "overrides": overrides,
        "zoom": body.get("zoom", 1),
        "panOffset": body.get("panOffset", {"x": 0, "y": 0}),
    }
    db().canvas_layouts.replace_one(
        {"_id": session["username"]}, {"_id": session["username"], **layout_data}, upsert=True
    )
    return jsonify(layout_data)


@app.delete("/api/canvas-layout")
@login_required
def reset_canvas_layout():
    db().canvas_layouts.delete_one({"_id": session["username"]})
    return "", 204


@app.get("/api/characters")
@login_required
def list_characters():
    username = session.get("username")
    data = [strip_id(c) for c in db().characters.find().sort("updatedAt", -1)]
    return jsonify([c for c in data if can_view_character(c, username)])


@app.post("/api/characters")
@login_required
@write_access_required
def create_character():
    body = request.get_json(force=True) or {}
    name = (body.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Le nom est obligatoire."}), 400

    avatar = body.get("avatar") or ""
    if len(avatar) > MAX_AVATAR_LENGTH:
        return jsonify({"error": "Image trop lourde, réessaie avec une image plus légère."}), 400

    author = session["username"]
    ts = now_ms()
    character = {
        "id": uuid.uuid4().hex[:12],
        "name": name,
        "role": body.get("role") or "Secondaire",
        "classe": body.get("classe") or "Autre",
        "classeCustom": body.get("classeCustom") or "",
        "avatar": avatar,
        "affectationType": body.get("affectationType") or "Ville",
        "affectationNom": body.get("affectationNom") or "",
        "affectationPlus": body.get("affectationPlus") or "",
        "descriptionGenerale": body.get("descriptionGenerale") or "",
        "descriptionAuteur": author,
        "descriptionUpdatedAt": ts,
        "temoignages": [],
        "notRelease": bool(body.get("notRelease")),
        "createdAt": ts,
        "createdBy": author,
        "updatedAt": ts,
    }

    save_character(character)
    remember_statut(character["affectationPlus"])
    return jsonify(character), 201


@app.get("/api/characters/<char_id>")
@login_required
def get_character(char_id):
    character = find_character(char_id)
    if not character or not can_view_character(character, session.get("username")):
        abort(404)
    return jsonify(strip_id(character))


@app.put("/api/characters/<char_id>")
@login_required
@write_access_required
def update_character(char_id):
    body = request.get_json(force=True) or {}
    name = (body.get("name") or "").strip()
    if not name:
        return jsonify({"error": "Le nom est obligatoire."}), 400

    avatar = body.get("avatar", None)
    if avatar is not None and len(avatar) > MAX_AVATAR_LENGTH:
        return jsonify({"error": "Image trop lourde, réessaie avec une image plus légère."}), 400

    character = strip_id(find_character(char_id))
    if not character or not can_view_character(character, session.get("username")):
        abort(404)

    if "notRelease" in body:
        requested = bool(body.get("notRelease"))
        if character.get("notRelease") and not requested:
            character["notRelease"] = False  # rendre publique : autorisé, irréversible
        elif requested and not character.get("notRelease"):
            return jsonify({"error": "Une fiche publique ne peut pas redevenir Not Release."}), 400

    author = session["username"]
    ts = now_ms()
    character.update(
        {
            "name": name,
            "role": body.get("role", character["role"]),
            "classe": body.get("classe", character["classe"]),
            "classeCustom": body.get("classeCustom", character.get("classeCustom", "")),
            "avatar": avatar if avatar is not None else character.get("avatar", ""),
            "affectationType": body.get("affectationType", character["affectationType"]),
            "affectationNom": body.get("affectationNom", character.get("affectationNom", "")),
            "affectationPlus": body.get("affectationPlus", character.get("affectationPlus", "")),
            "descriptionGenerale": body.get("descriptionGenerale", character.get("descriptionGenerale", "")),
            "descriptionAuteur": author,
            "descriptionUpdatedAt": ts,
            "updatedAt": ts,
        }
    )
    save_character(character)
    remember_statut(character["affectationPlus"])
    return jsonify(character)


@app.get("/api/relations")
@login_required
def list_relations():
    index = characters_visibility_index()
    username = session.get("username")
    relations = [
        strip_id(r) for r in db().relations.find().sort("createdAt", 1)
        if relation_endpoint_visible(r.get("fromKind", "character"), r["fromId"], username, index)
        and relation_endpoint_visible(r.get("toKind", "character"), r["toId"], username, index)
    ]
    return jsonify(relations)


@app.post("/api/relations")
@login_required
@write_access_required
def create_relation():
    body = request.get_json(force=True) or {}
    from_kind = body.get("fromKind") or "character"
    to_kind = body.get("toKind") or "character"
    from_id = body.get("fromId")
    to_id = body.get("toId")
    rel_type = (body.get("type") or "").strip()
    type_custom = (body.get("typeCustom") or "").strip()

    if from_kind not in ("character", "affectation") or to_kind not in ("character", "affectation"):
        return jsonify({"error": "Type d'extrémité invalide."}), 400
    if not from_id or not to_id or (from_kind == to_kind and from_id == to_id):
        return jsonify({"error": "Choisis deux extrémités différentes."}), 400
    if not rel_type:
        return jsonify({"error": "Le type de lien est obligatoire."}), 400

    if from_kind == "character":
        char = find_character(from_id)
        if not char or not can_view_character(char, session.get("username")):
            return jsonify({"error": "Personnage introuvable."}), 404
    else:
        if not str(from_id).strip():
            return jsonify({"error": "Affectation introuvable."}), 404

    if to_kind == "character":
        char = find_character(to_id)
        if not char or not can_view_character(char, session.get("username")):
            return jsonify({"error": "Personnage introuvable."}), 404
    else:
        if not str(to_id).strip():
            return jsonify({"error": "Affectation introuvable."}), 404

    relation = {
        "id": uuid.uuid4().hex[:12],
        "fromKind": from_kind,
        "fromId": from_id,
        "toKind": to_kind,
        "toId": to_id,
        "type": rel_type,
        "typeCustom": type_custom if rel_type == "Autre" else "",
        "createdBy": session["username"],
        "createdAt": now_ms(),
    }
    db().relations.insert_one({"_id": relation["id"], **relation})
    if rel_type == "Autre":
        remember_relation_type(type_custom)
    return jsonify(relation), 201


@app.delete("/api/relations/<relation_id>")
@login_required
@write_access_required
def delete_relation(relation_id):
    relation = db().relations.find_one({"_id": relation_id})
    if not relation:
        abort(404)
    username = session.get("username")
    if not relation_endpoint_visible(relation.get("fromKind", "character"), relation["fromId"], username) or \
       not relation_endpoint_visible(relation.get("toKind", "character"), relation["toId"], username):
        abort(404)
    db().relations.delete_one({"_id": relation_id})
    return "", 204


@app.delete("/api/characters/<char_id>")
@login_required
@write_access_required
def delete_character(char_id):
    character = find_character(char_id)
    if not character or not can_view_character(character, session.get("username")):
        abort(404)
    db().characters.delete_one({"_id": char_id})
    db().relations.delete_many({
        "$or": [
            {"fromId": char_id, "fromKind": {"$in": ["character", None]}},
            {"toId": char_id, "toKind": {"$in": ["character", None]}},
        ]
    })
    game.remove_character_tokens(char_id)
    db().character_media.delete_many({"characterId": char_id})
    db().users.update_many({"characterId": char_id}, {"$set": {"characterId": None}})
    return "", 204


@app.put("/api/characters/<char_id>/testimony")
@login_required
@write_access_required
def upsert_testimony(char_id):
    body = request.get_json(force=True) or {}
    author = session["username"]
    text = (body.get("text") or "").strip()
    if not text:
        return jsonify({"error": "Texte requis."}), 400

    character = strip_id(find_character(char_id))
    if not character or not can_view_character(character, session.get("username")):
        abort(404)

    ts = now_ms()
    temoignages = character.setdefault("temoignages", [])
    existing = next((t for t in temoignages if t["author"] == author), None)
    if existing:
        existing["text"] = text
        existing["updatedAt"] = ts
    else:
        temoignages.append({"author": author, "text": text, "updatedAt": ts})

    character["updatedAt"] = ts
    save_character(character)
    return jsonify(character)


@app.delete("/api/characters/<char_id>/testimony")
@login_required
@write_access_required
def delete_testimony(char_id):
    author = session["username"]

    character = strip_id(find_character(char_id))
    if not character or not can_view_character(character, session.get("username")):
        abort(404)

    character["temoignages"] = [t for t in character.get("temoignages", []) if t["author"] != author]
    character["updatedAt"] = now_ms()
    save_character(character)
    return jsonify(character)


# ---------- Feuille de personnage (caractéristiques D&D 5e) ----------
ABILITIES = ("FOR", "DEX", "CON", "INT", "SAG", "CHA")
SKILLS = (
    "athletisme", "acrobaties", "discretion", "escamotage", "arcanes", "histoire",
    "investigation", "nature", "religion", "dressage", "medecine", "perception",
    "perspicacite", "survie", "intimidation", "persuasion", "representation", "tromperie",
)


def _int_in(value, lo, hi):
    """Entier borné, ou None si vide / invalide."""
    if value in (None, ""):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return max(lo, min(hi, n))


def clean_sheet(raw):
    """Ne garde que les champs connus, aux bonnes bornes (rien d'autre n'est enregistré)."""
    raw = raw if isinstance(raw, dict) else {}
    scores = raw.get("scores") if isinstance(raw.get("scores"), dict) else {}
    saves = raw.get("saves") if isinstance(raw.get("saves"), dict) else {}
    skills = raw.get("skills") if isinstance(raw.get("skills"), dict) else {}
    casting = raw.get("incantation")
    return {
        "sousClasse": str(raw.get("sousClasse") or "").strip()[:80],
        "espece": str(raw.get("espece") or "").strip()[:80],
        "niveau": _int_in(raw.get("niveau"), 1, 20),
        "scores": {a: _int_in(scores.get(a), 1, 30) for a in ABILITIES},
        "saves": {a: _int_in(saves.get(a), 0, 1) or 0 for a in ABILITIES},
        # 0 = rien, 1 = maîtrise, 2 = expertise (bonus de maîtrise doublé)
        "skills": {s: _int_in(skills.get(s), 0, 2) or 0 for s in SKILLS},
        "ca": _int_in(raw.get("ca"), 0, 40),
        "pvMax": _int_in(raw.get("pvMax"), 0, 999),
        "incantation": casting if casting in ABILITIES[3:] else "",
    }


@app.put("/api/characters/<char_id>/sheet")
@login_required
@write_access_required
def update_sheet(char_id):
    body = request.get_json(force=True, silent=True) or {}
    character = strip_id(find_character(char_id))
    if not character or not can_view_character(character, session.get("username")):
        abort(404)
    character["sheet"] = clean_sheet(body)
    character["updatedAt"] = now_ms()
    save_character(character)
    return jsonify(character)


# ---------- Fiche : équipement, photo de profil, médias ----------

EQUIP_BONUSES = ("ca", "saves", "skills", "initiative", "spell")
MAX_EQUIPMENT = 60
MAX_MEDIA_BYTES = 8 * 1024 * 1024
MAX_MEDIA_PER_CHARACTER = 80
MEDIA_DATA_URL_RE = re.compile(r"^data:(image/(?:png|jpeg|webp|gif));base64,(.+)$", re.S)


def clean_equipment(raw):
    items = []
    for item in (raw or [])[:MAX_EQUIPMENT]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:80]
        if not name:
            continue
        clean = {
            "id": str(item.get("id") or uuid.uuid4().hex[:10])[:20],
            "name": name,
            "equipped": bool(item.get("equipped")),
            "note": str(item.get("note") or "").strip()[:200],
        }
        for key in EQUIP_BONUSES:
            clean[key] = _int_in(item.get(key), -10, 10) or 0
        items.append(clean)
    return items


def editable_character(char_id):
    character = strip_id(find_character(char_id))
    if not character or not can_view_character(character, session.get("username")):
        abort(404)
    return character


@app.put("/api/characters/<char_id>/equipment")
@login_required
@write_access_required
def update_equipment(char_id):
    character = editable_character(char_id)
    body = request.get_json(force=True, silent=True) or {}
    character["equipment"] = clean_equipment(body.get("items"))
    character["updatedAt"] = now_ms()
    save_character(character)
    return jsonify(character)


# ---------- Fiche : ressources (emplacements de sorts, compteurs) et sorts ----------

MAX_COUNTERS = 30
MAX_SPELLS = 300
RESET_KINDS = ("short", "long", "none")
SPELL_ATTACKS = ("none", "attack", "save")


def _txt(value, limit):
    return str(value or "").strip()[:limit]


def clean_resources(raw):
    """Emplacements de sorts par niveau (max = None : calculé d'après la classe) et compteurs
    (Forme sauvage, Infusions, Rage, Ki…), chacun avec ce qui est déjà utilisé."""
    raw = raw if isinstance(raw, dict) else {}
    slots_raw = raw.get("slots") if isinstance(raw.get("slots"), dict) else {}
    slots = {}
    for lvl in range(1, 10):
        item = slots_raw.get(str(lvl))
        if not isinstance(item, dict):
            continue
        slots[str(lvl)] = {"max": _int_in(item.get("max"), 0, 20), "used": _int_in(item.get("used"), 0, 20) or 0}
    counters = []
    for item in (raw.get("counters") or [])[:MAX_COUNTERS]:
        if not isinstance(item, dict):
            continue
        builtin = item.get("builtin") if item.get("builtin") in ("wildshape", "infusions") else None
        name = _txt(item.get("name"), 60)
        if not name and not builtin:
            continue
        counters.append({
            "id": _txt(item.get("id") or uuid.uuid4().hex[:10], 20),
            "name": name,
            "builtin": builtin,
            "max": _int_in(item.get("max"), 0, 99),
            "used": _int_in(item.get("used"), 0, 99) or 0,
            "reset": item.get("reset") if item.get("reset") in RESET_KINDS else "long",
        })
    return {"slots": slots, "counters": counters}


def clean_spell(item):
    name = _txt(item.get("name"), 100)
    if not name:
        return None
    scaling = item.get("scaling") if isinstance(item.get("scaling"), dict) else {}
    spell = {
        "id": _txt(item.get("id") or uuid.uuid4().hex[:10], 20),
        "srd": _txt(item.get("srd"), 60) or None,
        "name": name,
        "nameEn": _txt(item.get("nameEn"), 100),
        "level": _int_in(item.get("level"), 0, 9) or 0,
        "school": _txt(item.get("school"), 40),
        "castingTime": _txt(item.get("castingTime"), 160),
        "range": _txt(item.get("range"), 80),
        "v": bool(item.get("v")),
        "s": bool(item.get("s")),
        "m": bool(item.get("m")),
        "material": _txt(item.get("material"), 300),
        "duration": _txt(item.get("duration"), 80),
        "concentration": bool(item.get("concentration")),
        "ritual": bool(item.get("ritual")),
        "prepared": bool(item.get("prepared")),
        "description": _txt(item.get("description"), 8000),
        "higherLevel": _txt(item.get("higherLevel"), 2000),
        "attack": item.get("attack") if item.get("attack") in SPELL_ATTACKS else "none",
        "saveAbility": item.get("saveAbility") if item.get("saveAbility") in ABILITIES else "",
        "onSave": "half" if item.get("onSave") == "half" else "none",
        "dice": _txt(item.get("dice"), 40),
        "damageType": _txt(item.get("damageType"), 30),
        "heal": bool(item.get("heal")),
        "scaling": {str(k): _txt(v, 40) for k, v in list(scaling.items())[:20] if _int_in(k, 0, 20) is not None},
        "scalingBy": item.get("scalingBy") if item.get("scalingBy") in ("slot", "character") else None,
    }
    return spell


@app.put("/api/characters/<char_id>/resources")
@login_required
@write_access_required
def update_resources(char_id):
    character = editable_character(char_id)
    character["resources"] = clean_resources(request.get_json(force=True, silent=True))
    character["updatedAt"] = now_ms()
    save_character(character)
    return jsonify(character)


@app.put("/api/characters/<char_id>/spells")
@login_required
@write_access_required
def update_spells(char_id):
    character = editable_character(char_id)
    raw = (request.get_json(force=True, silent=True) or {}).get("spells") or []
    spells = [sp for sp in (clean_spell(i) for i in raw[:MAX_SPELLS] if isinstance(i, dict)) if sp]
    character["spells"] = spells
    character["updatedAt"] = now_ms()
    save_character(character)
    return jsonify(character)


@app.put("/api/characters/<char_id>/avatar")
@login_required
@write_access_required
def update_avatar(char_id):
    character = editable_character(char_id)
    avatar = (request.get_json(force=True, silent=True) or {}).get("avatar") or ""
    if not isinstance(avatar, str) or len(avatar) > MAX_AVATAR_LENGTH:
        return jsonify({"error": "Image trop lourde, réessaie avec une image plus légère."}), 400
    if avatar and not avatar.startswith("data:image/"):
        return jsonify({"error": "Image invalide."}), 400
    character["avatar"] = avatar
    character["updatedAt"] = now_ms()
    save_character(character)
    return jsonify(character)


def public_media(m):
    return {"id": m["_id"], "createdBy": m.get("createdBy"), "createdAt": m.get("createdAt"), "size": m.get("size")}


@app.get("/api/characters/<char_id>/media")
@login_required
def list_media(char_id):
    editable_character(char_id)
    items = db().character_media.find({"characterId": char_id}, {"data": 0}).sort("createdAt", 1)
    return jsonify([public_media(m) for m in items])


@app.post("/api/characters/<char_id>/media")
@login_required
@write_access_required
def add_media(char_id):
    editable_character(char_id)
    if db().character_media.count_documents({"characterId": char_id}) >= MAX_MEDIA_PER_CHARACTER:
        return jsonify({"error": "Trop d'images pour ce personnage : supprimes-en d'abord."}), 409
    match = MEDIA_DATA_URL_RE.match((request.get_json(force=True, silent=True) or {}).get("dataUrl") or "")
    if not match:
        return jsonify({"error": "Format d'image non pris en charge (PNG, JPEG, WebP ou GIF)."}), 400
    try:
        data = base64.b64decode(match.group(2), validate=True)
    except (ValueError, TypeError):
        return jsonify({"error": "Image illisible."}), 400
    if len(data) > MAX_MEDIA_BYTES:
        return jsonify({"error": "Image trop lourde (8 Mo maximum)."}), 400
    media = {
        "_id": uuid.uuid4().hex,
        "characterId": char_id,
        "mime": match.group(1),
        "data": Binary(data),
        "size": len(data),
        "createdBy": session["username"],
        "createdAt": now_ms(),
    }
    db().character_media.insert_one(media)
    return jsonify(public_media(media)), 201


@app.delete("/api/characters/<char_id>/media/<media_id>")
@login_required
@write_access_required
def delete_media(char_id, media_id):
    editable_character(char_id)
    result = db().character_media.delete_one({"_id": media_id, "characterId": char_id})
    if not result.deleted_count:
        abort(404)
    return "", 204


@app.get("/api/media/<media_id>")
@login_required
def get_media(media_id):
    media = db().character_media.find_one({"_id": media_id})
    if not media:
        abort(404)
    character = find_character(media["characterId"])
    if not character or not can_view_character(character, session.get("username")):
        abort(404)
    resp = app.response_class(bytes(media["data"]), mimetype=media["mime"])
    resp.headers["Cache-Control"] = "private, max-age=31536000, immutable"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@app.get("/api/mascot-config")
@login_required
def get_mascot_config():
    return jsonify(load_mascot_config())


@app.put("/api/mascot-config")
@login_required
@thetas_required
def update_mascot_config():
    body = request.get_json(force=True) or {}
    state = body.get("state")
    value_type = body.get("type")
    value = body.get("value") or ""
    color = (body.get("color") or "").strip()
    try:
        size = int(body.get("size") or 100)
    except (TypeError, ValueError):
        size = 100
    size = max(50, min(200, size))
    try:
        duration = float(body.get("duration") or 2)
    except (TypeError, ValueError):
        duration = 2
    duration = max(1, min(10, duration))

    if state not in MASCOT_STATES:
        return jsonify({"error": "État invalide."}), 400
    if value_type not in ("image", "text"):
        return jsonify({"error": "Type invalide."}), 400
    if not value.strip():
        return jsonify({"error": "Valeur requise."}), 400
    if len(value) > MAX_MASCOT_VALUE_LENGTH:
        return jsonify({"error": "Image trop lourde, réessaie avec une image plus légère."}), 400

    config = load_mascot_config()
    entry = {"type": value_type, "value": value, "size": size, "duration": duration}
    if value_type == "text" and color:
        entry["color"] = color
    config[state] = entry
    save_mascot_config(config)
    return jsonify(config)


@app.put("/api/mascot-config/enabled")
@login_required
@thetas_required
def set_mascot_enabled():
    """Affiche ou masque la mascotte pour tout le monde."""
    body = request.get_json(force=True, silent=True) or {}
    config = load_mascot_config()
    config["enabled"] = bool(body.get("enabled"))
    save_mascot_config(config)
    return jsonify(config)


@app.delete("/api/mascot-config/<state>")
@login_required
@thetas_required
def reset_mascot_state(state):
    if state not in MASCOT_STATES:
        return jsonify({"error": "État invalide."}), 400
    config = load_mascot_config()
    config.pop(state, None)
    save_mascot_config(config)
    return jsonify(config)


def export_snapshot():
    """Toutes les données au format des anciens fichiers JSON (mêmes noms), SANS les
    hachages de mots de passe : l'export reste lisible par import_json.py."""
    def ordered(cursor):
        return [strip_id(d) for d in cursor]

    layouts = {d["_id"]: strip_id(d) for d in db().canvas_layouts.find()}
    return {
        "characters.json": ordered(db().characters.find().sort("createdAt", 1)),
        "users.json": [public_user(u) for u in db().users.find({}, {"passwordHash": 0}).sort("createdAt", 1)],
        "relations.json": ordered(db().relations.find().sort("createdAt", 1)),
        "statuts.json": load_statuts(),
        "affectations.json": load_affectations(),
        "roles.json": load_roles(),
        "relation_types.json": load_relation_types(),
        "canvas_layouts.json": layouts,
        "mascot_config.json": load_mascot_config(),
    }


@app.get("/api/admin/export-data")
@login_required
@admin_required
def export_data():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for filename, content in export_snapshot().items():
            zf.writestr(filename, json.dumps(content, ensure_ascii=False, indent=2))
    buffer.seek(0)
    timestamp = time.strftime("%Y%m%d-%H%M%S")
    return send_file(
        buffer,
        mimetype="application/zip",
        as_attachment=True,
        download_name=f"registre-sauvegarde-{timestamp}.zip"
    )


# Onglet Jeu (scènes du Maître MJ) : importé en dernier, il s'appuie sur les helpers ci-dessus.
import game  # noqa: E402

app.register_blueprint(game.bp)

# Onglet Test : duel 1 contre 1.
import duel  # noqa: E402

app.register_blueprint(duel.bp)


if __name__ == "__main__":
    # Développement uniquement. En production : gunicorn (voir Dockerfile).
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1", port=5000)
