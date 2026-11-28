import { useState } from 'react';
import { ABILITIES, CASTING_ABILITIES, SKILLS, computeSheet, normalizeSheet, signed } from '../dnd.js';

const PROF_MARK = ['○', '●', '◆'];
const PROF_TITLE = ['Pas de maîtrise', 'Maîtrise', 'Expertise'];

function toNum(value) {
  if (value === '' || value == null) return null;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? null : n;
}

function NumField({ label, value, onChange, min, max }) {
  return (
    <div className="field">
      <label>{label}</label>
      <input type="number" min={min} max={max} inputMode="numeric" value={value ?? ''} onChange={(e) => onChange(toNum(e.target.value))} />
    </div>
  );
}

export default function SheetForm({ initialSheet, onSubmit, onCancel }) {
  const [sheet, setSheet] = useState(() => normalizeSheet(initialSheet));
  const [saving, setSaving] = useState(false);
  const calc = computeSheet(sheet);

  const set = (field, value) => setSheet((s) => ({ ...s, [field]: value }));
  const setIn = (group, key, value) => setSheet((s) => ({ ...s, [group]: { ...s[group], [key]: value } }));

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit(sheet);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="sheet-form" onSubmit={handleSubmit}>
      <div className="sheet-form-grid">
        <div className="field">
          <label>Espèce</label>
          <input type="text" maxLength={80} placeholder="ex. Modron, Elfe…" value={sheet.espece} onChange={(e) => set('espece', e.target.value)} />
        </div>
        <div className="field">
          <label>Sous-classe</label>
          <input type="text" maxLength={80} value={sheet.sousClasse} onChange={(e) => set('sousClasse', e.target.value)} />
        </div>
        <NumField label="Niveau (1–20)" min={1} max={20} value={sheet.niveau} onChange={(v) => set('niveau', v)} />
        <NumField label="Classe d'armure" min={0} max={40} value={sheet.ca} onChange={(v) => set('ca', v)} />
        <NumField label="PV max" min={0} max={999} value={sheet.pvMax} onChange={(v) => set('pvMax', v)} />
        <div className="field">
          <label>Incantation</label>
          <select value={sheet.incantation} onChange={(e) => set('incantation', e.target.value)}>
            <option value="">Aucune</option>
            {CASTING_ABILITIES.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="sheet-form-hint">
        Bonus de maîtrise : <b>{signed(calc.pb)}</b> (calculé avec le niveau). Clique sur ○ pour cocher une maîtrise, une
        seconde fois pour l'expertise ◆.
      </p>

      <div className="ability-grid">
        {ABILITIES.map((a) => (
          <div className="ability-card editing" key={a.key}>
            <div className="ability-edit-head">
              <span className="ability-abbr">{a.key}</span>
              <input
                type="number"
                min={1}
                max={30}
                inputMode="numeric"
                aria-label={`Valeur de ${a.label}`}
                value={sheet.scores[a.key] ?? ''}
                onChange={(e) => setIn('scores', a.key, toNum(e.target.value))}
              />
              <span className="ability-mod-small">{signed(calc.mods[a.key])}</span>
            </div>
            <div className="ability-checks">
              <label className="check-row edit">
                <input
                  type="checkbox"
                  checked={!!sheet.saves[a.key]}
                  onChange={(e) => setIn('saves', a.key, e.target.checked ? 1 : 0)}
                />
                <span className="check-label">Sauvegarde</span>
                <span className="check-bonus">{signed(calc.saves[a.key])}</span>
              </label>
              {SKILLS.filter((s) => s.ability === a.key).map((s) => {
                const level = sheet.skills[s.key] || 0;
                return (
                  <button
                    type="button"
                    key={s.key}
                    className="check-row edit"
                    onClick={() => setIn('skills', s.key, (level + 1) % 3)}
                    title={`${PROF_TITLE[level]} (cliquer pour changer)`}
                  >
                    <span className={`prof-dot prof-${level}`}>{PROF_MARK[level]}</span>
                    <span className="check-label">{s.label}</span>
                    <span className="check-bonus">{signed(calc.skills[s.key])}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </form>
  );
}
