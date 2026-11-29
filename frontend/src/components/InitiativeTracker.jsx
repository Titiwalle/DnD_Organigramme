import { useEffect, useState } from 'react';

const VISIBLE_CARDS = 8;

const FACTION_LABELS = { ally: 'Allié', enemy: 'Ennemi', npc: 'PNJ' };

/** Pions de la scène dans l'ordre de passage : d'abord ceux rangés par le MJ, puis les nouveaux. */
export function orderedTokens(scene) {
  const byId = Object.fromEntries(scene.tokens.map((t) => [t.id, t]));
  const ranked = (scene.initiative || []).filter((id) => byId[id]);
  const rest = scene.tokens.filter((t) => !ranked.includes(t.id)).map((t) => t.id);
  return [...ranked, ...rest].map((id) => byId[id]);
}

/** C'est toujours au premier personnage vivant de la file (la carte la plus à gauche) de jouer. */
export function currentTurnId(scene) {
  const first = orderedTokens(scene).find((t) => !t.dead);
  return first ? first.id : null;
}

/**
 * Tour suivant : la première carte part tout à droite (les morts sont passés de la même façon).
 * Le round augmente quand la carte qui ouvrait le round revient en tête.
 */
export function nextTurn(scene) {
  let ids = orderedTokens(scene).map((t) => t.id);
  if (ids.length < 2) return {};
  const byId = Object.fromEntries(scene.tokens.map((t) => [t.id, t]));
  const anyAlive = ids.some((id) => !byId[id].dead);
  const start = ids.includes(scene.roundStartId) ? scene.roundStartId : ids[0];
  let round = scene.round || 1;
  let moves = 0;
  do {
    ids = [...ids.slice(1), ids[0]];
    moves += 1;
    if (ids[0] === start) round += 1;
  } while (anyAlive && byId[ids[0]].dead && moves < ids.length);
  return { initiative: ids, round, roundStartId: start };
}

function EyeIcon({ open }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? (
        <>
          <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : (
        <>
          <path d="M17.9 17.9A10.4 10.4 0 0 1 12 19c-7 0-11-7-11-7a18.6 18.6 0 0 1 5.1-5.9M9.9 5.2A9.7 9.7 0 0 1 12 5c7 0 11 7 11 7a18.7 18.7 0 0 1-2.2 3.2" />
          <line x1="1" y1="1" x2="23" y2="23" />
        </>
      )}
    </svg>
  );
}

function TombIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 21V10a6 6 0 0 1 12 0v11" />
      <line x1="3" y1="21" x2="21" y2="21" />
      <line x1="12" y1="8" x2="12" y2="15" />
      <line x1="9.5" y1="10.5" x2="14.5" y2="10.5" />
    </svg>
  );
}

/** Case PV : pendant qu'on écrit, ce qu'on tape n'est pas écrasé par les mises à jour du serveur. */
function HpInput({ value, editable, name, onChange }) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value);
  }, [value, focused]);
  if (!editable) {
    return <div className={`init-card-hp readonly ${value ? '' : 'empty'}`}>{value || 'PV'}</div>;
  }
  return (
    <input
      className="init-card-hp"
      value={text}
      maxLength={40}
      placeholder="PV"
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value);
      }}
      onClick={(e) => e.stopPropagation()}
      onDragStart={(e) => e.preventDefault()}
      draggable={false}
      aria-label={`Points de vie de ${name}`}
    />
  );
}

export default function InitiativeTracker({
  scene,
  charactersById,
  readOnly = false,
  currentId: currentIdProp,
  canEditHp,
  selection = [],
  onSelect,
  onReorder,
  onNextTurn,
  onToggleLock,
  onToggleHidden,
  onToggleDead,
  onSetHp
}) {
  const [dragId, setDragId] = useState(null);
  const [dropIndex, setDropIndex] = useState(null);
  const tokens = orderedTokens(scene);
  const locked = readOnly || !!scene.initiativeLocked;
  const currentId = currentIdProp !== undefined ? currentIdProp : currentTurnId(scene);
  const hp = scene.hp || {};

  if (!tokens.length) {
    return (
      <div className="initiative">
        <div className="initiative-head">
          <h3>Ordre de passage</h3>
        </div>
        <p className="game-empty">
          {readOnly ? "Aucun personnage sur la carte pour l'instant." : 'Ajoute des personnages à la scène : leurs cartes apparaîtront ici.'}
        </p>
      </div>
    );
  }

  function handleDrop(e) {
    e.preventDefault();
    if (!dragId || dropIndex === null) return;
    const ids = tokens.map((t) => t.id).filter((id) => id !== dragId);
    const from = tokens.findIndex((t) => t.id === dragId);
    const at = dropIndex > from ? dropIndex - 1 : dropIndex;
    ids.splice(at, 0, dragId);
    onReorder(ids);
    setDragId(null);
    setDropIndex(null);
  }

  return (
    <div className="initiative">
      <div className="initiative-head">
        <h3>Ordre de passage</h3>
        <span className="initiative-round">Round {scene.round || 1}</span>
        <span className="spacer" />
        {!readOnly && (
          <>
        <button
          type="button"
          className={`btn btn-sm ${locked ? 'btn-locked' : 'btn-ghost'}`}
          onClick={onToggleLock}
          aria-pressed={locked}
          title={locked ? "Ordre verrouillé : cliquer pour pouvoir de nouveau glisser les cartes" : "Bloquer le glisser-déposer des cartes"}
        >
          {locked ? '🔒 Ordre verrouillé' : '🔓 Verrouiller'}
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={onNextTurn}>
          Tour suivant ▶
        </button>
          </>
        )}
      </div>

      <div
        className={`initiative-cards ${locked ? 'locked' : ''}`}
        onDragOver={(e) => {
          if (!dragId) return;
          e.preventDefault();
          // Au-delà de la dernière carte : on dépose à la fin.
          if (e.target === e.currentTarget) setDropIndex(tokens.length);
        }}
        onDrop={handleDrop}
        onDragLeave={(e) => {
          if (e.target === e.currentTarget) setDropIndex(null);
        }}
      >
        {tokens.map((t, i) => {
          const c = charactersById[t.characterId];
          const name = c ? c.name : 'Inconnu';
          const current = t.id === currentId;
          const faction = t.faction || 'ally';
          const mine = !!(canEditHp && canEditHp(t));
          return (
            <div
              key={t.id}
              className={[
                'init-card',
                `faction-${faction}`,
                i >= VISIBLE_CARDS ? 'stacked' : '',
                current ? 'current' : '',
                t.dead ? 'dead' : '',
                t.hidden ? 'off' : '',
                mine ? 'mine' : '',
                readOnly ? 'readonly' : '',
                selection.includes(t.id) ? 'selected' : '',
                dragId === t.id ? 'dragging' : '',
                dropIndex === i && dragId && dragId !== t.id ? 'drop-before' : ''
              ].join(' ')}
              style={{ zIndex: current ? 400 : i + 1 }}
              draggable={!locked}
              onDragStart={(e) => {
                if (locked) {
                  e.preventDefault();
                  return;
                }
                setDragId(t.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', t.id);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropIndex(null);
              }}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                const visibleWidth = i >= VISIBLE_CARDS && i < tokens.length - 1 ? r.width / 2 : r.width;
                setDropIndex(e.clientX - r.left > visibleWidth / 2 ? i + 1 : i);
              }}
              onClick={onSelect ? (e) => onSelect(t.id, e.ctrlKey || e.metaKey) : undefined}
              title={`${name} — ${FACTION_LABELS[faction]}${t.dead ? ' (mort)' : ''}${current ? ' — à lui de jouer' : ''}${locked ? '' : ". Glisser pour changer l'ordre."}`}
            >
              <div className="init-card-rank">{i + 1}</div>
              <div className="init-card-portrait">
                {c && c.avatar ? <img src={c.avatar} alt="" draggable={false} /> : <span>{name.slice(0, 1).toUpperCase()}</span>}
              </div>
              <div className="init-card-name">{name}</div>
              <HpInput
                value={hp[t.id] || ''}
                editable={!readOnly || mine}
                name={name}
                onChange={(value) => onSetHp(t.id, value)}
              />
              {!readOnly && (
              <div className="init-card-actions">
                <button
                  type="button"
                  className={`init-card-btn ${t.hidden ? 'off' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleHidden(t.id);
                  }}
                  title={t.hidden ? 'Caché aux joueurs : cliquer pour afficher' : 'Visible : cliquer pour cacher aux joueurs'}
                  aria-label={`${t.hidden ? 'Afficher' : 'Cacher'} ${name}`}
                  aria-pressed={!t.hidden}
                >
                  <EyeIcon open={!t.hidden} />
                </button>
                <button
                  type="button"
                  className={`init-card-btn tomb ${t.dead ? 'on' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleDead(t.id);
                  }}
                  title={t.dead ? 'Mort : cliquer pour le ramener' : 'Marquer comme mort (grisé, son tour est sauté)'}
                  aria-label={`${t.dead ? 'Ramener' : 'Marquer mort'} ${name}`}
                  aria-pressed={!!t.dead}
                >
                  <TombIcon />
                </button>
              </div>
              )}
            </div>
          );
        })}
        {dropIndex === tokens.length && dragId && <div className="init-drop-end" />}
      </div>
    </div>
  );
}
