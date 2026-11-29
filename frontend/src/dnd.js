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
