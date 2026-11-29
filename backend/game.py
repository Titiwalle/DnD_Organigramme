"""Onglet Jeu : scènes du Maître MJ, images, pions des personnages, scène affichée aux joueurs.

Collections :
- scenes      : une scène par document (images placées, pions, verrou) ;
- game_images : les fichiers image importés (binaire), servis par /api/game/images/<id> ;
- settings    : la clé « game » garde la scène affichée aux joueurs ;
- enemies     : les ennemis du Maître MJ (hors registre et hors liens), posables en pions.

Droits : seul un compte marqué « Maître MJ » (champ mj du compte) crée, modifie, affiche
les scènes. Les autres comptes ne lisent que la scène affichée (et seulement les pions des
fiches qu'ils ont le droit de voir).
"""
import base64
import re
import time
import uuid
from functools import wraps

from bson.binary import Binary
from flask import Blueprint, Response, abort, jsonify, request, session

import app as core
from db import get_db

bp = Blueprint("game", __name__, url_prefix="/api/game")

MAX_IMAGE_BYTES = 10 * 1024 * 1024
IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
DATA_URL_RE = re.compile(r"^data:(image/[a-z+]+);base64,(.+)$", re.S)

SCENE_MIN, SCENE_MAX = 300, 10000
DEFAULT_W, DEFAULT_H = 2400, 1600
TOKEN_MIN, TOKEN_MAX = 20, 600
MAX_IMAGES, MAX_TOKENS = 60, 120
FACTIONS = ("ally", "enemy", "npc")  # contour vert, rouge, bleu
FOG_CELL_RE = re.compile(r"^-?\d{1,4},-?\d{1,4}$")
MAX_FOG_CELLS = 40000


def clean_grid(raw):
    raw = raw if isinstance(raw, dict) else {}
    return {
        "enabled": bool(raw.get("enabled")),
        "size": int(_num(raw.get("size"), 10, 400, 70)),
        "opacity": round(_num(raw.get("opacity"), 0.05, 1, 0.35), 2),
    }


def clean_fog(raw):
    raw = raw if isinstance(raw, dict) else {}
    cells = []
    seen = set()
    for c in (raw.get("cells") or [])[:MAX_FOG_CELLS]:
        if isinstance(c, str) and FOG_CELL_RE.match(c) and c not in seen:
            seen.add(c)
            cells.append(c)
    return {"size": int(_num(raw.get("size"), 10, 400, 70)), "cells": cells}


def fogged(token, fog):
    """Le centre du pion est-il sous le brouillard ?"""
    if not fog or not fog.get("cells"):
        return False
    size = fog.get("size") or 70
    key = f"{int(token['x'] // size)},{int(token['y'] // size)}"
    return key in set(fog["cells"])


def db():
    return get_db()


def now_ms():
    return int(time.time() * 1000)


def current_user():
    return core.find_user(session.get("username", ""))


def mj_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user or not user.get("mj"):
            return jsonify({"error": "Réservé au Maître MJ."}), 403
        return fn(*args, **kwargs)
    return wrapper


def _num(value, lo, hi, default):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return default
    if n != n:  # NaN
        return default
    return max(lo, min(hi, n))


def _id(value):
    value = str(value or "")
    return value if re.fullmatch(r"[A-Za-z0-9_-]{1,40}", value) else uuid.uuid4().hex[:12]


def clean_images(raw, width, height, allowed_ids):
    images = []
    for item in (raw or [])[:MAX_IMAGES]:
        if not isinstance(item, dict) or item.get("imageId") not in allowed_ids:
            continue
        images.append({
            "id": _id(item.get("id")),
            "imageId": item["imageId"],
            "x": _num(item.get("x"), -width, 2 * width, 0),
            "y": _num(item.get("y"), -height, 2 * height, 0),
            "w": _num(item.get("w"), 10, 4 * width, 400),
            "h": _num(item.get("h"), 10, 4 * height, 300),
            "name": str(item.get("name") or "").strip()[:60],
            "hidden": bool(item.get("hidden")),
        })
    return images


def clean_tokens(raw, width, height, character_ids, enemy_ids=frozenset()):
    """Un pion pointe vers une fiche du registre, ou vers un ennemi (kind « enemy »)."""
    tokens = []
    for item in (raw or [])[:MAX_TOKENS]:
        if not isinstance(item, dict):
            continue
        ref = item.get("characterId")
        if ref in enemy_ids:
            kind = "enemy"
        elif ref in character_ids:
            kind = "character"
        else:
            continue
        tokens.append({
            "id": _id(item.get("id")),
            "characterId": ref,
            "kind": kind,
            "x": _num(item.get("x"), -2 * width, 6 * width, width / 2),
            "y": _num(item.get("y"), -2 * height, 6 * height, height / 2),
            "size": _num(item.get("size"), TOKEN_MIN, TOKEN_MAX, 90),
            "hidden": bool(item.get("hidden")),
            "faction": item.get("faction") if item.get("faction") in FACTIONS else "ally",
            "dead": bool(item.get("dead")),
        })
    return tokens


def public_scene(scene):
    doc = dict(scene)
    doc["id"] = doc.pop("_id")
    return doc


def active_scene_id():
    return core.get_setting("game", {}).get("activeSceneId")


def scene_summary(scene):
    return {
        "id": scene["_id"],
        "name": scene["name"],
        "locked": scene.get("locked", False),
        "images": len(scene.get("images", [])),
        "tokens": len(scene.get("tokens", [])),
        "updatedAt": scene.get("updatedAt"),
        "order": scene.get("order", 0),
    }


ORPHAN_GRACE_MS = 10 * 60 * 1000
TRASH_KEEP_MS = 30 * 24 * 3600 * 1000  # une scène supprimée reste 30 jours dans la corbeille
MAX_STROKES, MAX_POINTS = 300, 1500


def delete_orphan_images(scene_id, keep_ids):
    """Supprime les images retirées de la scène. Une image tout juste importée n'est pas encore
    placée : on lui laisse quelques minutes pour qu'une sauvegarde en cours ne l'efface pas."""
    db().game_images.delete_many({
        "sceneId": scene_id,
        "_id": {"$nin": list(keep_ids)},
        "createdAt": {"$lt": now_ms() - ORPHAN_GRACE_MS},
    })


# ---------- Maître MJ ----------

@bp.get("/scenes")
@core.login_required
@mj_required
def list_scenes():
    for old in db().scenes.find({"deletedAt": {"$lt": now_ms() - TRASH_KEEP_MS}}, {"_id": 1}):
        purge_scene(old["_id"])
    fields = {"images": 1, "tokens": 1, "name": 1, "locked": 1, "updatedAt": 1, "order": 1, "deletedAt": 1}
    scenes = list(db().scenes.find({}, fields).sort([("order", 1), ("createdAt", 1)]))
    trash = sorted((s for s in scenes if s.get("deletedAt")), key=lambda s: -s["deletedAt"])
    return jsonify({
        "scenes": [scene_summary(s) for s in scenes if not s.get("deletedAt")],
        "trash": [{**scene_summary(s), "deletedAt": s["deletedAt"]} for s in trash],
        "activeSceneId": active_scene_id(),
    })


def purge_scene(scene_id):
    db().scenes.delete_one({"_id": scene_id})
    db().game_images.delete_many({"sceneId": scene_id})


@bp.post("/scenes")
@core.login_required
@mj_required
def create_scene():
    body = request.get_json(force=True, silent=True) or {}
    name = (body.get("name") or "").strip()[:80] or "Nouvelle scène"
    last = db().scenes.find_one(sort=[("order", -1)])
    ts = now_ms()
    scene = {
        "_id": uuid.uuid4().hex[:12],
        "name": name,
        "order": (last.get("order", 0) + 1) if last else 1,
        "width": DEFAULT_W,
        "height": DEFAULT_H,
        "background": "#15130f",
        "locked": False,
        "images": [],
        "tokens": [],
        "createdAt": ts,
        "updatedAt": ts,
        "createdBy": session["username"],
    }
    db().scenes.insert_one(scene)
    return jsonify(public_scene(scene)), 201


@bp.get("/scenes/<scene_id>")
@core.login_required
@mj_required
def get_scene(scene_id):
    scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None})
    if not scene:
        abort(404)
    return jsonify(public_scene(scene))


@bp.put("/scenes/<scene_id>")
@core.login_required
@mj_required
def update_scene(scene_id):
    scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None})
    if not scene:
        abort(404)
    body = request.get_json(force=True, silent=True) or {}
    changes = {}

    if "name" in body:
        changes["name"] = (str(body.get("name") or "").strip()[:80]) or scene["name"]

    locked = bool(body["locked"]) if "locked" in body else scene.get("locked", False)
    changes["locked"] = locked

    # Taille, fond et images : modifiables seulement quand la scène est déverrouillée.
    width, height = scene.get("width", DEFAULT_W), scene.get("height", DEFAULT_H)
    if not scene.get("locked") or not locked:
        if "width" in body:
            width = int(_num(body.get("width"), SCENE_MIN, SCENE_MAX, width))
        if "height" in body:
            height = int(_num(body.get("height"), SCENE_MIN, SCENE_MAX, height))
        changes["width"], changes["height"] = width, height
        if "background" in body and re.fullmatch(r"#[0-9a-fA-F]{6}", str(body.get("background"))):
            changes["background"] = body["background"]
        if "images" in body:
            owned = {d["_id"] for d in db().game_images.find({"sceneId": scene_id}, {"_id": 1})}
            changes["images"] = clean_images(body.get("images"), width, height, owned)
    elif isinstance(body.get("images"), list):
        # Scène verrouillée : les images ne bougent plus, seuls le nom et « afficher / cacher » changent.
        sent = {i.get("id"): i for i in body["images"] if isinstance(i, dict)}
        changes["images"] = [
            {
                **img,
                "hidden": bool(sent[img["id"]].get("hidden")) if img["id"] in sent else img.get("hidden", False),
                "name": str(sent[img["id"]].get("name") or "").strip()[:60] if img["id"] in sent else img.get("name", ""),
            }
            for img in scene.get("images", [])
        ]

    if "grid" in body:
        changes["grid"] = clean_grid(body.get("grid"))
    if "fog" in body:
        changes["fog"] = clean_fog(body.get("fog"))

    if "tokens" in body:
        character_ids = {c["_id"] for c in db().characters.find({}, {"_id": 1})}
        enemy_ids = {e["_id"] for e in db().enemies.find({}, {"_id": 1})}
        changes["tokens"] = clean_tokens(body.get("tokens"), width, height, character_ids, enemy_ids)

    # Ordre de passage (cartes sous la scène), tour en cours et round.
    token_ids = [t["id"] for t in changes.get("tokens", scene.get("tokens", []))]
    if "initiative" in body or "tokens" in body:
        wanted = body["initiative"] if isinstance(body.get("initiative"), list) else scene.get("initiative", [])
        seen = set()
        changes["initiative"] = [i for i in wanted if i in token_ids and not (i in seen or seen.add(i))]
    if "turnId" in body:
        changes["turnId"] = body["turnId"] if body["turnId"] in token_ids else None
    elif scene.get("turnId") not in token_ids:
        changes["turnId"] = None
    if "turnId" in changes and changes["turnId"] != scene.get("turnId"):
        changes["strokes"] = []
        changes["liveAt"] = now_ms()
    if "round" in body:
        changes["round"] = int(_num(body.get("round"), 1, 999, 1))
    if "roundStartId" in body:
        changes["roundStartId"] = body["roundStartId"] if body["roundStartId"] in token_ids else None
    if "initiativeLocked" in body:
        changes["initiativeLocked"] = bool(body["initiativeLocked"])

    changes["updatedAt"] = now_ms()
    db().scenes.update_one({"_id": scene_id}, {"$set": changes})
    updated = db().scenes.find_one({"_id": scene_id})
    delete_orphan_images(scene_id, {img["imageId"] for img in updated.get("images", [])})
    return jsonify(public_scene(updated))


@bp.delete("/scenes/<scene_id>")
@core.login_required
@mj_required
def delete_scene(scene_id):
    """Sans ?definitif=1 : la scène part dans la corbeille (restaurable 30 jours)."""
    scene = db().scenes.find_one({"_id": scene_id}, {"deletedAt": 1})
    if not scene:
        abort(404)
    if request.args.get("definitif") == "1":
        if not scene.get("deletedAt"):
            return jsonify({"error": "Mets d'abord la scène à la corbeille."}), 409
        purge_scene(scene_id)
        return "", 204
    db().scenes.update_one({"_id": scene_id}, {"$set": {"deletedAt": now_ms()}})
    if active_scene_id() == scene_id:
        core.set_setting("game", {"activeSceneId": None, "updatedAt": now_ms()})
    return "", 204


@bp.post("/scenes/<scene_id>/restore")
@core.login_required
@mj_required
def restore_scene(scene_id):
    result = db().scenes.update_one({"_id": scene_id, "deletedAt": {"$ne": None}}, {"$unset": {"deletedAt": ""}})
    if not result.matched_count:
        abort(404)
    return jsonify(scene_summary(db().scenes.find_one({"_id": scene_id})))


@bp.post("/scenes/<scene_id>/images")
@core.login_required
@mj_required
def upload_image(scene_id):
    scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None}, {"locked": 1})
    if not scene:
        abort(404)
    if scene.get("locked"):
        return jsonify({"error": "Scène verrouillée : déverrouille-la pour importer des images."}), 409
    body = request.get_json(force=True, silent=True) or {}
    match = DATA_URL_RE.match(body.get("dataUrl") or "")
    if not match or match.group(1) not in IMAGE_MIMES:
        return jsonify({"error": "Format d'image non pris en charge (PNG, JPEG, WebP ou GIF)."}), 400
    try:
        data = base64.b64decode(match.group(2), validate=True)
    except (ValueError, TypeError):
        return jsonify({"error": "Image illisible."}), 400
    if len(data) > MAX_IMAGE_BYTES:
        return jsonify({"error": "Image trop lourde (10 Mo maximum)."}), 400
    image_id = uuid.uuid4().hex
    db().game_images.insert_one({
        "_id": image_id,
        "sceneId": scene_id,
        "mime": match.group(1),
        "data": Binary(data),
        "size": len(data),
        "createdAt": now_ms(),
    })
    return jsonify({"imageId": image_id}), 201


@bp.put("/active")
@core.login_required
@mj_required
def set_active():
    body = request.get_json(force=True, silent=True) or {}
    scene_id = body.get("sceneId")
    if scene_id:
        scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None}, {"locked": 1})
        if not scene:
            abort(404)
        if not scene.get("locked"):
            return jsonify({"error": "Verrouille la scène avant de l'afficher aux joueurs."}), 409
    core.set_setting("game", {"activeSceneId": scene_id or None, "updatedAt": now_ms()})
    return jsonify({"activeSceneId": scene_id or None})


# ---------- Tous les comptes connectés ----------

@bp.get("/active")
@core.login_required
def get_active():
    """Scène affichée aux joueurs. `version` change à chaque modification : le navigateur
    l'envoie (?v=) et reçoit {unchanged: true} tant que rien n'a bougé."""
    game = core.get_setting("game", {})
    scene_id = game.get("activeSceneId")
    scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None}) if scene_id else None
    version = f"{scene_id}:{scene.get('updatedAt') if scene else game.get('updatedAt')}:{scene.get('liveAt') if scene else ''}"
    if request.args.get("v") == version:
        return jsonify({"unchanged": True, "version": version})
    if not scene:
        return jsonify({"scene": None, "version": version})
    username = session.get("username")
    visible = {
        c["_id"]
        for c in db().characters.find({}, {"notRelease": 1, "createdBy": 1})
        if core.can_view_character(c, username)
    } | {e["_id"] for e in db().enemies.find({}, {"_id": 1})}
    doc = public_scene(scene)
    # Les joueurs ne reçoivent ni les calques cachés par le MJ ni les fiches qu'ils ne peuvent pas voir.
    doc["images"] = [i for i in doc.get("images", []) if not i.get("hidden")]
    fog = doc.get("fog")
    doc["tokens"] = [
        t for t in doc.get("tokens", [])
        if t["characterId"] in visible and not t.get("hidden") and not fogged(t, fog)
    ]
    shown = {t["id"] for t in doc["tokens"]}
    # Les joueurs n'ont pas accès à la liste des ennemis : on joint juste le nom et le portrait.
    enemy_refs = {t["characterId"] for t in doc["tokens"] if t.get("kind") == "enemy"}
    doc["enemies"] = {
        e["_id"]: {"id": e["_id"], "name": e.get("name", ""), "avatar": e.get("avatar", ""), "kind": "enemy"}
        for e in db().enemies.find({"_id": {"$in": list(enemy_refs)}}, {"name": 1, "avatar": 1})
    }
    doc["initiative"] = [i for i in doc.get("initiative", []) if i in shown]
    doc["hp"] = {k: v for k, v in (doc.get("hp") or {}).items() if k in shown}
    doc["strokes"] = doc.get("strokes") or []
    for key in ("roundStartId", "initiativeLocked", "deletedAt"):
        doc.pop(key, None)
    for key in ("createdBy",):
        doc.pop(key, None)
    return jsonify({"scene": doc, "version": version})


@bp.get("/images/<image_id>")
@core.login_required
def get_image(image_id):
    image = db().game_images.find_one({"_id": image_id})
    if not image:
        abort(404)
    user = current_user()
    # Un joueur ne voit que les images visibles de la scène affichée ; le MJ voit tout.
    if not (user and user.get("mj")):
        scene_id = active_scene_id()
        scene = db().scenes.find_one({"_id": scene_id}, {"images": 1}) if scene_id == image["sceneId"] else None
        if not scene or not any(i["imageId"] == image_id and not i.get("hidden") for i in scene.get("images", [])):
            abort(404)
    resp = Response(bytes(image["data"]), mimetype=image["mime"])
    resp.headers["Cache-Control"] = "private, max-age=31536000, immutable"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


def _turn_owner_scene(user):
    """Scène affichée, si c'est au personnage rattaché à ce compte de jouer."""
    scene_id = active_scene_id()
    scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None}) if scene_id else None
    if not scene or not user or not user.get("characterId"):
        return None
    current = next((t for t in scene.get("tokens", []) if t["id"] == scene.get("turnId")), None)
    if not current or current.get("hidden") or current["characterId"] != user["characterId"]:
        return None
    return scene


@bp.put("/scenes/<scene_id>/hp/<token_id>")
@core.login_required
def set_hp(scene_id, token_id):
    """PV d'un pion : le MJ pour tous, un joueur pour son personnage rattaché (scène affichée)."""
    user = current_user()
    scene = db().scenes.find_one({"_id": scene_id, "deletedAt": None}, {"tokens": 1})
    token = next((t for t in (scene or {}).get("tokens", []) if t["id"] == token_id), None)
    if not token:
        abort(404)
    is_mj = bool(user and user.get("mj"))
    owns = bool(
        user and user.get("characterId") == token["characterId"]
        and scene_id == active_scene_id() and not token.get("hidden")
    )
    if not (is_mj or owns):
        return jsonify({"error": "Tu ne peux modifier que les PV de ton personnage."}), 403
    hp = str((request.get_json(force=True, silent=True) or {}).get("hp") or "")[:40]
    ts = now_ms()
    db().scenes.update_one({"_id": scene_id}, {"$set": {f"hp.{token_id}": hp, "liveAt": ts}})
    return jsonify({"hp": hp})


@bp.post("/active/strokes")
@core.login_required
def add_stroke():
    user = current_user()
    scene = _turn_owner_scene(user)
    if not scene:
        return jsonify({"error": "Tu ne peux dessiner que pendant le tour de ton personnage."}), 403
    body = request.get_json(force=True, silent=True) or {}
    w, h = scene.get("width", DEFAULT_W), scene.get("height", DEFAULT_H)
    points = []
    for pt in (body.get("points") or [])[:MAX_POINTS]:
        if isinstance(pt, (list, tuple)) and len(pt) == 2:
            points.append([round(_num(pt[0], -2 * w, 6 * w, 0), 1), round(_num(pt[1], -2 * h, 6 * h, 0), 1)])
    if len(points) < 2:
        return jsonify({"error": "Trait trop court."}), 400
    if len(scene.get("strokes") or []) >= MAX_STROKES:
        return jsonify({"error": "Trop de dessins : efface d'abord."}), 409
    stroke = {
        "id": uuid.uuid4().hex[:10],
        "username": user["username"],
        "color": user.get("color") or "#e6c458",
        "width": round(_num(body.get("width"), 1, 80, 6), 1),
        "points": points,
    }
    db().scenes.update_one({"_id": scene["_id"]}, {"$push": {"strokes": stroke}, "$set": {"liveAt": now_ms()}})
    return jsonify(stroke), 201


@bp.delete("/active/strokes")
@core.login_required
def clear_my_strokes():
    """Efface les dessins de ce compte sur la scène affichée."""
    user = current_user()
    scene_id = active_scene_id()
    if not scene_id or not user:
        return "", 204
    db().scenes.update_one(
        {"_id": scene_id},
        {"$pull": {"strokes": {"username": user["username"]}}, "$set": {"liveAt": now_ms()}},
    )
    return "", 204


@bp.delete("/scenes/<scene_id>/strokes")
@core.login_required
@mj_required
def clear_all_strokes(scene_id):
    db().scenes.update_one({"_id": scene_id}, {"$set": {"strokes": [], "liveAt": now_ms()}})
    return "", 204


@bp.get("/scenes/<scene_id>/live")
@core.login_required
@mj_required
def scene_live(scene_id):
    """Ce que les joueurs changent pendant que le MJ édite : PV et dessins."""
    scene = db().scenes.find_one({"_id": scene_id}, {"hp": 1, "strokes": 1, "liveAt": 1})
    if not scene:
        abort(404)
    version = str(scene.get("liveAt") or 0)
    if request.args.get("v") == version:
        return jsonify({"unchanged": True, "version": version})
    return jsonify({"hp": scene.get("hp") or {}, "strokes": scene.get("strokes") or [], "version": version})


def remove_character_tokens(char_id):
    """Appelé à la suppression d'une fiche : ses pions disparaissent de toutes les scènes."""
    db().scenes.update_many(
        {"tokens.characterId": char_id},
        {"$pull": {"tokens": {"characterId": char_id}}, "$set": {"updatedAt": now_ms()}},
    )


# ---------------------------------------------------------------- ennemis (Maître MJ)

ENEMY_TEXT_LIMITS = {"name": 80, "classe": 60, "fonction": 120, "description": 6000}
MAX_ENEMIES = 500


def public_enemy(e):
    doc = dict(e)
    doc["id"] = doc.pop("_id")
    return doc


def clean_enemy_fields(body):
    fields = {k: str(body.get(k) or "").strip()[:n] for k, n in ENEMY_TEXT_LIMITS.items() if k in body}
    if "avatar" in body:
        avatar = body.get("avatar") or ""
        if not isinstance(avatar, str) or len(avatar) > core.MAX_AVATAR_LENGTH:
            return fields, "Image trop lourde, réessaie avec une image plus légère."
        if avatar and not avatar.startswith("data:image/"):
            return fields, "Image invalide."
        fields["avatar"] = avatar
    return fields, None


def find_enemy(enemy_id):
    enemy = db().enemies.find_one({"_id": enemy_id})
    if not enemy:
        abort(404)
    return enemy


@bp.get("/enemies")
@core.login_required
@mj_required
def list_enemies():
    return jsonify([public_enemy(e) for e in db().enemies.find().sort("name", 1)])


@bp.post("/enemies")
@core.login_required
@mj_required
def create_enemy():
    fields, error = clean_enemy_fields(request.get_json(force=True, silent=True) or {})
    if error:
        return jsonify({"error": error}), 400
    if not fields.get("name"):
        return jsonify({"error": "Donne un nom à l'ennemi."}), 400
    if db().enemies.count_documents({}) >= MAX_ENEMIES:
        return jsonify({"error": "Trop d'ennemis : supprimes-en d'abord."}), 409
    enemy = {
        "_id": uuid.uuid4().hex[:12],
        "name": "", "classe": "", "fonction": "", "description": "", "avatar": "",
        **fields,
        "sheet": None,
        "createdBy": session["username"],
        "createdAt": now_ms(),
        "updatedAt": now_ms(),
    }
    db().enemies.insert_one(enemy)
    return jsonify(public_enemy(enemy)), 201


@bp.put("/enemies/<enemy_id>")
@core.login_required
@mj_required
def update_enemy(enemy_id):
    find_enemy(enemy_id)
    fields, error = clean_enemy_fields(request.get_json(force=True, silent=True) or {})
    if error:
        return jsonify({"error": error}), 400
    if "name" in fields and not fields["name"]:
        return jsonify({"error": "Donne un nom à l'ennemi."}), 400
    fields["updatedAt"] = now_ms()
    db().enemies.update_one({"_id": enemy_id}, {"$set": fields})
    return jsonify(public_enemy(find_enemy(enemy_id)))


@bp.put("/enemies/<enemy_id>/sheet")
@core.login_required
@mj_required
def update_enemy_sheet(enemy_id):
    find_enemy(enemy_id)
    sheet = core.clean_sheet(request.get_json(force=True, silent=True) or {})
    db().enemies.update_one({"_id": enemy_id}, {"$set": {"sheet": sheet, "updatedAt": now_ms()}})
    return jsonify(public_enemy(find_enemy(enemy_id)))


@bp.delete("/enemies/<enemy_id>")
@core.login_required
@mj_required
def delete_enemy(enemy_id):
    find_enemy(enemy_id)
    db().enemies.delete_one({"_id": enemy_id})
    remove_character_tokens(enemy_id)
    return "", 204
