import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { signed } from '../dnd.js';
import AvatarCropper from './AvatarCropper.jsx';
import ConfirmModal from './ConfirmModal.jsx';

// ------------------------------------------------------------------ Relations

function relationLabel(r) {
  return r.type === 'Autre' && r.typeCustom ? r.typeCustom : r.type;
}

/** Les liens du personnage, tels qu'ils sont dessinés dans l'onglet Liens. */
export function CharacterRelations({ character, characters, relationTypes = [], onOpenCharacter }) {
  const [relations, setRelations] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api
      .getRelations()
      .then((all) => {
        if (!cancelled) setRelations(all);
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [character.id]);

  if (error) return <p className="game-empty">{error}</p>;
  if (!relations) return <p className="game-empty">Chargement des liens…</p>;

  const byId = Object.fromEntries(characters.map((c) => [c.id, c]));
  const isMe = (kind, id) => (kind || 'character') === 'character' && id === character.id;
  const mine = relations.filter((r) => isMe(r.fromKind, r.fromId) || isMe(r.toKind, r.toId));

  function colorFor(type) {
    const found = relationTypes.find((t) => t.name.toLowerCase() === (type || '').toLowerCase());
    return found ? found.color : 'var(--text-dim)';
  }

  function endpoint(kind, id) {
    if ((kind || 'character') === 'affectation') return { label: id, avatar: null, place: true };
    const c = byId[id];
    return { label: c ? c.name : 'Fiche inconnue', avatar: c && c.avatar, id: c && c.id };
  }

  if (!mine.length) {
    return <p className="game-empty">{character.name} n'a encore aucun lien. Ajoute-en depuis l'onglet Liens.</p>;
  }

  // Regroupés par type de lien, comme la légende du graphique.
  const groups = {};
  for (const r of mine) {
    const key = relationLabel(r);
    (groups[key] = groups[key] || []).push(r);
  }

  return (
    <div className="char-relations">
      {Object.entries(groups).map(([label, rels]) => (
        <div key={label} className="char-rel-group">
          <div className="char-rel-type" style={{ color: colorFor(rels[0].type), borderColor: colorFor(rels[0].type) }}>
            {label} <em>{rels.length}</em>
          </div>
          {rels.map((r) => {
            const outgoing = isMe(r.fromKind, r.fromId);
            const other = outgoing ? endpoint(r.toKind, r.toId) : endpoint(r.fromKind, r.fromId);
            return (
              <button
                key={r.id}
                type="button"
                className="char-rel-row"
                disabled={!other.id}
                onClick={() => other.id && onOpenCharacter && onOpenCharacter(other.id)}
                title={other.id ? `Ouvrir la fiche de ${other.label}` : ''}
              >
                <span className="char-rel-dir" style={{ color: colorFor(r.type) }}>
                  {outgoing ? '→' : '←'}
                </span>
                <span className="char-rel-avatar">
                  {other.avatar ? <img src={other.avatar} alt="" /> : <span>{other.place ? '⌂' : other.label.slice(0, 1)}</span>}
                </span>
                <span className="char-rel-name">{other.label}</span>
                <span className="char-rel-hint">
                  {outgoing ? `${character.name} → ${label} → ${other.label}` : `${other.label} → ${label} → ${character.name}`}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Équipement

export const EQUIP_FIELDS = [
  { key: 'ca', label: 'CA', title: "Classe d'armure" },
  { key: 'saves', label: 'JdS', title: 'Tous les jets de sauvegarde' },
  { key: 'skills', label: 'Comp.', title: 'Toutes les compétences' },
  { key: 'initiative', label: 'Init.', title: 'Initiative' },
  { key: 'spell', label: 'Sorts', title: 'Attaque et DD des sorts' }
];

function newItem() {
  return { id: Math.random().toString(36).slice(2, 10), name: '', equipped: true, note: '', ca: 0, saves: 0, skills: 0, initiative: 0, spell: 0 };
}

function bonusText(item) {
  return EQUIP_FIELDS.filter((f) => item[f.key])
    .map((f) => `${signed(item[f.key])} ${f.title.charAt(0).toLowerCase()}${f.title.slice(1)}`)
    .join(', ');
}

export function CharacterEquipment({ character, readOnly, onChange, showToast }) {
  const items = character.equipment || [];
  const [editing, setEditing] = useState(null); // objet en cours d'édition (nouveau ou existant)
  const [confirm, setConfirm] = useState(null);

  async function save(next) {
    try {
      const updated = await api.updateEquipment(character.id, next);
      onChange(updated);
      return true;
    } catch (e) {
      showToast(e.message);
      return false;
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (!editing.name.trim()) {
      showToast("Donne un nom à l'objet.");
      return;
    }
    const exists = items.some((i) => i.id === editing.id);
    const next = exists ? items.map((i) => (i.id === editing.id ? editing : i)) : [...items, editing];
    if (await save(next)) setEditing(null);
  }

  const totals = Object.fromEntries(
    EQUIP_FIELDS.map((f) => [f.key, items.filter((i) => i.equipped).reduce((sum, i) => sum + (i[f.key] || 0), 0)])
  );
  const activeTotals = EQUIP_FIELDS.filter((f) => totals[f.key]);

  return (
    <div className="equipment">
      {activeTotals.length > 0 && (
        <div className="equip-totals">
          Bonus des objets équipés :{' '}
          {activeTotals.map((f) => (
            <span key={f.key} className="stat-chip" title={f.title}>
              {f.title} {signed(totals[f.key])}
            </span>
          ))}
        </div>
      )}

      {items.length === 0 && !editing && <p className="game-empty">Aucun objet pour l'instant.</p>}

      <div className="equip-list">
        {items.map((item) =>
          editing && editing.id === item.id ? null : (
            <div key={item.id} className={`equip-item ${item.equipped ? 'on' : ''}`}>
              <label className="equip-check" title={item.equipped ? 'Équipé : ses bonus comptent' : 'Non équipé : ses bonus ne comptent pas'}>
                <input
                  type="checkbox"
                  checked={item.equipped}
                  disabled={readOnly}
                  onChange={(e) => save(items.map((i) => (i.id === item.id ? { ...i, equipped: e.target.checked } : i)))}
                />
                {item.equipped ? 'Équipé' : 'Rangé'}
              </label>
              <div className="equip-main">
                <div className="equip-name">{item.name}</div>
                {bonusText(item) && <div className="equip-bonus">{bonusText(item)}</div>}
                {item.note && <div className="equip-note">{item.note}</div>}
              </div>
              {!readOnly && (
                <div className="equip-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...item })}>
                    Modifier
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm(item)}>
                    ✕
                  </button>
                </div>
              )}
            </div>
          )
        )}
      </div>

      {editing ? (
        <form className="equip-form" onSubmit={submit}>
          <div className="field">
            <label>Nom de l'objet</label>
            <input type="text" value={editing.name} maxLength={80} autoFocus onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="ex. Cape de protection" />
          </div>
          <div className="equip-bonus-grid">
            {EQUIP_FIELDS.map((f) => (
              <label key={f.key} className="equip-bonus-field" title={f.title}>
                <span>{f.title}</span>
                <input
                  type="number"
                  min="-10"
                  max="10"
                  value={editing[f.key]}
                  onChange={(e) => setEditing({ ...editing, [f.key]: Math.max(-10, Math.min(10, parseInt(e.target.value, 10) || 0)) })}
                />
              </label>
            ))}
          </div>
          <div className="field">
            <label>Note (facultatif)</label>
            <input type="text" value={editing.note} maxLength={200} onChange={(e) => setEditing({ ...editing, note: e.target.value })} placeholder="ex. Harmonisation requise" />
          </div>
          <label className="equip-check">
            <input type="checkbox" checked={editing.equipped} onChange={(e) => setEditing({ ...editing, equipped: e.target.checked })} />
            Équipé
          </label>
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              Annuler
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              Enregistrer l'objet
            </button>
          </div>
        </form>
      ) : (
        !readOnly && (
          <button type="button" className="btn btn-sm" onClick={() => setEditing(newItem())}>
            + Ajouter un objet
          </button>
        )
      )}

      {confirm && (
        <ConfirmModal
          message={`Retirer « ${confirm.name} » de l'équipement ?`}
          onConfirm={async () => {
            await save(items.filter((i) => i.id !== confirm.id));
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Médias

const MEDIA_MAX_SIDE = 2400;

async function prepareMedia(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error(`« ${file.name} » n'est pas une image lisible.`));
      i.src = url;
    });
    const k = Math.min(1, MEDIA_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    let dataUrl = canvas.toDataURL('image/webp', 0.88);
    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/png');
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function CharacterMedia({ character, readOnly, onChange, showToast }) {
  const [media, setMedia] = useState(null);
  const [uploading, setUploading] = useState(0);
  const [viewing, setViewing] = useState(null);
  const [cropSrc, setCropSrc] = useState(null);
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getMedia(character.id)
      .then((list) => !cancelled && setMedia(list))
      .catch((e) => showToast(e.message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.id]);

  async function handleFiles(e) {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const dataUrl = await prepareMedia(file);
        const added = await api.addMedia(character.id, dataUrl);
        setMedia((list) => [...(list || []), added]);
      } catch (err) {
        showToast(err.message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function handleDelete(m) {
    try {
      await api.deleteMedia(character.id, m.id);
      setMedia((list) => list.filter((x) => x.id !== m.id));
      setConfirm(null);
      setViewing(null);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function openCropper(m) {
    // Le recadrage travaille sur une image locale (data URL) pour pouvoir exporter le résultat.
    try {
      const blob = await fetch(api.mediaUrl(m.id), { credentials: 'include' }).then((r) => r.blob());
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
      setCropSrc(dataUrl);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function applyAvatar(dataUrl) {
    try {
      const updated = await api.updateAvatar(character.id, dataUrl);
      onChange(updated);
      setCropSrc(null);
      setViewing(null);
      showToast('Photo de profil mise à jour.');
    } catch (err) {
      showToast(err.message);
    }
  }

  if (!media) return <p className="game-empty">Chargement des images…</p>;

  return (
    <div className="media">
      {!readOnly && (
        <label className="btn btn-sm media-add">
          {uploading ? `Import… (${uploading})` : '+ Ajouter des images'}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={handleFiles} disabled={uploading > 0} />
        </label>
      )}
      {media.length === 0 && <p className="game-empty">Aucune image pour {character.name}.</p>}
      <div className="media-grid">
        {media.map((m) => (
          <button key={m.id} type="button" className="media-thumb" onClick={() => setViewing(m)} title={`Ajoutée par ${m.createdBy || '?'}`}>
            <img src={api.mediaUrl(m.id)} alt="" loading="lazy" />
          </button>
        ))}
      </div>

      {viewing && (
        <div className="overlay media-viewer" onClick={() => setViewing(null)}>
          <div className="media-viewer-box" onClick={(e) => e.stopPropagation()}>
            <img src={api.mediaUrl(viewing.id)} alt="" />
            <div className="media-viewer-actions">
              <span className="media-viewer-meta">
                Ajoutée par {viewing.createdBy || '?'} le{' '}
                {new Date(viewing.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
              </span>
              <span className="spacer" />
              {!readOnly && (
                <>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => openCropper(viewing)}>
                    Utiliser comme photo de profil
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm(viewing)}>
                    Supprimer
                  </button>
                </>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setViewing(null)}>
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {cropSrc && <AvatarCropper imageSrc={cropSrc} onCancel={() => setCropSrc(null)} onSave={applyAvatar} />}

      {confirm && (
        <ConfirmModal message="Supprimer cette image ? Ce n'est pas réversible." onConfirm={() => handleDelete(confirm)} onCancel={() => setConfirm(null)} />
      )}
    </div>
  );
}
