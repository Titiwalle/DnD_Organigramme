"""Onglet « Test » : duel 1 contre 1 entre deux fiches du registre.

Collection :
- duels : un duel par document (combattants figés au lancement, tour, round, journal).

Tous les dés sont lancés ici, côté serveur : un joueur ne peut pas choisir son résultat.
Chaque combattant part avec ses PV max et tous ses emplacements de sorts : le duel ne
touche jamais aux vraies ressources de la fiche.

Qui joue quel combattant : le compte rattaché à la fiche ; le Maître MJ peut jouer les deux ;
le créateur du duel joue un combattant qu'aucun compte n'a rattaché (pratique pour tester seul).
"""
import re
import secrets
import time
import uuid

from flask import Blueprint, jsonify, request, session

import app as core
from db import get_db

bp = Blueprint("duel", __name__, url_prefix="/api/duels")

ABILITIES = ("FOR", "DEX", "CON", "INT", "SAG", "CHA")
FULL_CASTER_SLOTS = [
    [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
    [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
    [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1],
    [4, 3, 3, 3, 3, 2, 2, 1, 1],
]
FULL_CASTERS = ("Barde", "Clerc", "Druide", "Ensorceleur", "Magicien")
HALF_CASTERS = ("Paladin", "Ranger")
EXTRA_ATTACK = ("Barbare", "Guerrier", "Moine", "Paladin", "Ranger")
MAX_LOG = 400
POTIONS = 2
DICE_TERM_RE = re.compile(r"\s*([+-])?\s*(?:(\d*)d(\d+)|(\d+)|(mod))\s*", re.I)


def db():
    return get_db()


def now_ms():
    return int(time.time() * 1000)


def d(sides):
    return secrets.randbelow(sides) + 1


# ---------------------------------------------------------------- feuille → combattant

def _int(value, default=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def ability_mod(score):
    return (score - 10) // 2 if isinstance(score, int) else 0


def auto_slots(classe, level):
    if not level:
        return {}
    row = None
    if classe in FULL_CASTERS:
        row = FULL_CASTER_SLOTS[level - 1]
    elif classe == "Artificier":
        row = FULL_CASTER_SLOTS[(level + 1) // 2 - 1]
    elif classe in HALF_CASTERS and level >= 2:
        row = FULL_CASTER_SLOTS[(level + 1) // 2 - 1]
    elif classe == "Occultiste":
        count = 4 if level >= 17 else 3 if level >= 11 else 2 if level >= 2 else 1
        return {str(min(5, (level + 1) // 2)): count}
    return {str(i + 1): n for i, n in enumerate(row or [])}


def attacks_per_action(classe, level):
    if classe == "Guerrier":
        return 4 if level >= 20 else 3 if level >= 11 else 2 if level >= 5 else 1
    return 2 if classe in EXTRA_ATTACK and level >= 5 else 1


def fighter_from_character(c):
    """Fige les chiffres de la fiche (mêmes calculs que la feuille du site, objets équipés compris)."""
    sheet = c.get("sheet") or {}
    level = sheet.get("niveau") or 0
    scores = sheet.get("scores") or {}
    mods = {a: ability_mod(scores.get(a)) for a in ABILITIES}
    pb = 2 + (level - 1) // 4 if level else 2
    bonus = {"ca": 0, "saves": 0, "skills": 0, "initiative": 0, "spell": 0}
    for item in c.get("equipment") or []:
        if item.get("equipped"):
            for k in bonus:
                bonus[k] += _int(item.get(k))
    save_prof = sheet.get("saves") or {}
    saves = {a: mods[a] + (pb if save_prof.get(a) else 0) + bonus["saves"] for a in ABILITIES}
    cast = sheet.get("incantation") or ""
    cast_mod = mods.get(cast, 0) if cast else 0
    slots = auto_slots(c.get("classe"), level)
    for lvl, item in ((c.get("resources") or {}).get("slots") or {}).items():
        if isinstance(item, dict) and isinstance(item.get("max"), int):
            slots[str(lvl)] = item["max"]
    spells = [
        {k: sp.get(k) for k in (
            "id", "name", "level", "castingTime", "range", "attack", "saveAbility", "onSave", "dice",
            "damageType", "heal", "scaling", "scalingBy", "concentration", "srd", "prepared",
        )}
        for sp in (c.get("spells") or [])
        if sp.get("level", 0) == 0 or sp.get("prepared")
    ]
    return {
        "characterId": c["_id"],
        "name": c.get("name", ""),
        "avatar": c.get("avatar", ""),
        "classe": c.get("classe", ""),
        "level": level,
        "hpMax": sheet.get("pvMax") or 0,
        "hp": sheet.get("pvMax") or 0,
        "ca": (sheet.get("ca") or 10) + bonus["ca"],
        "init": mods["DEX"] + bonus["initiative"],
        "mods": mods,
        "pb": pb,
        "saves": saves,
        "castMod": cast_mod,
        "spellAttack": cast_mod + pb + bonus["spell"] if cast else None,
        "spellDC": 8 + cast_mod + pb + bonus["spell"] if cast else None,
        "weaponBonus": max(mods["FOR"], mods["DEX"]) + pb,
        "weaponMod": max(mods["FOR"], mods["DEX"]),
        "attacksPerAction": attacks_per_action(c.get("classe"), level),
        "slots": {lvl: {"max": n, "used": 0} for lvl, n in slots.items() if n > 0},
        "spells": spells,
        "potions": POTIONS,
        # état du tour
        "actionUsed": False,
        "bonusUsed": False,
        "reactionUsed": False,
        "attacksLeft": 0,
        "dodging": False,
        "shield": False,
        "concentration": None,
        "initRoll": None,
    }


# ---------------------------------------------------------------- dés

def roll_expr(expr, mod_value, crit=False):
    """« 2d8 + mod », « 1d10+3 »… → (total, détail). Un critique double le nombre de dés."""
    expr = (expr or "").strip()
    if not expr:
        return 0, "0"
    pos, total, parts = 0, 0, []
    while pos < len(expr):
        m = DICE_TERM_RE.match(expr, pos)
        if not m or m.end() == pos:
            raise ValueError(f"Dés illisibles : « {expr} » (exemple : 2d6 + 3).")
        pos = m.end()
        sign = -1 if m.group(1) == "-" else 1
        if m.group(3):
            n = int(m.group(2) or 1) * (2 if crit else 1)
            sides = int(m.group(3))
            if n > 60 or sides > 100 or sides < 2:
                raise ValueError("Trop de dés.")
            rolls = [d(sides) for _ in range(n)]
            total += sign * sum(rolls)
            parts.append(f"{'-' if sign < 0 else ''}{n}d{sides}[{', '.join(map(str, rolls))}]")
        else:
            v = mod_value if m.group(5) else int(m.group(4))
            total += sign * v
            parts.append(f"{'-' if sign < 0 else '+'}{v}")
    detail = " ".join(parts).lstrip("+")
    return max(0, total), detail


def d20(mode):
    """Normal, avantage (« adv ») ou désavantage (« dis ») → (dé gardé, texte)."""
    a = d(20)
    if mode not in ("adv", "dis"):
        return a, str(a)
    b = d(20)
    kept = max(a, b) if mode == "adv" else min(a, b)
    return kept, f"{a} / {b} {'avantage' if mode == 'adv' else 'désavantage'} → {kept}"


def combine_mode(*modes):
    adv = "adv" in modes
    dis = "dis" in modes
    if adv and not dis:
        return "adv"
    if dis and not adv:
        return "dis"
    return "normal"


# ---------------------------------------------------------------- droits et état

def current_user():
    return core.find_user(session.get("username", ""))


def linked_usernames(character_id):
    return {u["_id"] for u in db().users.find({"characterId": character_id}, {"_id": 1})}


def control_flags(duel, user):
    flags = []
    for f in duel["fighters"]:
        if not user:
            flags.append(False)
        elif user.get("mj"):
            flags.append(True)
        else:
            linked = linked_usernames(f["characterId"])
            flags.append(user["_id"] in linked or (not linked and duel.get("createdBy", "").lower() == user["_id"]))
    return flags


def public_duel(duel, user=None):
    doc = dict(duel)
    doc["id"] = doc.pop("_id")
    if user is not None:
        doc["canControl"] = control_flags(duel, user)
        doc["canDelete"] = bool(user.get("mj")) or duel.get("createdBy", "").lower() == user["_id"]
    return doc


def log(duel, text, kind="info"):
    duel["log"].append({"at": now_ms(), "kind": kind, "text": text})
    duel["log"] = duel["log"][-MAX_LOG:]


def start_turn(duel, idx):
    f = duel["fighters"][idx]
    f.update({"actionUsed": False, "bonusUsed": False, "reactionUsed": False, "attacksLeft": 0, "dodging": False, "shield": False})
    duel["turn"] = idx
    log(duel, f"Tour de {f['name']} (round {duel['round']}).", "turn")


def effective_ca(f):
    return f["ca"] + (5 if f.get("shield") else 0)


def apply_damage(duel, target, amount, label=""):
    """Retire des PV, teste la concentration, termine le duel si la cible tombe."""
    if amount <= 0:
        return
    before = target["hp"]
    target["hp"] = max(0, target["hp"] - amount)
    log(duel, f"{target['name']} perd {amount} PV{label} ({before} → {target['hp']}).", "damage")
    if target["hp"] <= 0:
        target["concentration"] = None
        winner = next(f for f in duel["fighters"] if f is not target)
        duel["status"] = "finished"
        duel["winner"] = winner["characterId"]
        log(duel, f"{target['name']} tombe à 0 PV. {winner['name']} remporte le duel !", "end")
        return
    if target.get("concentration"):
        dc = max(10, amount // 2)
        roll, txt = d20("normal")
        total = roll + target["saves"]["CON"]
        ok = total >= dc
        log(duel, f"Concentration de {target['name']} : JS CON {total} ({txt} {target['saves']['CON']:+d}) contre DD {dc} → "
                  f"{'tenue' if ok else 'perdue, ' + target['concentration'] + ' prend fin'}.", "info")
        if not ok:
            target["concentration"] = None


def heal(duel, f, amount, label):
    before = f["hp"]
    f["hp"] = min(f["hpMax"], f["hp"] + amount)
    log(duel, f"{f['name']} récupère {f['hp'] - before} PV{label} ({before} → {f['hp']}).", "heal")


def spend(f, slot_kind):
    """Dépense l'action, l'action bonus ou la réaction ; renvoie un message d'erreur sinon."""
    key = {"action": "actionUsed", "bonus": "bonusUsed", "reaction": "reactionUsed"}[slot_kind]
    if f[key]:
        return {"action": "Action déjà utilisée ce tour.", "bonus": "Action bonus déjà utilisée ce tour.",
                "reaction": "Réaction déjà utilisée ce round."}[slot_kind]
    f[key] = True
    return None


def casting_kind(spell):
    ct = (spell.get("castingTime") or "").lower()
    if "réaction" in ct or "reaction" in ct:
        return "reaction"
    if "bonus" in ct:
        return "bonus"
    return "action"


def spell_dice(spell, slot_level, char_level):
    scaling = spell.get("scaling") or {}
    if spell.get("scalingBy") == "slot" and str(slot_level) in scaling:
        return scaling[str(slot_level)]
    if spell.get("scalingBy") == "character" and scaling:
        keys = sorted(int(k) for k in scaling if int(k) <= max(1, char_level))
        if keys:
            return scaling[str(keys[-1])]
    return spell.get("dice") or ""


# ---------------------------------------------------------------- actions

def do_attack(duel, me, foe, body):
    as_bonus = bool(body.get("asBonus"))
    if as_bonus:
        err = spend(me, "bonus")
        if err:
            return err
    elif me["attacksLeft"] > 0:
        me["attacksLeft"] -= 1
    else:
        err = spend(me, "action")
        if err:
            return err
        me["attacksLeft"] = me["attacksPerAction"] - 1
    name = str(body.get("name") or "Attaque").strip()[:60] or "Attaque"
    bonus = _int(body.get("bonus"), me["weaponBonus"])
    bonus = max(-5, min(20, bonus))
    dice = str(body.get("dice") or "1d8 + mod").strip()[:40]
    dtype = str(body.get("damageType") or "").strip()[:30]
    roll_expr(dice, me["weaponMod"])  # valide l'expression avant de lancer quoi que ce soit
    mode = combine_mode(body.get("mode"), "dis" if foe["dodging"] else "normal")
    roll, txt = d20(mode)
    total = roll + bonus
    ca = effective_ca(foe)
    crit = roll == 20
    hit = crit or (roll != 1 and total >= ca)
    verdict = "coup critique !" if crit else "échec critique." if roll == 1 else "touché." if hit else "raté."
    log(duel, f"{me['name']} · {name} : {total} ({txt} {bonus:+d}) contre CA {ca} → {verdict}", "attack")
    if hit:
        dmg, detail = roll_expr(dice, me["weaponMod"], crit)
        log(duel, f"Dégâts : {dmg}{' ' + dtype if dtype else ''} ({detail}).", "roll")
        apply_damage(duel, foe, dmg)
    return None


def do_spell(duel, me, foe, body, my_turn):
    spell = next((s for s in me["spells"] if s.get("id") == body.get("spellId")), None)
    if not spell:
        return "Sort introuvable (seuls les tours de magie et les sorts préparés sont disponibles)."
    kind = casting_kind(spell)
    if not my_turn and kind != "reaction":
        return "Hors de ton tour, seuls les sorts lancés en réaction sont possibles."
    level = _int(spell.get("level"))
    slot_level = level
    if level > 0:
        slot_level = _int(body.get("slotLevel"), level)
        slot = me["slots"].get(str(slot_level))
        if slot_level < level or not slot or slot["used"] >= slot["max"]:
            return f"Pas d'emplacement de niveau {slot_level} disponible."
    attack = spell.get("attack") or "none"
    if attack == "attack" and me["spellAttack"] is None or attack == "save" and me["spellDC"] is None:
        return f"{me['name']} n'a pas de caractéristique d'incantation : choisis-la dans sa feuille avant le duel."
    err = spend(me, kind)
    if err:
        return err
    if level > 0:
        me["slots"][str(slot_level)]["used"] += 1
    where = f" (emplacement niv. {slot_level})" if level > 0 else ""
    log(duel, f"{me['name']} lance {spell['name']}{where}.", "spell")
    if spell.get("concentration"):
        if me.get("concentration"):
            log(duel, f"{me['name']} abandonne sa concentration sur {me['concentration']}.", "info")
        me["concentration"] = spell["name"]
    if spell.get("srd") == "shield":
        me["shield"] = True
        log(duel, f"Bouclier : +5 à la CA de {me['name']} jusqu'au début de son prochain tour (CA {effective_ca(me)}).", "info")

    dice = spell_dice(spell, slot_level, me["level"])
    dtype = spell.get("damageType") or ""
    if spell.get("heal"):
        if dice:
            amount, detail = roll_expr(dice, me["castMod"])
            log(duel, f"Soins : {amount} ({detail}).", "roll")
            heal(duel, me, amount, "")
        return None
    if attack == "attack":
        mode = combine_mode(body.get("mode"), "dis" if foe["dodging"] else "normal")
        roll, txt = d20(mode)
        total = roll + me["spellAttack"]
        ca = effective_ca(foe)
        crit = roll == 20
        hit = crit or (roll != 1 and total >= ca)
        verdict = "coup critique !" if crit else "échec critique." if roll == 1 else "touché." if hit else "raté."
        log(duel, f"Attaque de sort : {total} ({txt} {me['spellAttack']:+d}) contre CA {ca} → {verdict}", "attack")
        if hit and dice:
            dmg, detail = roll_expr(dice, me["castMod"], crit)
            log(duel, f"Dégâts : {dmg}{' ' + dtype if dtype else ''} ({detail}).", "roll")
            apply_damage(duel, foe, dmg)
    elif attack == "save":
        ability = spell.get("saveAbility") or "DEX"
        dc = me["spellDC"]
        roll, txt = d20("normal")
        total = roll + foe["saves"].get(ability, 0)
        success = total >= dc
        log(duel, f"{foe['name']} : JS {ability} {total} ({txt} {foe['saves'].get(ability, 0):+d}) contre DD {dc} → "
                  f"{'réussi' if success else 'raté'}.", "attack")
        if dice:
            dmg, detail = roll_expr(dice, me["castMod"])
            if success:
                dmg = dmg // 2 if spell.get("onSave") == "half" else 0
            log(duel, f"Dégâts : {dmg}{' ' + dtype if dtype else ''} ({detail}{', moitié' if success and dmg else ''}).", "roll")
            apply_damage(duel, foe, dmg)
    elif dice:
        dmg, detail = roll_expr(dice, me["castMod"])
        log(duel, f"Dégâts : {dmg}{' ' + dtype if dtype else ''} ({detail}).", "roll")
        apply_damage(duel, foe, dmg)
    return None


def do_action(duel, idx, body):
    me = duel["fighters"][idx]
    foe = duel["fighters"][1 - idx]
    my_turn = duel["turn"] == idx
    kind = body.get("type")
    if kind == "surrender":
        duel["status"] = "finished"
        duel["winner"] = foe["characterId"]
        log(duel, f"{me['name']} abandonne. {foe['name']} remporte le duel !", "end")
        return None
    if kind == "adjust":
        # Correction à la main (effet que le duel ne gère pas) : + soigne, − blesse.
        target = duel["fighters"][_int(body.get("target"), idx) % 2]
        amount = max(-999, min(999, _int(body.get("amount"))))
        reason = str(body.get("reason") or "").strip()[:80]
        label = f" ({reason})" if reason else " (ajustement)"
        if amount < 0:
            apply_damage(duel, target, -amount, label)
        elif amount > 0:
            heal(duel, target, amount, label)
        return None
    if kind == "spell":
        return do_spell(duel, me, foe, body, my_turn)
    if not my_turn:
        return "Ce n'est pas ton tour."
    if kind == "attack":
        return do_attack(duel, me, foe, body)
    if kind == "dodge":
        err = spend(me, "action")
        if err:
            return err
        me["dodging"] = True
        log(duel, f"{me['name']} esquive : les attaques contre {me['name']} ont un désavantage jusqu'à son prochain tour.", "info")
        return None
    if kind == "potion":
        if me["potions"] <= 0:
            return "Plus de potion."
        err = spend(me, "action")
        if err:
            return err
        me["potions"] -= 1
        amount, detail = roll_expr("2d4 + 2", 0)
        log(duel, f"{me['name']} boit une potion de soins ({detail}).", "info")
        heal(duel, me, amount, "")
        return None
    if kind == "endTurn":
        nxt = 1 - idx
        if nxt == duel["first"]:
            duel["round"] += 1
        start_turn(duel, nxt)
        return None
    return "Action inconnue."


# ---------------------------------------------------------------- routes

@bp.get("")
@core.login_required
def list_duels():
    user = current_user()
    items = db().duels.find({}, {"log": 0}).sort("updatedAt", -1).limit(30)
    out = []
    for duel in items:
        out.append({
            "id": duel["_id"],
            "status": duel["status"],
            "round": duel.get("round"),
            "winner": duel.get("winner"),
            "createdBy": duel.get("createdBy"),
            "updatedAt": duel.get("updatedAt"),
            "fighters": [{"characterId": f["characterId"], "name": f["name"], "avatar": f["avatar"], "hp": f["hp"], "hpMax": f["hpMax"]}
                         for f in duel["fighters"]],
            "canDelete": bool(user and (user.get("mj") or duel.get("createdBy", "").lower() == user["_id"])),
        })
    return jsonify(out)


@bp.post("")
@core.login_required
@core.write_access_required
def create_duel():
    body = request.get_json(force=True, silent=True) or {}
    ids = [body.get("a"), body.get("b")]
    if not all(ids) or ids[0] == ids[1]:
        return jsonify({"error": "Choisis deux personnages différents."}), 400
    username = session["username"]
    fighters = []
    for cid in ids:
        c = core.find_character(cid)
        if not c or not core.can_view_character(c, username):
            return jsonify({"error": "Personnage introuvable."}), 404
        f = fighter_from_character(c)
        if not f["hpMax"]:
            return jsonify({"error": f"{f['name']} n'a pas de PV max : remplis sa feuille de caractéristiques d'abord."}), 400
        fighters.append(f)
    duel = {
        "_id": uuid.uuid4().hex[:12],
        "status": "active",
        "fighters": fighters,
        "round": 1,
        "turn": 0,
        "first": 0,
        "winner": None,
        "log": [],
        "createdBy": username,
        "createdAt": now_ms(),
        "updatedAt": now_ms(),
    }
    log(duel, f"Duel : {fighters[0]['name']} contre {fighters[1]['name']}.", "turn")
    # Initiative : d20 + DEX (objets compris) ; égalité → on relance.
    while True:
        for f in fighters:
            roll, _ = d20("normal")
            f["initRoll"] = roll + f["init"]
            f["initDie"] = roll
        if fighters[0]["initRoll"] != fighters[1]["initRoll"]:
            break
    for f in fighters:
        log(duel, f"Initiative de {f['name']} : {f['initRoll']} ({f['initDie']} {f['init']:+d}).", "info")
    first = 0 if fighters[0]["initRoll"] > fighters[1]["initRoll"] else 1
    duel["first"] = first
    start_turn(duel, first)
    db().duels.insert_one(duel)
    return jsonify(public_duel(duel, current_user())), 201


@bp.get("/<duel_id>")
@core.login_required
def get_duel(duel_id):
    duel = db().duels.find_one({"_id": duel_id})
    if not duel:
        return jsonify({"error": "Duel introuvable."}), 404
    version = str(duel.get("updatedAt"))
    if request.args.get("v") == version:
        return jsonify({"unchanged": True, "version": version})
    doc = public_duel(duel, current_user())
    doc["version"] = version
    return jsonify(doc)


@bp.post("/<duel_id>/action")
@core.login_required
@core.write_access_required
def duel_action(duel_id):
    duel = db().duels.find_one({"_id": duel_id})
    if not duel:
        return jsonify({"error": "Duel introuvable."}), 404
    if duel["status"] != "active":
        return jsonify({"error": "Ce duel est terminé."}), 409
    body = request.get_json(force=True, silent=True) or {}
    idx = _int(body.get("fighter"), -1)
    if idx not in (0, 1):
        return jsonify({"error": "Combattant inconnu."}), 400
    if not control_flags(duel, current_user())[idx]:
        return jsonify({"error": "Tu ne contrôles pas ce combattant."}), 403
    previous = duel["updatedAt"]
    try:
        error = do_action(duel, idx, body)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    if error:
        return jsonify({"error": error}), 400
    duel["updatedAt"] = max(now_ms(), previous + 1)
    # Deux clics simultanés : le second voit que le duel a changé et doit réessayer.
    result = db().duels.replace_one({"_id": duel_id, "updatedAt": previous}, duel)
    if not result.modified_count:
        return jsonify({"error": "Le duel vient de changer : réessaie."}), 409
    doc = public_duel(duel, current_user())
    doc["version"] = str(duel["updatedAt"])
    return jsonify(doc)


@bp.delete("/<duel_id>")
@core.login_required
@core.write_access_required
def delete_duel(duel_id):
    duel = db().duels.find_one({"_id": duel_id}, {"createdBy": 1})
    if not duel:
        return jsonify({"error": "Duel introuvable."}), 404
    user = current_user()
    if not (user.get("mj") or duel.get("createdBy", "").lower() == user["_id"]):
        return jsonify({"error": "Seul le créateur du duel ou le Maître MJ peut le supprimer."}), 403
    db().duels.delete_one({"_id": duel_id})
    return "", 204
