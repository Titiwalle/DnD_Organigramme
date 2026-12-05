import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { signed, spellLevelLabel } from '../dnd.js';
import ConfirmModal from './ConfirmModal.jsx';

const POLL_MS = 1500;
const LAST_DUEL_KEY = 'registre.duel.dernier';

function readLast() {
  try {
    return localStorage.getItem(LAST_DUEL_KEY);
  } catch (e) {
    return null;
  }
}

function writeLast(id) {
  try {
    if (id) localStorage.setItem(LAST_DUEL_KEY, id);
    else localStorage.removeItem(LAST_DUEL_KEY);
  } catch (e) {
    // stockage indisponible : on oublie simplement le dernier duel
  }
}

function initials(name) {
  return (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function Portrait({ f, size = 'md' }) {
  return <div className={`duel-portrait ${size}`}>{f.avatar ? <img src={f.avatar} alt="" /> : <span>{initials(f.name)}</span>}</div>;
}

function HpBar({ hp, max }) {
  const pct = max ? Math.max(0, Math.min(100, (hp / max) * 100)) : 0;
  const tone = pct > 50 ? 'ok' : pct > 25 ? 'mid' : 'low';
  return (
    <div className="duel-hp">
      <div className={`duel-hp-fill ${tone}`} style={{ width: `${pct}%` }} />
      <span>
        {hp} / {max} PV
      </span>
    </div>
  );
}

function castingKind(sp) {
  const ct = (sp.castingTime || '').toLowerCase();
  if (ct.includes('réaction') || ct.includes('reaction')) return 'reaction';
  if (ct.includes('bonus')) return 'bonus';
  return 'action';
}

const KIND_LABEL = { action: 'Action', bonus: 'Action bonus', reaction: 'Réaction' };

function FighterCard({ f, active, winner, mine }) {
  const slots = Object.entries(f.slots || {}).sort((a, b) => Number(a[0]) - Number(b[0]));
  return (
    <div className={`duel-fighter ${active ? 'active' : ''} ${winner ? 'winner' : ''} ${f.hp <= 0 ? 'down' : ''}`}>
      <div className="duel-fighter-top">
        <Portrait f={f} size="lg" />
        <div className="duel-fighter-id">
          <div className="duel-fighter-name">
            {f.name}
            {mine && <span className="badge duel-mine">toi</span>}
          </div>
          <div className="duel-fighter-sub">
            {f.classe}
            {f.level ? ` · niveau ${f.level}` : ''}
          </div>
          <div className="duel-chips">
            <span className="stat-chip" title="Classe d'armure">
              🛡 CA {f.ca + (f.shield ? 5 : 0)}
              {f.shield ? ' (Bouclier)' : ''}
            </span>
            <span className="stat-chip" title="Initiative">⚡ {f.initRoll}</span>
            {f.spellDC != null && <span className="stat-chip">DD {f.spellDC}</span>}
            {f.potions > 0 && <span className="stat-chip" title="Potions de soins (2d4 + 2)">🧪 {f.potions}</span>}
          </div>
        </div>
      </div>
      <HpBar hp={f.hp} max={f.hpMax} />
      <div className="duel-economy">
        {[
          ['actionUsed', 'Action'],
          ['bonusUsed', 'Bonus'],
          ['reactionUsed', 'Réaction']
        ].map(([k, label]) => (
          <span key={k} className={`duel-eco ${f[k] ? 'used' : ''}`}>
            {label}
          </span>
        ))}
        {f.attacksLeft > 0 && <span className="duel-eco extra">+{f.attacksLeft} attaque{f.attacksLeft > 1 ? 's' : ''}</span>}
      </div>
      {(f.concentration || f.dodging) && (
        <div className="duel-states">
          {f.concentration && <span className="badge duel-state">Concentration : {f.concentration}</span>}
          {f.dodging && <span className="badge duel-state">Esquive</span>}
        </div>
      )}
      {slots.length > 0 && (
        <div className="duel-slots">
          {slots.map(([lvl, s]) => (
            <span key={lvl} className="duel-slot" title={`Emplacements de niveau ${lvl}`}>
              <b>{lvl}</b>
              {Array.from({ length: s.max }, (_, i) => (
                <i key={i} className={i < s.max - s.used ? 'on' : ''} />
              ))}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Commandes d'un combattant que l'on contrôle. */
function ActionPanel({ duel, idx, act, busy }) {
  const me = duel.fighters[idx];
  const foe = duel.fighters[1 - idx];
  const myTurn = duel.turn === idx;
  const [mode, setMode] = useState('normal');
  const [weapon, setWeapon] = useState({ name: 'Arme', bonus: me.weaponBonus, dice: '1d8 + mod', damageType: 'tranchant', asBonus: false });
  const [slotFor, setSlotFor] = useState({});

  const available = (sp) => {
    if (sp.level === 0) return [0];
    return Object.entries(me.slots || {})
      .filter(([lvl, s]) => Number(lvl) >= sp.level && s.used < s.max)
      .map(([lvl]) => Number(lvl))
      .sort((a, b) => a - b);
  };

  const economyFree = (kind) => (kind === 'action' ? !me.actionUsed : kind === 'bonus' ? !me.bonusUsed : !me.reactionUsed);
  const spells = (me.spells || []).filter((sp) => (myTurn ? true : castingKind(sp) === 'reaction'));
  const canAttack = myTurn && (weapon.asBonus ? !me.bonusUsed : me.attacksLeft > 0 || !me.actionUsed);

  return (
    <div className={`duel-panel ${myTurn ? 'turn' : ''}`}>
      <div className="duel-panel-head">
        <Portrait f={me} size="sm" />
        <h4>{myTurn ? `À ${me.name} de jouer` : `${me.name} · réactions`}</h4>
        <span className="spacer" />
        {myTurn && (
          <div className="pick-switch duel-mode" role="group" aria-label="Avantage">
            {[
              ['normal', 'Normal'],
              ['adv', 'Avantage'],
              ['dis', 'Désavantage']
            ].map(([k, label]) => (
              <button key={k} type="button" className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {myTurn && (
        <div className="duel-block">
          <div className="info-label">Attaque d'arme {me.attacksPerAction > 1 && `(${me.attacksPerAction} attaques par action)`}</div>
          <div className="duel-weapon">
            <input type="text" value={weapon.name} maxLength={60} onChange={(e) => setWeapon({ ...weapon, name: e.target.value })} aria-label="Arme" />
            <label>
              Bonus
              <input type="number" min="-5" max="20" value={weapon.bonus} onChange={(e) => setWeapon({ ...weapon, bonus: e.target.value })} />
            </label>
            <label>
              Dégâts
              <input type="text" value={weapon.dice} maxLength={40} onChange={(e) => setWeapon({ ...weapon, dice: e.target.value })} title={`« mod » = ${signed(me.weaponMod)}`} />
            </label>
            <input type="text" value={weapon.damageType} maxLength={30} placeholder="type" onChange={(e) => setWeapon({ ...weapon, damageType: e.target.value })} aria-label="Type de dégâts" />
            <label className="equip-check">
              <input type="checkbox" checked={weapon.asBonus} onChange={(e) => setWeapon({ ...weapon, asBonus: e.target.checked })} />
              en action bonus
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !canAttack}
              onClick={() => act(idx, { type: 'attack', ...weapon, bonus: Number(weapon.bonus), mode })}
            >
              ⚔ Attaquer {foe.name}
            </button>
          </div>
        </div>
      )}

      <div className="duel-block">
        <div className="info-label">{myTurn ? 'Sorts (tours de magie et sorts préparés)' : 'Sorts lancés en réaction'}</div>
        {!spells.length && (
          <p className="game-empty">{myTurn ? 'Aucun sort préparé sur la fiche.' : 'Aucun sort de réaction (ex. Bouclier).'}</p>
        )}
        <div className="duel-spells">
          {spells.map((sp) => {
            const kind = castingKind(sp);
            const levels = available(sp);
            const chosen = slotFor[sp.id] ?? levels[0];
            const ok = levels.length > 0 && economyFree(kind);
            return (
              <div key={sp.id} className={`duel-spell ${ok ? '' : 'off'}`}>
                <div className="duel-spell-main">
                  <span className="duel-spell-name">{sp.name}</span>
                  <span className="duel-spell-meta">
                    {spellLevelLabel(sp.level)} · {KIND_LABEL[kind]}
                    {sp.attack === 'attack' && ' · attaque'}
                    {sp.attack === 'save' && ` · JS ${sp.saveAbility}`}
                    {sp.dice && ` · ${sp.dice}${sp.heal ? ' soins' : sp.damageType ? ` ${sp.damageType}` : ''}`}
                    {sp.concentration && ' · concentration'}
                  </span>
                </div>
                {sp.level > 0 && levels.length > 0 && (
                  <select value={chosen} onChange={(e) => setSlotFor({ ...slotFor, [sp.id]: Number(e.target.value) })} aria-label="Niveau d'emplacement">
                    {levels.map((l) => (
                      <option key={l} value={l}>
                        niv. {l}
                      </option>
                    ))}
                  </select>
                )}
                {sp.level > 0 && !levels.length && <span className="duel-spell-none">plus d'emplacement</span>}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !ok}
                  onClick={() => act(idx, { type: 'spell', spellId: sp.id, slotLevel: chosen, mode })}
                >
                  ✨ Lancer
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {myTurn && (
        <div className="duel-buttons">
          <button type="button" className="btn btn-sm" disabled={busy || me.actionUsed} onClick={() => act(idx, { type: 'dodge' })}>
            🛡 Esquiver
          </button>
          <button type="button" className="btn btn-sm" disabled={busy || me.actionUsed || me.potions <= 0} onClick={() => act(idx, { type: 'potion' })}>
            🧪 Potion de soins ({me.potions})
          </button>
          <span className="spacer" />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(idx, { type: 'endTurn' })}>
            Fin du tour ▶
          </button>
        </div>
      )}
    </div>
  );
}

function AdjustHp({ duel, canControl, act, busy }) {
  const [target, setTarget] = useState(0);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const idx = canControl.findIndex(Boolean);
  if (idx < 0) return null;
  function send(sign) {
    const n = Math.abs(parseInt(amount, 10));
    if (!n) return;
    act(idx, { type: 'adjust', target, amount: sign * n, reason });
    setAmount('');
    setReason('');
  }
  return (
    <details className="duel-adjust">
      <summary>Corriger des PV à la main</summary>
      <div className="duel-weapon">
        <select value={target} onChange={(e) => setTarget(Number(e.target.value))} aria-label="Cible">
          {duel.fighters.map((f, i) => (
            <option key={i} value={i}>
              {f.name}
            </option>
          ))}
        </select>
        <input type="number" min="1" max="999" placeholder="PV" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input type="text" placeholder="raison (facultatif)" maxLength={80} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => send(-1)}>
          − Dégâts
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send(1)}>
          + Soins
        </button>
      </div>
    </details>
  );
}

function Arena({ duelId, onBack, showToast }) {
  const [duel, setDuel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const versionRef = useRef(null);

  useEffect(() => {
    let stop = false;
    let timer = null;
    versionRef.current = null;
    async function poll() {
      if (!document.hidden) {
        try {
          const res = await api.getDuel(duelId, versionRef.current);
          if (!stop && !res.unchanged) {
            versionRef.current = res.version;
            setDuel(res);
          }
        } catch (e) {
          if (!stop && e.message.includes('introuvable')) {
            showToast(e.message);
            onBack();
            return;
          }
        }
      }
      if (!stop) timer = setTimeout(poll, POLL_MS);
    }
    poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duelId]);

  async function act(fighter, body) {
    setBusy(true);
    try {
      const res = await api.duelAction(duelId, { fighter, ...body });
      versionRef.current = res.version;
      setDuel(res);
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!duel) return <p className="game-empty">Chargement du duel…</p>;
  const { fighters, canControl = [false, false] } = duel;
  const finished = duel.status === 'finished';
  const active = fighters[duel.turn];
  // Panneaux : d'abord le combattant dont c'est le tour (s'il est à nous), puis les réactions de l'autre.
  const panels = [duel.turn, 1 - duel.turn].filter((i) => canControl[i]);
  const surrenderIdx = canControl[duel.turn] ? duel.turn : canControl.findIndex(Boolean);

  return (
    <div className="duel-arena">
      <div className="duel-bar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          ← Tous les duels
        </button>
        <span className="duel-round">Round {duel.round}</span>
        <span className="duel-turn">{finished ? 'Duel terminé' : `Tour de ${active.name}`}</span>
        <span className="spacer" />
        {!finished && surrenderIdx >= 0 && (
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm(surrenderIdx)}>
            🏳 {fighters[surrenderIdx].name} abandonne
          </button>
        )}
      </div>

      <div className="duel-fighters">
        <FighterCard f={fighters[0]} active={!finished && duel.turn === 0} winner={duel.winner === fighters[0].characterId} mine={canControl[0] && !canControl[1]} />
        <div className="duel-vs">VS</div>
        <FighterCard f={fighters[1]} active={!finished && duel.turn === 1} winner={duel.winner === fighters[1].characterId} mine={canControl[1] && !canControl[0]} />
      </div>

      {finished && (
        <div className="duel-result">
          🏆 {fighters.find((f) => f.characterId === duel.winner)?.name || '—'} remporte le duel en {duel.round} round{duel.round > 1 ? 's' : ''}.
        </div>
      )}

      <div className="duel-main">
        <div className="duel-controls">
          {!finished && panels.map((i) => <ActionPanel key={`${i}-${duel.turn}`} duel={duel} idx={i} act={act} busy={busy} />)}
          {!finished && !panels.length && <p className="game-empty">Tu regardes ce duel : seuls les comptes rattachés aux deux personnages peuvent jouer.</p>}
          {!finished && <AdjustHp duel={duel} canControl={canControl} act={act} busy={busy} />}
        </div>
        <div className="duel-log">
          <div className="info-label">Journal du combat</div>
          <div className="duel-log-list">
            {[...duel.log].reverse().map((l, i) => (
              <div key={duel.log.length - i} className={`duel-log-line ${l.kind}`}>
                {l.text}
              </div>
            ))}
          </div>
        </div>
      </div>

      {confirm != null && (
        <ConfirmModal
          message={`${fighters[confirm].name} abandonne le duel ?`}
          onConfirm={() => {
            act(confirm, { type: 'surrender' });
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

function Lobby({ user, characters, onOpen, showToast }) {
  const [duels, setDuels] = useState(null);
  const sorted = useMemo(() => [...characters].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr')), [characters]);
  const mineVisible = sorted.some((c) => c.id === user.characterId);
  const [a, setA] = useState(mineVisible ? user.characterId : '');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const byId = useMemo(() => Object.fromEntries(characters.map((c) => [c.id, c])), [characters]);

  function refresh() {
    api
      .getDuels()
      .then(setDuels)
      .catch((e) => {
        setDuels([]);
        showToast(e.message);
      });
  }

  useEffect(refresh, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    setBusy(true);
    try {
      const duel = await api.createDuel(a, b);
      onOpen(duel.id);
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  }

  const ready = (id) => {
    const c = byId[id];
    return c && c.sheet && c.sheet.pvMax;
  };

  return (
    <div className="duel-lobby">
      <div className="duel-new">
        <h3>Nouveau duel</h3>
        <p className="modal-sub">
          Joueur contre joueur, au tour par tour. Chaque personnage part avec ses PV max, sa CA, ses objets équipés, ses sorts préparés et tous ses
          emplacements : le duel ne modifie pas la fiche. Les dés sont lancés par le serveur.
        </p>
        <div className="duel-new-row">
          <select value={a} onChange={(e) => setA(e.target.value)} aria-label="Premier combattant">
            <option value="">Premier combattant…</option>
            {sorted.map((c) => (
              <option key={c.id} value={c.id} disabled={c.id === b}>
                {c.name}
                {c.id === user.characterId ? ' (toi)' : ''}
                {!ready(c.id) ? ' — feuille incomplète' : ''}
              </option>
            ))}
          </select>
          <span className="duel-vs small">VS</span>
          <select value={b} onChange={(e) => setB(e.target.value)} aria-label="Second combattant">
            <option value="">Adversaire…</option>
            {sorted.map((c) => (
              <option key={c.id} value={c.id} disabled={c.id === a}>
                {c.name}
                {!ready(c.id) ? ' — feuille incomplète' : ''}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-primary" disabled={busy || !a || !b || a === b} onClick={create}>
            ⚔ Lancer le duel
          </button>
        </div>
        <p className="duel-help">
          Chacun joue le personnage rattaché à son compte. Un personnage que personne n'a rattaché est joué par le créateur du duel, et le Maître MJ
          peut jouer les deux.
        </p>
      </div>

      <h3 className="duel-list-title">Duels récents</h3>
      {duels === null && <p className="game-empty">Chargement…</p>}
      {duels && !duels.length && <p className="game-empty">Aucun duel pour l'instant.</p>}
      <div className="duel-list">
        {(duels || []).map((d) => (
          <div key={d.id} className={`duel-row ${d.status}`}>
            {d.fighters.map((f, i) => (
              <span key={i} className={`duel-row-fighter ${d.winner === f.characterId ? 'won' : ''}`}>
                <Portrait f={f} size="sm" />
                <span>
                  {f.name}
                  <small>
                    {f.hp}/{f.hpMax} PV
                  </small>
                </span>
              </span>
            ))}
            <span className="duel-row-status">
              {d.status === 'finished' ? `Terminé · round ${d.round}` : `En cours · round ${d.round}`}
            </span>
            <span className="spacer" />
            <button type="button" className="btn btn-sm" onClick={() => onOpen(d.id)}>
              {d.status === 'finished' ? 'Revoir' : 'Ouvrir'}
            </button>
            {d.canDelete && (
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm(d)}>
                ✕
              </button>
            )}
          </div>
        ))}
      </div>

      {confirm && (
        <ConfirmModal
          message={`Supprimer le duel ${confirm.fighters[0].name} contre ${confirm.fighters[1].name} et son journal ?`}
          onConfirm={async () => {
            try {
              await api.deleteDuel(confirm.id);
              refresh();
            } catch (e) {
              showToast(e.message);
            }
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/** Onglet « Test » : duel 1 contre 1 entre deux fiches. */
export default function DuelView({ user, characters, showToast }) {
  const [duelId, setDuelId] = useState(readLast);

  function open(id) {
    writeLast(id);
    setDuelId(id);
  }

  return duelId ? (
    <Arena duelId={duelId} onBack={() => open(null)} showToast={showToast} />
  ) : (
    <Lobby user={user} characters={characters} onOpen={open} showToast={showToast} />
  );
}
