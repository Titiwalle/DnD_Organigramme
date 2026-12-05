import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import {
  ABILITIES,
  computeSheet,
  normalizeSheet,
  resolveResources,
  serializeResources,
  signed,
  spellComponents,
  spellDice,
  spellLevelLabel
} from '../dnd.js';
import ConfirmModal from './ConfirmModal.jsx';

const RESET_LABELS = { short: 'Repos court', long: 'Repos long', none: 'Pas de recharge' };

function newId() {
  return Math.random().toString(36).slice(2, 12);
}

/** Pastilles cliquables : pleines = disponibles, vides = dépensées. */
function Pips({ max, used, disabled, onChange, tone }) {
  const available = max - used;
  return (
    <span className={`pips ${tone || ''}`}>
      {Array.from({ length: max }, (_, i) => {
        const isAvailable = i < available;
        return (
          <button
            key={i}
            type="button"
            className={`pip ${isAvailable ? 'on' : ''}`}
            disabled={disabled}
            title={isAvailable ? 'Disponible : clique pour le dépenser' : 'Dépensé : clique pour le récupérer'}
            onClick={() => onChange(isAvailable ? max - i : max - i - 1)}
          />
        );
      })}
    </span>
  );
}

// ------------------------------------------------------------------ Ressources

export function CharacterResources({ character, readOnly, onChange, showToast }) {
  const [editing, setEditing] = useState(false);
  const resolved = resolveResources(character);
  const shownSlots = resolved.slots.filter((s) => s.max > 0);

  async function save(next) {
    const resources = serializeResources(next);
    const before = character;
    onChange({ ...character, resources });
    try {
      onChange(await api.updateResources(character.id, resources));
    } catch (e) {
      onChange(before);
      showToast(e.message);
    }
  }

  function setSlot(level, changes) {
    save({ ...resolved, slots: resolved.slots.map((s) => (s.level === level ? { ...s, ...changes } : s)) });
  }

  function setCounter(id, changes) {
    save({ ...resolved, counters: resolved.counters.map((c) => (c.id === id ? { ...c, ...changes } : c)) });
  }

  function rest(kind) {
    save({
      ...resolved,
      slots: resolved.slots.map((s) => (kind === 'long' || resolved.pactMagic ? { ...s, used: 0 } : s)),
      counters: resolved.counters.map((c) => (kind === 'long' ? (c.reset === 'none' ? c : { ...c, used: 0 }) : c.reset === 'short' ? { ...c, used: 0 } : c))
    });
    showToast(kind === 'long' ? 'Repos long : tout est récupéré.' : 'Repos court : ressources de repos court récupérées.');
  }

  function parseMax(value) {
    if (value === '') return null;
    const n = parseInt(value, 10);
    return Number.isNaN(n) ? null : Math.max(0, Math.min(20, n));
  }

  const empty = !shownSlots.length && !resolved.counters.length;

  return (
    <section className="resources">
      <div className="resources-head">
        <h4>Ressources</h4>
        <span className="spacer" />
        {!readOnly && !empty && !editing && (
          <>
            <button type="button" className="btn btn-sm" onClick={() => rest('short')} title="Récupère les ressources de repos court">
              ☕ Repos court
            </button>
            <button type="button" className="btn btn-sm" onClick={() => rest('long')} title="Récupère tout">
              🌙 Repos long
            </button>
          </>
        )}
        {!readOnly && (
          <button type="button" className={`btn btn-sm ${editing ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setEditing((v) => !v)}>
            {editing ? 'Terminé' : '⚙ Modifier'}
          </button>
        )}
      </div>

      {empty && !editing && (
        <p className="game-empty">
          Aucune ressource : {character.name} ne lance pas de sorts d'après sa classe et son niveau.
          {!readOnly && ' « Modifier » permet d’ajouter des emplacements ou des compteurs (Rage, Ki…).'}
        </p>
      )}

      {editing ? (
        <div className="resources-edit">
          <div className="info-label">Emplacements de sorts (vide = calcul automatique d'après la classe et le niveau)</div>
          <div className="slot-edit-grid">
            {resolved.slots.map((s) => (
              <label key={s.level} className="slot-edit">
                <span>Niv. {s.level}</span>
                <input
                  type="number"
                  min="0"
                  max="20"
                  placeholder={String(s.autoMax)}
                  value={s.forced ? s.max : ''}
                  onChange={(e) => {
                    const max = parseMax(e.target.value);
                    setSlot(s.level, { max: max ?? s.autoMax, forced: max != null, used: Math.min(s.used, max ?? s.autoMax) });
                  }}
                />
              </label>
            ))}
          </div>
          <div className="info-label" style={{ marginTop: 14 }}>
            Compteurs
          </div>
          {resolved.counters.map((c) => (
            <div key={c.id} className="counter-edit">
              {c.builtin ? (
                <span className="counter-edit-name">{c.name}</span>
              ) : (
                <input type="text" value={c.name} maxLength={60} onChange={(e) => setCounter(c.id, { name: e.target.value })} aria-label="Nom du compteur" />
              )}
              <label>
                Max
                <input
                  type="number"
                  min="0"
                  max="99"
                  placeholder={c.builtin ? String(c.autoMax) : ''}
                  value={c.builtin ? (c.forced ? c.max : '') : c.max}
                  onChange={(e) => {
                    const v = e.target.value === '' ? null : Math.max(0, Math.min(99, parseInt(e.target.value, 10) || 0));
                    if (c.builtin) setCounter(c.id, { max: v ?? c.autoMax, forced: v != null });
                    else setCounter(c.id, { max: v ?? 0 });
                  }}
                />
              </label>
              {!c.builtin && (
                <select value={c.reset} onChange={(e) => setCounter(c.id, { reset: e.target.value })} aria-label="Recharge">
                  {Object.entries(RESET_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
              {c.builtin ? (
                <span className="counter-reset">{RESET_LABELS[c.reset]}</span>
              ) : (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => save({ ...resolved, counters: resolved.counters.filter((x) => x.id !== c.id) })}>
                  ✕
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => save({ ...resolved, counters: [...resolved.counters, { id: newId(), name: 'Nouveau compteur', max: 1, used: 0, reset: 'long' }] })}
          >
            + Ajouter un compteur
          </button>
        </div>
      ) : (
        <div className="resources-view">
          {shownSlots.length > 0 && (
            <div className="slots">
              <div className="info-label">
                Emplacements de sorts{resolved.pactMagic && <span className="pact-note"> · magie de pacte, rechargés au repos court</span>}
              </div>
              {shownSlots.map((s) => (
                <div key={s.level} className="slot-row">
                  <span className="slot-level">Niv. {s.level}</span>
                  <Pips max={s.max} used={s.used} disabled={readOnly} onChange={(used) => setSlot(s.level, { used })} />
                  <span className="slot-count">
                    {s.max - s.used}/{s.max}
                  </span>
                </div>
              ))}
            </div>
          )}
          {resolved.counters.map((c) => (
            <div key={c.id} className="slot-row counter-row">
              <span className="slot-level counter-name">{c.name}</span>
              {c.max <= 12 ? (
                <Pips max={c.max} used={c.used} disabled={readOnly} tone="teal" onChange={(used) => setCounter(c.id, { used })} />
              ) : (
                <span className="counter-steps">
                  <button type="button" className="btn btn-sm" disabled={readOnly || c.used >= c.max} onClick={() => setCounter(c.id, { used: c.used + 1 })}>
                    −
                  </button>
                  <button type="button" className="btn btn-sm" disabled={readOnly || c.used <= 0} onClick={() => setCounter(c.id, { used: c.used - 1 })}>
                    +
                  </button>
                </span>
              )}
              <span className="slot-count">
                {c.max - c.used}/{c.max}
              </span>
              <span className="counter-reset">{RESET_LABELS[c.reset]}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ Sorts

function emptySpell() {
  return {
    id: newId(),
    srd: null,
    name: '',
    nameEn: '',
    level: 0,
    school: '',
    castingTime: '1 action',
    range: '',
    v: false,
    s: false,
    m: false,
    material: '',
    duration: 'Instantanée',
    concentration: false,
    ritual: false,
    prepared: true,
    description: '',
    higherLevel: '',
    attack: 'none',
    saveAbility: '',
    onSave: 'none',
    dice: '',
    damageType: '',
    heal: false,
    scaling: {},
    scalingBy: null
  };
}

function effectParts(sp, calc, level) {
  const parts = [];
  if (sp.attack === 'attack') parts.push(`Attaque de sort ${calc.spellAttack != null ? signed(calc.spellAttack) : ''}`.trim());
  if (sp.attack === 'save') {
    parts.push(`JS ${sp.saveAbility || '?'}${calc.spellDC != null ? ` · DD ${calc.spellDC}` : ''}`);
  }
  const dice = spellDice(sp, level);
  if (dice) {
    const castMod = calc.sheet.incantation ? calc.mods[calc.sheet.incantation] : null;
    const shown = castMod != null ? dice.replace(/\bmod\b/i, String(castMod)).replace('+ -', '- ') : dice;
    parts.push(sp.heal ? `${shown} PV soignés` : `${shown}${sp.damageType ? ` ${sp.damageType}` : ''}`);
  }
  if (sp.attack === 'save' && dice && !sp.heal) parts.push(sp.onSave === 'half' ? 'moitié si réussi' : 'rien si réussi');
  return parts;
}

function SpellForm({ initial, onSubmit, onCancel }) {
  const [sp, setSp] = useState(initial);
  const set = (field, value) => setSp((x) => ({ ...x, [field]: value }));

  function submit(e) {
    e.preventDefault();
    if (!sp.name.trim()) return;
    // Dés retouchés à la main : la progression importée du SRD ne correspond plus.
    const keepScaling = sp.dice === initial.dice;
    onSubmit({ ...sp, name: sp.name.trim(), scaling: keepScaling ? sp.scaling : {}, scalingBy: keepScaling ? sp.scalingBy : null });
  }

  return (
    <form className="spell-form" onSubmit={submit}>
      <div className="field-row">
        <div className="field" style={{ flex: 2 }}>
          <label>Nom du sort</label>
          <input type="text" value={sp.name} maxLength={100} required autoFocus onChange={(e) => set('name', e.target.value)} />
        </div>
        <div className="field">
          <label>Niveau</label>
          <select value={sp.level} onChange={(e) => set('level', Number(e.target.value))}>
            {Array.from({ length: 10 }, (_, l) => (
              <option key={l} value={l}>
                {spellLevelLabel(l)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>École</label>
          <input type="text" list="spellSchools" value={sp.school} maxLength={40} onChange={(e) => set('school', e.target.value)} />
          <datalist id="spellSchools">
            {['Abjuration', 'Divination', 'Enchantement', 'Évocation', 'Illusion', 'Invocation', 'Nécromancie', 'Transmutation'].map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Temps d'incantation</label>
          <input type="text" value={sp.castingTime} maxLength={160} placeholder="1 action" onChange={(e) => set('castingTime', e.target.value)} />
        </div>
        <div className="field">
          <label>Portée</label>
          <input type="text" value={sp.range} maxLength={80} placeholder="ex. 18 mètres, Contact" onChange={(e) => set('range', e.target.value)} />
        </div>
        <div className="field">
          <label>Durée</label>
          <input type="text" value={sp.duration} maxLength={80} placeholder="ex. Instantanée, 1 minute" onChange={(e) => set('duration', e.target.value)} />
        </div>
      </div>
      <div className="spell-checks">
        <span className="info-label">Composantes</span>
        {[
          ['v', 'V (verbale)'],
          ['s', 'S (somatique)'],
          ['m', 'M (matérielle)']
        ].map(([k, label]) => (
          <label key={k} className="equip-check">
            <input type="checkbox" checked={sp[k]} onChange={(e) => set(k, e.target.checked)} />
            {label}
          </label>
        ))}
        <span className="spell-checks-sep" />
        <label className="equip-check">
          <input type="checkbox" checked={sp.concentration} onChange={(e) => set('concentration', e.target.checked)} />
          Concentration
        </label>
        <label className="equip-check">
          <input type="checkbox" checked={sp.ritual} onChange={(e) => set('ritual', e.target.checked)} />
          Rituel
        </label>
      </div>
      {sp.m && (
        <div className="field">
          <label>Composante matérielle</label>
          <input type="text" value={sp.material} maxLength={300} onChange={(e) => set('material', e.target.value)} />
        </div>
      )}
      <div className="field-row">
        <div className="field">
          <label>Résolution</label>
          <select value={sp.attack} onChange={(e) => set('attack', e.target.value)}>
            <option value="none">Aucun jet</option>
            <option value="attack">Jet d'attaque de sort</option>
            <option value="save">Jet de sauvegarde de la cible</option>
          </select>
        </div>
        {sp.attack === 'save' && (
          <>
            <div className="field">
              <label>Sauvegarde</label>
              <select value={sp.saveAbility} onChange={(e) => set('saveAbility', e.target.value)}>
                <option value="">—</option>
                {ABILITIES.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Si la cible réussit</label>
              <select value={sp.onSave} onChange={(e) => set('onSave', e.target.value)}>
                <option value="none">Aucun effet</option>
                <option value="half">Moitié des dégâts</option>
              </select>
            </div>
          </>
        )}
      </div>
      <div className="field-row">
        <div className="field">
          <label>Dés</label>
          <input type="text" value={sp.dice} maxLength={40} placeholder="ex. 8d6, 1d8 + mod" onChange={(e) => set('dice', e.target.value)} />
        </div>
        <div className="field">
          <label>Type de dégâts</label>
          <input type="text" value={sp.damageType} maxLength={30} placeholder="ex. feu, nécrotique" disabled={sp.heal} onChange={(e) => set('damageType', e.target.value)} />
        </div>
        <label className="equip-check" style={{ alignSelf: 'flex-end', marginBottom: 14 }}>
          <input type="checkbox" checked={sp.heal} onChange={(e) => set('heal', e.target.checked)} />
          Soins
        </label>
      </div>
      <div className="field">
        <label>Description</label>
        <textarea value={sp.description} maxLength={8000} onChange={(e) => set('description', e.target.value)} />
      </div>
      <div className="field">
        <label>Aux niveaux supérieurs</label>
        <textarea className="short" value={sp.higherLevel} maxLength={2000} onChange={(e) => set('higherLevel', e.target.value)} />
      </div>
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
        <button type="submit" className="btn btn-primary">
          Enregistrer le sort
        </button>
      </div>
    </form>
  );
}

const SRD_CLASSES = ['Barde', 'Clerc', 'Druide', 'Ensorceleur', 'Magicien', 'Occultiste', 'Paladin', 'Ranger'];

/** Choix d'un sort du SRD 5.1 (données chargées seulement quand on ouvre la fenêtre). */
function SrdPicker({ character, known, onPick, onManual, onCancel }) {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('all');
  const [cls, setCls] = useState(SRD_CLASSES.includes(character.classe) ? character.classe : 'all');

  useEffect(() => {
    import('../data/srd-spells.json').then((m) => setData(m.default));
  }, []);

  const { results, nameMatches } = useMemo(() => {
    if (!data) return { results: [], nameMatches: 0 };
    const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, ' ').toLowerCase();
    // Chaque mot cherché doit apparaître dans le nom français ou anglais (« stone magic » trouve « Magic Stone »).
    const words = norm(q.trim()).split(/\s+/).filter(Boolean);
    const byName = data.filter((sp) => {
      const hay = `${norm(sp.name)} ${norm(sp.nameEn)} ${norm(sp.srd.replace(/-/g, ' '))}`;
      return words.every((w) => hay.includes(w));
    });
    return {
      nameMatches: byName.length,
      results: byName.filter((sp) => (level === 'all' || sp.level === Number(level)) && (cls === 'all' || sp.classes.includes(cls)))
    };
  }, [data, q, level, cls]);

  return (
    <div className="overlay">
      <div className="modal modal-wide srd-picker">
        <h2>Sorts du SRD 5.1</h2>
        <div className="srd-filters">
          <input type="text" placeholder="Nom (français ou anglais)…" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
          <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Niveau">
            <option value="all">Tous niveaux</option>
            {Array.from({ length: 10 }, (_, l) => (
              <option key={l} value={l}>
                {spellLevelLabel(l)}
              </option>
            ))}
          </select>
          <select value={cls} onChange={(e) => setCls(e.target.value)} aria-label="Classe">
            <option value="all">Toutes classes</option>
            {SRD_CLASSES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="srd-list">
          {!data && <p className="game-empty">Chargement des sorts…</p>}
          {data && !results.length && (
            <div className="srd-empty">
              {nameMatches > 0 ? (
                <>
                  <p>
                    {nameMatches} sort{nameMatches > 1 ? 's' : ''} du SRD correspond{nameMatches > 1 ? 'ent' : ''} à ce nom, mais pas au niveau ou à la classe
                    choisis.
                  </p>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setLevel('all');
                      setCls('all');
                    }}
                  >
                    Retirer les filtres
                  </button>
                </>
              ) : (
                <>
                  <p>
                    {q.trim() ? `« ${q.trim()} » n'est pas dans le SRD 5.1` : 'Aucun sort ne correspond'}. Le SRD ne contient que les sorts libres du
                    Manuel des joueurs : ceux du Xanathar, de Tasha ou d'Elemental Evil (Catapulte, Pierre magique…) sont à saisir à la main.
                  </p>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => onManual(q.trim())}>
                    + Saisir {q.trim() ? `« ${q.trim()} »` : 'un sort'} à la main
                  </button>
                </>
              )}
            </div>
          )}
          {results.slice(0, 120).map((sp) => (
            <button key={sp.srd} type="button" className="srd-item" onClick={() => onPick(sp)}>
              <span className="srd-item-name">
                {sp.name}
                {known.has(sp.srd) && <span className="badge srd-known">déjà dans la fiche</span>}
              </span>
              <span className="srd-item-meta">
                {spellLevelLabel(sp.level)} · {sp.school}
                {sp.nameEn ? ` · ${sp.nameEn}` : ''}
              </span>
            </button>
          ))}
          {results.length > 120 && <p className="game-empty">… {results.length - 120} autres : affine la recherche.</p>}
        </div>
        <p className="srd-credit">
          Contenu issu du System Reference Document 5.1 (SRD 5.1) de Wizards of the Coast LLC, sous licence Creative Commons
          Attribution 4.0 International. Traduction et données : projet 5e-bits/5e-database.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}

export function CharacterSpells({ character, readOnly, onChange, showToast }) {
  const spells = character.spells || [];
  const [editing, setEditing] = useState(null); // sort ouvert dans le formulaire
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null);
  const [onlyPrepared, setOnlyPrepared] = useState(false);
  const calc = computeSheet(character.sheet, character.equipment);
  const level = normalizeSheet(character.sheet).niveau;

  async function save(next) {
    const before = character;
    onChange({ ...character, spells: next });
    try {
      onChange(await api.updateSpells(character.id, next));
      return true;
    } catch (e) {
      onChange(before);
      showToast(e.message);
      return false;
    }
  }

  async function submit(sp) {
    const exists = spells.some((x) => x.id === sp.id);
    const next = exists ? spells.map((x) => (x.id === sp.id ? sp : x)) : [...spells, sp];
    if (await save(next)) {
      setEditing(null);
      if (!exists) showToast(`${sp.name} ajouté aux sorts.`);
    }
  }

  function toggle(id) {
    setOpen((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  const shown = spells.filter((sp) => !onlyPrepared || sp.level === 0 || sp.prepared);
  const levels = [...new Set(shown.map((sp) => sp.level))].sort((a, b) => a - b);
  const known = new Set(spells.map((sp) => sp.srd).filter(Boolean));

  return (
    <div className="spells">
      <div className="spells-head">
        {calc.spellAttack != null ? (
          <>
            <span className="stat-chip" title="Bonus d'attaque des sorts (objets équipés compris)">
              Attaque des sorts {signed(calc.spellAttack)}
            </span>
            <span className="stat-chip" title="DD de sauvegarde des sorts (objets équipés compris)">
              DD des sorts {calc.spellDC}
            </span>
          </>
        ) : (
          <span className="spells-hint">Choisis la caractéristique d'incantation dans l'onglet Caractéristiques pour voir l'attaque et le DD des sorts.</span>
        )}
        <span className="spacer" />
        {spells.length > 0 && (
          <label className="equip-check">
            <input type="checkbox" checked={onlyPrepared} onChange={(e) => setOnlyPrepared(e.target.checked)} />
            Préparés seulement
          </label>
        )}
        {!readOnly && (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPicking(true)}>
              + Depuis le SRD
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setEditing(emptySpell())}>
              + Saisie manuelle
            </button>
          </>
        )}
      </div>

      {!spells.length && <p className="game-empty">Aucun sort pour l'instant.</p>}

      {levels.map((l) => (
        <div key={l} className="spell-group">
          <div className="section-divider spell-group-title">{l === 0 ? 'Tours de magie' : `Sorts de niveau ${l}`}</div>
          {shown
            .filter((sp) => sp.level === l)
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
            .map((sp) => {
              const fx = effectParts(sp, calc, level);
              const isOpen = open.has(sp.id);
              return (
                <div key={sp.id} className={`spell ${sp.level > 0 && !sp.prepared ? 'unprepared' : ''}`}>
                  <div className="spell-top">
                    {sp.level > 0 && (
                      <label className="equip-check spell-prep" title="Sort préparé">
                        <input
                          type="checkbox"
                          checked={sp.prepared}
                          disabled={readOnly}
                          onChange={(e) => save(spells.map((x) => (x.id === sp.id ? { ...x, prepared: e.target.checked } : x)))}
                        />
                        {sp.prepared ? 'Préparé' : 'Non préparé'}
                      </label>
                    )}
                    <button type="button" className="spell-name" onClick={() => toggle(sp.id)} aria-expanded={isOpen}>
                      {isOpen ? '▾' : '▸'} {sp.name}
                      {sp.nameEn && <span className="spell-name-en">{sp.nameEn}</span>}
                    </button>
                    <span className="spell-tags">
                      {sp.concentration && <span className="badge spell-tag" title="Concentration">C</span>}
                      {sp.ritual && <span className="badge spell-tag" title="Rituel">R</span>}
                    </span>
                    {!readOnly && (
                      <span className="equip-actions">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...sp })}>
                          Modifier
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm(sp)}>
                          ✕
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="spell-meta">
                    <span><b>Incantation</b> {sp.castingTime || '—'}</span>
                    <span><b>Portée</b> {sp.range || '—'}</span>
                    <span><b>Composantes</b> {spellComponents(sp) || '—'}</span>
                    <span><b>Durée</b> {sp.duration || '—'}</span>
                    {sp.school && <span className="spell-school">{sp.school}</span>}
                  </div>
                  {fx.length > 0 && <div className="spell-effect">{fx.join(' · ')}</div>}
                  {isOpen && (
                    <div className="spell-desc">
                      {sp.m && sp.material && <p className="spell-material">Composante matérielle : {sp.material}</p>}
                      <div className="desc-text">{sp.description || 'Pas de description.'}</div>
                      {sp.higherLevel && (
                        <p className="spell-higher">
                          <b>Aux niveaux supérieurs.</b> {sp.higherLevel}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      ))}

      {picking && (
        <SrdPicker
          character={character}
          known={known}
          onCancel={() => setPicking(false)}
          onManual={(name) => {
            setPicking(false);
            setEditing({ ...emptySpell(), name });
          }}
          onPick={(sp) => {
            setPicking(false);
            const { classes, ...rest } = sp;
            setEditing({ ...emptySpell(), ...rest, prepared: true, id: newId() });
          }}
        />
      )}

      {editing && (
        <div className="overlay">
          <div className="modal modal-wide">
            <h2>{spells.some((x) => x.id === editing.id) ? 'Modifier le sort' : editing.srd ? 'Ajouter un sort du SRD' : 'Nouveau sort'}</h2>
            {editing.srd && !spells.some((x) => x.id === editing.id) && (
              <p className="modal-sub">Rempli depuis le SRD 5.1 : tu peux tout retoucher avant d'enregistrer.</p>
            )}
            <SpellForm initial={editing} onSubmit={submit} onCancel={() => setEditing(null)} />
          </div>
        </div>
      )}

      {confirm && (
        <ConfirmModal
          message={`Retirer « ${confirm.name} » des sorts ?`}
          onConfirm={async () => {
            await save(spells.filter((x) => x.id !== confirm.id));
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
