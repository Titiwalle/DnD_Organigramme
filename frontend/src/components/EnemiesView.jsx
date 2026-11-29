import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { computeSheet, hasSheet, normalizeSheet } from '../dnd.js';
import AvatarCropper from './AvatarCropper.jsx';
import CharacterSheet from './CharacterSheet.jsx';
import ConfirmModal from './ConfirmModal.jsx';

function fmtDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

function initials(name) {
  return (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function EnemySeal({ enemy, large }) {
  return (
    <div className={`seal enemy-seal ${large ? 'lg' : ''}`}>
      {enemy.avatar ? <img src={enemy.avatar} alt="" /> : <span>{initials(enemy.name)}</span>}
    </div>
  );
}

/** Création / modification : nom, classe, fonction, description (+ portrait facultatif). */
function EnemyForm({ initialData = {}, submitLabel, onSubmit, onCancel }) {
  const [form, setForm] = useState({
    name: initialData.name || '',
    classe: initialData.classe || '',
    fonction: initialData.fonction || '',
    description: initialData.description || '',
    avatar: initialData.avatar || ''
  });
  const [rawImage, setRawImage] = useState(null);
  const [busy, setBusy] = useState(false);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function handleFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setRawImage(reader.result);
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.name.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="avatar-picker">
        <div className="avatar-preview enemy-seal">{form.avatar ? <img src={form.avatar} alt="" /> : <span>{initials(form.name)}</span>}</div>
        <div className="avatar-actions">
          <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
            {form.avatar ? 'Changer le portrait' : 'Ajouter un portrait'}
            <input type="file" accept="image/*" onChange={handleFile} style={{ display: 'none' }} />
          </label>
          {form.avatar && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => update('avatar', '')}>
              Retirer
            </button>
          )}
        </div>
      </div>

      <div className="field">
        <label>Nom</label>
        <input type="text" value={form.name} maxLength={80} onChange={(e) => update('name', e.target.value)} required autoFocus />
      </div>
      <div className="field-row">
        <div className="field">
          <label>Classe</label>
          <input type="text" value={form.classe} maxLength={60} placeholder="ex. Nécromancien, Bête…" onChange={(e) => update('classe', e.target.value)} />
        </div>
        <div className="field">
          <label>Fonction</label>
          <input type="text" value={form.fonction} maxLength={120} placeholder="ex. Chef des brigands" onChange={(e) => update('fonction', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Description</label>
        <textarea
          value={form.description}
          maxLength={6000}
          placeholder="Apparence, motivations, tactiques…"
          onChange={(e) => update('description', e.target.value)}
        />
      </div>

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>

      {rawImage && (
        <AvatarCropper
          imageSrc={rawImage}
          onCancel={() => setRawImage(null)}
          onSave={(dataUrl) => {
            update('avatar', dataUrl);
            setRawImage(null);
          }}
        />
      )}
    </form>
  );
}

function EnemyDetail({ enemy, onClose, onChange, onDelete, showToast }) {
  const [tab, setTab] = useState('description');
  const [editing, setEditing] = useState(false);
  const sheet = normalizeSheet(enemy.sheet);
  const filled = hasSheet(enemy.sheet);
  const calc = computeSheet(enemy.sheet);
  const subtitle = [enemy.classe, sheet.espece, sheet.niveau ? `Niveau ${sheet.niveau}` : ''].filter(Boolean).join(' · ');

  async function saveSheet(id, data) {
    try {
      onChange(await api.updateEnemySheet(id, data));
      return true;
    } catch (e) {
      showToast(e.message);
      return false;
    }
  }

  async function saveFields(data) {
    try {
      onChange(await api.updateEnemy(enemy.id, data));
      setEditing(false);
    } catch (e) {
      showToast(e.message);
    }
  }

  return (
    <div className="overlay">
      <div className="detail-panel">
        <div className="detail-head">
          <div className="detail-head-left">
            <EnemySeal enemy={enemy} large />
            <div>
              <p className="detail-name">{enemy.name}</p>
              <p className="detail-subtitle">{subtitle}</p>
              <div className="detail-tags">
                {filled && calc.ca != null && <span className="stat-chip">🛡 CA {calc.ca}</span>}
                {filled && sheet.pvMax != null && <span className="stat-chip">♥ PV {sheet.pvMax}</span>}
                <span className="badge badge-enemy">Ennemi</span>
              </div>
            </div>
          </div>
          <button className="close-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        {!editing && (
          <div className="detail-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'description'} className={tab === 'description' ? 'active' : ''} onClick={() => setTab('description')}>
              Description
            </button>
            <button role="tab" aria-selected={tab === 'stats'} className={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>
              Caractéristiques{!filled && <span className="tab-dot" title="À remplir">•</span>}
            </button>
          </div>
        )}

        <div className="detail-body single">
          {editing ? (
            <EnemyForm initialData={enemy} submitLabel="Enregistrer" onSubmit={saveFields} onCancel={() => setEditing(false)} />
          ) : tab === 'stats' ? (
            <CharacterSheet character={enemy} onSave={saveSheet} />
          ) : (
            <div className="enemy-description">
              <div className="enemy-info">
                <div className="info-line">
                  <div className="info-label">Classe</div>
                  <div className="info-value">{enemy.classe || '—'}</div>
                </div>
                <div className="info-line">
                  <div className="info-label">Fonction</div>
                  <div className="info-value">{enemy.fonction || '—'}</div>
                </div>
              </div>
              <div className="info-label">Description</div>
              <div className="desc-text">{enemy.description || "Aucune description pour l'instant."}</div>
              <button className="btn btn-sm" style={{ marginTop: 16 }} onClick={() => setEditing(true)}>
                Modifier
              </button>
            </div>
          )}
        </div>

        <div className="detail-footer">
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-dim)' }}>
            Créé par {enemy.createdBy || '?'} le {fmtDate(enemy.createdAt)}
          </span>
          <button className="btn btn-danger btn-sm" onClick={() => onDelete(enemy)}>
            Supprimer cet ennemi
          </button>
        </div>
      </div>
    </div>
  );
}

/** Onglet « Ennemis » : réservé au Maître MJ, séparé du registre et des liens. */
export default function EnemiesView({ showToast }) {
  const [enemies, setEnemies] = useState(null);
  const [search, setSearch] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    api
      .getEnemies()
      .then(setEnemies)
      .catch((e) => {
        setEnemies([]);
        showToast(e.message);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (enemies || []).filter((e) => !q || e.name.toLowerCase().includes(q) || (e.classe || '').toLowerCase().includes(q));
  }, [enemies, search]);

  const detail = enemies && enemies.find((e) => e.id === detailId);

  function replace(enemy) {
    setEnemies((list) => list.map((e) => (e.id === enemy.id ? enemy : e)));
  }

  async function handleCreate(data) {
    try {
      const created = await api.createEnemy(data);
      setEnemies((list) => [...list, created].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
      setShowNew(false);
      showToast(`${created.name} rejoint les ennemis.`);
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleDelete(enemy) {
    setConfirm(null);
    try {
      await api.deleteEnemy(enemy.id);
      setEnemies((list) => list.filter((e) => e.id !== enemy.id));
      setDetailId(null);
      showToast(`${enemy.name} a été supprimé.`);
    } catch (e) {
      showToast(e.message);
    }
  }

  return (
    <>
      <div className="toolbar">
        <input type="text" placeholder="Rechercher un ennemi…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="spacer"></span>
        <button className="btn btn-primary" onClick={() => setShowNew(true)}>
          + Nouvel ennemi
        </button>
      </div>

      {enemies === null ? (
        <p className="game-empty">Chargement…</p>
      ) : shown.length ? (
        <div className="grid">
          {shown.map((e) => (
            <div key={e.id} className="card enemy-card" onClick={() => setDetailId(e.id)}>
              <div className="card-top">
                <EnemySeal enemy={e} />
                <div className="card-title-wrap">
                  <p className="card-name">{e.name}</p>
                  <span className="card-classe">{e.classe || '—'}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-enemy">Ennemi</span>
                {hasSheet(e.sheet) && <span className="badge">Fiche remplie</span>}
              </div>
              <div className="card-meta">{e.fonction || <i>Pas de fonction</i>}</div>
            </div>
          ))}
        </div>
      ) : enemies.length ? (
        <div className="empty-state">
          <p>Aucun ennemi ne correspond à cette recherche.</p>
        </div>
      ) : (
        <div className="empty-state">
          <h3>Aucun ennemi pour l'instant</h3>
          <p>Seul le Maître MJ voit cet onglet. Les ennemis n'apparaissent ni dans le registre ni dans les liens.</p>
          <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => setShowNew(true)}>
            + Nouvel ennemi
          </button>
        </div>
      )}

      {showNew && (
        <div className="overlay">
          <div className="modal">
            <h2>Nouvel ennemi</h2>
            <p className="modal-sub">Visible uniquement par le Maître MJ.</p>
            <EnemyForm submitLabel="Créer l'ennemi" onSubmit={handleCreate} onCancel={() => setShowNew(false)} />
          </div>
        </div>
      )}

      {detail && (
        <EnemyDetail
          key={detail.id}
          enemy={detail}
          onClose={() => setDetailId(null)}
          onChange={replace}
          onDelete={(enemy) => setConfirm(enemy)}
          showToast={showToast}
        />
      )}

      {confirm && (
        <ConfirmModal
          message={`Supprimer « ${confirm.name} » ? Ses pions disparaissent aussi des scènes. Ce n'est pas réversible.`}
          onConfirm={() => handleDelete(confirm)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}
