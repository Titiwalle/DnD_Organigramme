import { useState } from 'react';
import { ABILITIES, SKILLS, computeSheet, hasSheet, rollD20, signed } from '../dnd.js';
import SheetForm from './SheetForm.jsx';

const PROF_MARK = ['○', '●', '◆'];
const PROF_TITLE = ['Pas de maîtrise', 'Maîtrise', 'Expertise (maîtrise doublée)'];

function ProfDot({ level }) {
  return (
    <span className={`prof-dot prof-${level || 0}`} title={PROF_TITLE[level || 0]} aria-label={PROF_TITLE[level || 0]}>
      {PROF_MARK[level || 0]}
    </span>
  );
}

/** Ligne cliquable : lance un d20 pour ce jet. Avec un d20 saisi, affiche directement le total. */
function CheckRow({ label, bonus, prof, d20, onRoll, className = '' }) {
  const disabled = bonus == null;
  const total = d20 && !disabled ? d20 + bonus : null;
  return (
    <button
      type="button"
      className={`check-row ${className}`}
      disabled={disabled}
      onClick={() => onRoll(label, bonus)}
      title={disabled ? 'Valeur de caractéristique manquante' : `Lancer un d20 : ${label}`}
    >
      {prof !== undefined && <ProfDot level={prof} />}
      <span className="check-label">{label}</span>
      <span className="check-bonus">{signed(bonus)}</span>
      {total != null && <span className={`check-total ${d20 === 20 ? 'crit' : d20 === 1 ? 'fumble' : ''}`}>{total}</span>}
    </button>
  );
}

export default function CharacterSheet({ character, readOnly, onSave }) {
  const [editing, setEditing] = useState(false);
  const [d20Input, setD20Input] = useState('');
  const [lastRoll, setLastRoll] = useState(null);

  const calc = computeSheet(character.sheet);
  const { sheet } = calc;
  const d20 = (() => {
    const n = parseInt(d20Input, 10);
    return n >= 1 && n <= 20 ? n : null;
  })();

  if (editing) {
    return (
      <SheetForm
        initialSheet={character.sheet}
        onCancel={() => setEditing(false)}
        onSubmit={async (data) => {
          const ok = await onSave(character.id, data);
          if (ok) setEditing(false);
        }}
      />
    );
  }

  if (!hasSheet(character.sheet)) {
    return (
      <div className="sheet-empty">
        <p>Pas encore de caractéristiques pour {character.name}.</p>
        {!readOnly && (
          <button className="btn btn-primary btn-sm" onClick={() => setEditing(true)}>
            Remplir la feuille de personnage
          </button>
        )}
      </div>
    );
  }

  function roll(label, bonus) {
    const die = rollD20();
    setLastRoll({ label, die, bonus, total: die + bonus, at: Date.now() });
  }

  const keyStats = [
    { label: 'Maîtrise', value: signed(calc.pb) },
    { label: "Classe d'armure", value: sheet.ca ?? '—' },
    { label: 'PV max', value: sheet.pvMax ?? '—' },
    { label: 'Initiative', value: signed(calc.initiative), roll: ['Initiative', calc.initiative] },
    { label: 'Perception passive', value: calc.passivePerception ?? '—' }
  ];
  if (sheet.incantation) {
    keyStats.push(
      { label: `DD des sorts (${sheet.incantation})`, value: calc.spellDC ?? '—' },
      { label: 'Attaque de sort', value: signed(calc.spellAttack), roll: ['Attaque de sort', calc.spellAttack] }
    );
  }

  return (
    <div className="sheet">
      <div className="key-stats">
        {keyStats.map((s) =>
          s.roll && s.roll[1] != null ? (
            <button key={s.label} type="button" className="key-stat rollable" onClick={() => roll(...s.roll)} title={`Lancer un d20 : ${s.label}`}>
              <span className="key-stat-value">
                {s.value}
                {d20 && <small className={d20 === 20 ? 'crit' : d20 === 1 ? 'fumble' : ''}> = {d20 + s.roll[1]}</small>}
              </span>
              <span className="key-stat-label">{s.label}</span>
            </button>
          ) : (
            <div key={s.label} className="key-stat">
              <span className="key-stat-value">{s.value}</span>
              <span className="key-stat-label">{s.label}</span>
            </div>
          )
        )}
      </div>

      <div className="dice-bar">
        <label className="dice-input">
          <span>Ton d20</span>
          <input
            type="number"
            min="1"
            max="20"
            inputMode="numeric"
            placeholder="—"
            value={d20Input}
            onChange={(e) => setD20Input(e.target.value)}
          />
        </label>
        {d20Input && (
          <button className="btn btn-ghost btn-sm" onClick={() => setD20Input('')}>
            Effacer
          </button>
        )}
        <span className="dice-hint">
          {d20
            ? d20 === 20
              ? '20 naturel ! Tous les totaux sont affichés.'
              : d20 === 1
              ? '1 naturel… Tous les totaux sont affichés.'
              : 'Tous les totaux sont affichés.'
            : 'Tape le résultat de ton dé pour voir tous les totaux, ou clique sur un jet pour lancer un d20.'}
        </span>
      </div>

      {lastRoll && (
        <div key={lastRoll.at} className={`roll-result ${lastRoll.die === 20 ? 'crit' : lastRoll.die === 1 ? 'fumble' : ''}`} role="status">
          <span className="roll-label">{lastRoll.label}</span>
          <span className="roll-math">
            🎲 {lastRoll.die} {lastRoll.bonus >= 0 ? '+' : '−'} {Math.abs(lastRoll.bonus)} =
          </span>
          <span className="roll-total">{lastRoll.total}</span>
          {lastRoll.die === 20 && <span className="roll-tag">20 naturel !</span>}
          {lastRoll.die === 1 && <span className="roll-tag">1 naturel…</span>}
          <button className="roll-close" onClick={() => setLastRoll(null)} aria-label="Fermer">
            ✕
          </button>
        </div>
      )}

      <div className="ability-grid">
        {ABILITIES.map((a) => {
          const score = sheet.scores[a.key];
          const mod = calc.mods[a.key];
          return (
            <div className="ability-card" key={a.key}>
              <button
                type="button"
                className="ability-head"
                disabled={mod == null}
                onClick={() => roll(`Test de ${a.label}`, mod)}
                title={`Lancer un d20 : test de ${a.label}`}
              >
                <span className="ability-abbr">{a.key}</span>
                <span className="ability-mod">{signed(mod)}</span>
                <span className="ability-score">{score ?? '—'}</span>
                <span className="ability-name">{a.label}</span>
              </button>
              <div className="ability-checks">
                <CheckRow
                  label="Sauvegarde"
                  className="save-row"
                  bonus={calc.saves[a.key]}
                  prof={sheet.saves[a.key]}
                  d20={d20}
                  onRoll={(_, b) => roll(`Sauvegarde de ${a.label}`, b)}
                />
                {SKILLS.filter((s) => s.ability === a.key).map((s) => (
                  <CheckRow
                    key={s.key}
                    label={s.label}
                    bonus={calc.skills[s.key]}
                    prof={sheet.skills[s.key]}
                    d20={d20}
                    onRoll={roll}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="sheet-legend">
        <span><ProfDot level={0} /> sans maîtrise</span>
        <span><ProfDot level={1} /> maîtrise</span>
        <span><ProfDot level={2} /> expertise</span>
      </div>

      {!readOnly && (
        <button className="btn btn-sm" style={{ marginTop: 14 }} onClick={() => setEditing(true)}>
          Modifier les caractéristiques
        </button>
      )}
    </div>
  );
}
