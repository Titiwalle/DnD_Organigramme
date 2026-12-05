// Règles D&D 5e utilisées par la feuille de personnage (mêmes calculs que Feuille_DnD_Groupe.xlsx).

export const ABILITIES = [
  { key: 'FOR', label: 'Force' },
  { key: 'DEX', label: 'Dextérité' },
  { key: 'CON', label: 'Constitution' },
  { key: 'INT', label: 'Intelligence' },
  { key: 'SAG', label: 'Sagesse' },
  { key: 'CHA', label: 'Charisme' }
];

export const SKILLS = [
  { key: 'athletisme', label: 'Athlétisme', ability: 'FOR' },
  { key: 'acrobaties', label: 'Acrobaties', ability: 'DEX' },
  { key: 'discretion', label: 'Discrétion', ability: 'DEX' },
  { key: 'escamotage', label: 'Escamotage', ability: 'DEX' },
  { key: 'arcanes', label: 'Arcanes', ability: 'INT' },
  { key: 'histoire', label: 'Histoire', ability: 'INT' },
  { key: 'investigation', label: 'Investigation', ability: 'INT' },
  { key: 'nature', label: 'Nature', ability: 'INT' },
  { key: 'religion', label: 'Religion', ability: 'INT' },
  { key: 'dressage', label: 'Dressage', ability: 'SAG' },
  { key: 'medecine', label: 'Médecine', ability: 'SAG' },
  { key: 'perception', label: 'Perception', ability: 'SAG' },
  { key: 'perspicacite', label: 'Perspicacité', ability: 'SAG' },
  { key: 'survie', label: 'Survie', ability: 'SAG' },
  { key: 'intimidation', label: 'Intimidation', ability: 'CHA' },
  { key: 'persuasion', label: 'Persuasion', ability: 'CHA' },
  { key: 'representation', label: 'Représentation', ability: 'CHA' },
  { key: 'tromperie', label: 'Tromperie', ability: 'CHA' }
];

export const CASTING_ABILITIES = ['INT', 'SAG', 'CHA'];

export function emptySheet() {
  return {
    sousClasse: '',
    espece: '',
    niveau: null,
    scores: Object.fromEntries(ABILITIES.map((a) => [a.key, null])),
    saves: Object.fromEntries(ABILITIES.map((a) => [a.key, 0])),
    skills: Object.fromEntries(SKILLS.map((s) => [s.key, 0])),
    ca: null,
    pvMax: null,
    incantation: ''
  };
}

/** Complète une feuille partielle (anciennes fiches, champs manquants). */
export function normalizeSheet(sheet) {
  const base = emptySheet();
  if (!sheet) return base;
  return {
    ...base,
    ...sheet,
    scores: { ...base.scores, ...(sheet.scores || {}) },
    saves: { ...base.saves, ...(sheet.saves || {}) },
    skills: { ...base.skills, ...(sheet.skills || {}) }
  };
}

export function hasSheet(sheet) {
  if (!sheet) return false;
  return (
    sheet.niveau != null ||
    sheet.ca != null ||
    sheet.pvMax != null ||
    Object.values(sheet.scores || {}).some((v) => v != null)
  );
}

const isNum = (v) => typeof v === 'number' && !Number.isNaN(v);

/** Modificateur d'une valeur de caractéristique : (valeur − 10) / 2 arrondi vers le bas. */
export function modifier(score) {
  return isNum(score) ? Math.floor((score - 10) / 2) : null;
}

/** Bonus de maîtrise selon le niveau : +2 (1–4), +3 (5–8), +4 (9–12), +5 (13–16), +6 (17–20). */
export function proficiencyBonus(level) {
  return isNum(level) ? 2 + Math.floor((level - 1) / 4) : null;
}

export function signed(n) {
  if (!isNum(n)) return '—';
  return n >= 0 ? `+${n}` : `${n}`;
}

/** Tous les chiffres dérivés de la feuille (les « cases beiges » de l'Excel). */
/** Somme des bonus des objets équipés (CA, jets de sauvegarde, compétences, initiative, sorts). */
export function equipmentBonus(equipment) {
  const bonus = { ca: 0, saves: 0, skills: 0, initiative: 0, spell: 0 };
  for (const item of equipment || []) {
    if (!item.equipped) continue;
    for (const key of Object.keys(bonus)) bonus[key] += Number(item[key]) || 0;
  }
  return bonus;
}

export function computeSheet(rawSheet, equipment) {
  const sheet = normalizeSheet(rawSheet);
  const bonus = equipmentBonus(equipment);
  const pb = proficiencyBonus(sheet.niveau);
  const pbVal = pb ?? 0;
  const mods = Object.fromEntries(ABILITIES.map((a) => [a.key, modifier(sheet.scores[a.key])]));

  const saves = Object.fromEntries(
    ABILITIES.map((a) => {
      const m = mods[a.key];
      return [a.key, m == null ? null : m + (sheet.saves[a.key] ? pbVal : 0) + bonus.saves];
    })
  );

  const skills = Object.fromEntries(
    SKILLS.map((s) => {
      const m = mods[s.ability];
      return [s.key, m == null ? null : m + (sheet.skills[s.key] || 0) * pbVal + bonus.skills];
    })
  );

  const castMod = sheet.incantation ? mods[sheet.incantation] : null;
  return {
    sheet,
    pb,
    mods,
    saves,
    skills,
    bonus,
    ca: sheet.ca == null ? null : sheet.ca + bonus.ca,
    initiative: mods.DEX == null ? null : mods.DEX + bonus.initiative,
    passivePerception: mods.SAG == null ? null : 10 + skills.perception,
    spellAttack: castMod == null ? null : castMod + pbVal + bonus.spell,
    spellDC: castMod == null ? null : 8 + castMod + pbVal + bonus.spell
  };
}

export function rollD20() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] % 20) + 1;
}

// ------------------------------------------------------------------ Ressources

/** Emplacements de sorts d'un lanceur complet, par niveau de personnage (index 0 = niveau 1). */
const FULL_CASTER_SLOTS = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1]
];
const FULL_CASTERS = ['Barde', 'Clerc', 'Druide', 'Ensorceleur', 'Magicien'];
const HALF_CASTERS = ['Paladin', 'Ranger'];

/** Emplacements calculés d'après la classe et le niveau : { 1: 4, 2: 3, … } (vide si la classe ne lance pas de sorts). */
export function autoSpellSlots(classe, level) {
  const out = {};
  if (!isNum(level) || level < 1) return out;
  let row = null;
  if (FULL_CASTERS.includes(classe)) row = FULL_CASTER_SLOTS[level - 1];
  else if (classe === 'Artificier') row = FULL_CASTER_SLOTS[Math.ceil(level / 2) - 1];
  else if (HALF_CASTERS.includes(classe) && level >= 2) row = FULL_CASTER_SLOTS[Math.ceil(level / 2) - 1];
  else if (classe === 'Occultiste') {
    // Magie de pacte : peu d'emplacements, tous du même niveau, rechargés au repos court.
    const count = level >= 17 ? 4 : level >= 11 ? 3 : level >= 2 ? 2 : 1;
    const slotLevel = Math.min(5, Math.ceil(level / 2));
    out[slotLevel] = count;
    return out;
  }
  (row || []).forEach((n, i) => {
    out[i + 1] = n;
  });
  return out;
}

/** Compteurs propres à la classe : Forme sauvage (druide), Objets infusés (artificier). */
export const BUILTIN_COUNTERS = {
  wildshape: { name: 'Forme sauvage', reset: 'short', classe: 'Druide', max: (lvl) => (lvl >= 2 ? 2 : 0) },
  infusions: {
    name: 'Objets infusés',
    reset: 'long',
    classe: 'Artificier',
    max: (lvl) => (lvl >= 18 ? 6 : lvl >= 14 ? 5 : lvl >= 10 ? 4 : lvl >= 6 ? 3 : lvl >= 2 ? 2 : 0)
  }
};

/** Ressources prêtes à afficher : emplacements 1-9 (max auto ou forcé) et compteurs (ceux de la classe d'abord). */
export function resolveResources(character) {
  const res = character.resources || {};
  const level = normalizeSheet(character.sheet).niveau;
  const auto = autoSpellSlots(character.classe, level);
  const slots = [];
  for (let l = 1; l <= 9; l++) {
    const saved = (res.slots || {})[l] || {};
    const autoMax = auto[l] || 0;
    const max = isNum(saved.max) ? saved.max : autoMax;
    slots.push({ level: l, max, autoMax, forced: isNum(saved.max), used: Math.min(saved.used || 0, max) });
  }
  const counters = [];
  for (const [key, def] of Object.entries(BUILTIN_COUNTERS)) {
    const saved = (res.counters || []).find((c) => c.builtin === key);
    const autoMax = isNum(level) ? def.max(level) : 0;
    if (character.classe !== def.classe && !saved) continue;
    const max = saved && isNum(saved.max) ? saved.max : autoMax;
    counters.push({
      id: saved ? saved.id : key,
      builtin: key,
      name: def.name,
      max,
      autoMax,
      forced: !!(saved && isNum(saved.max)),
      used: Math.min(saved ? saved.used : 0, max),
      reset: def.reset
    });
  }
  for (const c of res.counters || []) {
    if (c.builtin) continue;
    counters.push({ ...c, max: c.max || 0, used: Math.min(c.used || 0, c.max || 0) });
  }
  return { slots, counters, pactMagic: character.classe === 'Occultiste' };
}

/** Repassage au format enregistré (seules les valeurs utiles sont gardées). */
export function serializeResources(resolved) {
  const slots = {};
  for (const s of resolved.slots) {
    if (s.forced || s.used) slots[s.level] = { max: s.forced ? s.max : null, used: s.used };
  }
  const counters = resolved.counters.map((c) => ({
    id: c.id,
    name: c.builtin ? '' : c.name,
    builtin: c.builtin || null,
    max: c.builtin ? (c.forced ? c.max : null) : c.max,
    used: c.used,
    reset: c.reset
  }));
  return { slots, counters };
}

// ------------------------------------------------------------------ Sorts

export const SPELL_SCHOOLS = ['Abjuration', 'Divination', 'Enchantement', 'Évocation', 'Illusion', 'Invocation', 'Nécromancie', 'Transmutation', 'Conjuration'];

export function spellLevelLabel(level) {
  return level === 0 ? 'Tour de magie' : `Niveau ${level}`;
}

export function spellComponents(sp) {
  return [sp.v && 'V', sp.s && 'S', sp.m && 'M'].filter(Boolean).join(', ');
}

/** Dés du sort pour ce personnage : les tours de magie grandissent avec le niveau du personnage. */
export function spellDice(sp, characterLevel) {
  if (sp.scalingBy === 'character' && sp.scaling && isNum(characterLevel)) {
    const keys = Object.keys(sp.scaling).map(Number).filter((k) => k <= characterLevel).sort((a, b) => a - b);
    if (keys.length) return sp.scaling[keys[keys.length - 1]];
  }
  return sp.dice || '';
}
