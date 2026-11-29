import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import ConfirmModal from './ConfirmModal.jsx';
import SceneViewport, { Token, imageUrl } from './SceneViewport.jsx';
import InitiativeTracker, { currentTurnId, nextTurn } from './InitiativeTracker.jsx';
import SceneDrawing from './SceneDrawing.jsx';
import { sceneBounds, clampToBounds, GridLayer, FogLayer, allCells, DEFAULT_CELL } from './SceneLayers.jsx';

const POLL_MS = 3000;
const SAVE_DELAY_MS = 450;
const HP_DELAY_MS = 500;
const MAX_SIDE = 4096;

export const FACTIONS = {
  ally: { label: 'Allié', next: 'enemy' },
  enemy: { label: 'Ennemi', next: 'npc' },
  npc: { label: 'PNJ', next: 'ally' }
};

// Pions copiés (Ctrl+C), gardés en mémoire pour les coller dans n'importe quelle scène (Ctrl+V).
let tokenClipboard = [];

function isTyping(target) {
  const tag = target && target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable);
}

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

/** Réduit l'image (4096 px max) et la ré-encode en WebP avant l'envoi. */
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error(`« ${file.name} » n'est pas une image lisible.`));
      i.src = url;
    });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    let dataUrl = canvas.toDataURL('image/webp', 0.88);
    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/png');
    return { dataUrl, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Glisser un élément de la scène : convertit le mouvement de la souris en unités de scène. */
function startDrag(e, scale, onMove, onEnd) {
  e.stopPropagation();
  e.preventDefault();
  const sx = e.clientX;
  const sy = e.clientY;
  function move(ev) {
    onMove((ev.clientX - sx) / scale, (ev.clientY - sy) / scale, ev);
  }
  function up() {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (onEnd) onEnd();
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

function fogCellSize(scene) {
  const fog = scene.fog;
  if (fog && fog.cells && fog.cells.length && fog.size) return fog.size;
  return (scene.grid && scene.grid.size) || DEFAULT_CELL;
}

function SceneContent({ scene, charactersById, scale, editor, drawing, viewer }) {
  const images = scene.images || [];
  const tokens = scene.tokens || [];
  const bounds = sceneBounds(scene);
  return (
    <>
      {images.map((im) => (
        <div
          key={im.id}
          className={`scene-image ${editor?.imagesEditable ? 'editable' : ''} ${editor?.selection.includes(im.id) ? 'selected' : ''} ${im.hidden ? 'layer-hidden' : ''}`}
          style={{ left: im.x, top: im.y, width: im.w, height: im.h, outlineWidth: 2 / scale }}
          onPointerDown={editor?.imagesEditable ? (e) => editor.onImagePointerDown(e, im) : undefined}
        >
          <img src={imageUrl(im.imageId)} alt="" draggable={false} />
          {editor?.imagesEditable && editor.selection.length === 1 && editor.selection[0] === im.id && (
            <span
              className="scene-resize"
              style={{ width: 16 / scale, height: 16 / scale, right: -8 / scale, bottom: -8 / scale }}
              onPointerDown={(e) => editor.onResizePointerDown(e, im)}
            />
          )}
        </div>
      ))}
      <GridLayer grid={scene.grid} bounds={bounds} scale={scale} />
      {tokens.map((t) => (
        <Token
          key={t.id}
          token={t}
          character={charactersById[t.characterId]}
          scale={scale}
          selected={!!editor?.selection.includes(t.id)}
          hidden={t.hidden}
          current={t.id === (editor ? currentTurnId(scene) : scene.turnId)}
          onPointerDown={editor?.tokensEditable ? (e) => editor.onTokenPointerDown(e, t) : undefined}
        />
      ))}
      <FogLayer
        fog={scene.fog}
        cellSize={fogCellSize(scene)}
        bounds={bounds}
        viewer={!!viewer}
        editing={!!editor?.fogEditing}
        brush={editor?.fogBrush}
        onPaint={editor?.onFogPaint}
        onPaintEnd={editor?.onFogPaintEnd}
      />
      <SceneDrawing strokes={scene.strokes} bounds={bounds} scale={scale} drawing={drawing} />
    </>
  );
}

function useHpSender(showToast) {
  const timers = useRef({});
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);
  return (sceneId, tokenId, hp) => {
    clearTimeout(timers.current[tokenId]);
    timers.current[tokenId] = setTimeout(() => {
      api.setTokenHp(sceneId, tokenId, hp).catch((e) => showToast(e.message));
    }, HP_DELAY_MS);
  };
}

// ---------------------------------------------------------------- vue des joueurs

function PlayerView({ user, charactersById, showToast }) {
  const [scene, setScene] = useState(undefined);
  const [drawMode, setDrawMode] = useState(false);
  const versionRef = useRef(null);
  const sendHp = useHpSender(showToast);

  useEffect(() => {
    let stop = false;
    let timer = null;
    async function poll() {
      if (!document.hidden) {
        try {
          const res = await api.getActiveScene(versionRef.current);
          if (!stop && !res.unchanged) {
            versionRef.current = res.version;
            setScene(res.scene);
          }
        } catch (e) {
          // réseau coupé : on réessaie au prochain tour
        }
      }
      if (!stop) timer = setTimeout(poll, POLL_MS);
    }
    poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);

  const currentToken = scene ? scene.tokens.find((t) => t.id === scene.turnId) : null;
  const myTurn = !!(currentToken && user.characterId && currentToken.characterId === user.characterId);
  const myStrokes = scene ? (scene.strokes || []).filter((s) => s.username === user.username).length : 0;

  useEffect(() => {
    if (!myTurn) setDrawMode(false);
  }, [myTurn]);

  async function handleStroke(stroke) {
    setScene((s) => ({ ...s, strokes: [...(s.strokes || []), { ...stroke, username: user.username }] }));
    try {
      await api.addStroke(stroke.points, stroke.width);
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleClear() {
    setScene((s) => ({ ...s, strokes: (s.strokes || []).filter((x) => x.username !== user.username) }));
    try {
      await api.clearMyStrokes();
    } catch (e) {
      showToast(e.message);
    }
  }

  function handleHp(tokenId, hp) {
    setScene((s) => ({ ...s, hp: { ...(s.hp || {}), [tokenId]: hp } }));
    sendHp(scene.id, tokenId, hp);
  }

  const actorsById = useMemo(() => ({ ...charactersById, ...((scene && scene.enemies) || {}) }), [charactersById, scene]);

  if (scene === undefined) return <p className="game-empty">Chargement…</p>;
  if (!scene) {
    return (
      <div className="empty-state">
        <h3>Aucune scène pour l'instant</h3>
        <p>Le Maître MJ n'affiche rien en ce moment. La carte apparaîtra ici dès qu'il la montrera.</p>
      </div>
    );
  }
  return (
    <div className="game-player">
      <div className="game-player-bar">
        <div className="game-player-title">{scene.name}</div>
        {myTurn && (
          <>
            <span className="my-turn" style={{ '--me': user.color || '#e6c458' }}>
              À toi de jouer !
            </span>
            <button
              type="button"
              className={`btn btn-sm ${drawMode ? 'btn-locked' : 'btn-primary'}`}
              onClick={() => setDrawMode((d) => !d)}
              aria-pressed={drawMode}
            >
              {drawMode ? '✏️ Dessin activé' : '✏️ Dessiner'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleClear} disabled={!myStrokes}>
              🧽 Effacer mon dessin
            </button>
          </>
        )}
      </div>
      {drawMode && (
        <p className="game-hint">
          Clic gauche pour dessiner, clic droit maintenu pour déplacer la carte, molette pour zoomer. Ton dessin disparaît quand le MJ passe
          au tour suivant.
        </p>
      )}
      <SceneViewport width={scene.width} height={scene.height} bounds={sceneBounds(scene)} background={scene.background} fitKey={scene.id}>
        {(scale) => (
          <SceneContent
            scene={scene}
            viewer
            charactersById={actorsById}
            scale={scale}
            drawing={drawMode ? { color: user.color || '#e6c458', onStroke: handleStroke } : null}
          />
        )}
      </SceneViewport>
      <InitiativeTracker
        scene={scene}
        charactersById={actorsById}
        readOnly
        currentId={scene.turnId}
        canEditHp={(t) => !!user.characterId && t.characterId === user.characterId}
        onSetHp={handleHp}
      />
    </div>
  );
}

// ---------------------------------------------------------------- éditeur du Maître MJ

function SceneEditor({ sceneId, characters, enemies, charactersById, isActive, layersSlot, initiativeSlot, onSaved, onSetActive, onDelete, showToast }) {
  const [scene, setScene] = useState(null);
  const [selection, setSelection] = useState([]);
  const [uploading, setUploading] = useState(0);
  const [pickId, setPickId] = useState('');
  const [pickKind, setPickKind] = useState('character');
  const [newTokenSize, setNewTokenSize] = useState(90);
  const [fogEditing, setFogEditing] = useState(false);
  const [fogBrush, setFogBrush] = useState(1);
  const sceneRef = useRef(null);
  const timerRef = useRef(null);
  const chainRef = useRef(Promise.resolve());
  const viewRef = useRef(null);
  const fileRef = useRef(null);
  const keyHandlerRef = useRef(null);
  const liveVersionRef = useRef(null);
  const sendHp = useHpSender(showToast);

  // Les joueurs changent leurs PV et dessinent : on récupère ça toutes les 3 s.
  useEffect(() => {
    let stop = false;
    let timer = null;
    liveVersionRef.current = null;
    async function poll() {
      if (!document.hidden && sceneRef.current && sceneRef.current.id === sceneId) {
        try {
          const res = await api.getSceneLive(sceneId, liveVersionRef.current);
          if (!stop && !res.unchanged && sceneRef.current && sceneRef.current.id === sceneId) {
            liveVersionRef.current = res.version;
            const next = { ...sceneRef.current, hp: res.hp, strokes: res.strokes };
            sceneRef.current = next;
            setScene(next);
          }
        } catch (e) {
          // on réessaie au prochain tour
        }
      }
      if (!stop) timer = setTimeout(poll, POLL_MS);
    }
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [sceneId]);
  const pasteCountRef = useRef(0);

  useEffect(() => {
    function onKey(e) {
      if (keyHandlerRef.current) keyHandlerRef.current(e);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setScene(null);
    setSelection([]);
    api
      .getScene(sceneId)
      .then((s) => {
        if (cancelled) return;
        sceneRef.current = s;
        setScene(s);
      })
      .catch((e) => showToast(e.message));
    return () => {
      cancelled = true;
      // On quitte la scène : on enregistre tout de suite ce qui attendait.
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        enqueueSave(false);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId]);

  function payload(includeLayout) {
    const s = sceneRef.current;
    const body = {
      name: s.name,
      locked: s.locked,
      tokens: s.tokens,
      images: s.images,
      initiative: s.initiative || [],
      turnId: currentTurnId(s),
      round: s.round || 1,
      roundStartId: s.roundStartId || null,
      initiativeLocked: !!s.initiativeLocked,
      grid: s.grid || { enabled: false, size: DEFAULT_CELL, opacity: 0.35 },
      fog: s.fog || { size: DEFAULT_CELL, cells: [] }
    };
    if (includeLayout) Object.assign(body, { width: s.width, height: s.height, background: s.background });
    return body;
  }

  function enqueueSave(includeLayout) {
    if (!sceneRef.current) return chainRef.current;
    const id = sceneRef.current.id;
    const body = payload(includeLayout ?? !sceneRef.current.locked);
    chainRef.current = chainRef.current
      .then(() => api.updateScene(id, body))
      .then((saved) => onSaved(saved))
      .catch((e) => showToast(e.message));
    return chainRef.current;
  }

  function scheduleSave() {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      enqueueSave();
    }, SAVE_DELAY_MS);
  }

  function update(fn, save = true) {
    const next = fn(sceneRef.current);
    sceneRef.current = next;
    setScene(next);
    if (save) scheduleSave();
  }

  function saveNow(includeLayout) {
    clearTimeout(timerRef.current);
    timerRef.current = null;
    return enqueueSave(includeLayout);
  }

  if (!scene) return <div className="game-editor"><p className="game-empty">Chargement de la scène…</p></div>;

  const locked = scene.locked;
  const selectedImage = !locked && selection.length === 1 && scene.images.find((i) => i.id === selection[0]);
  const selectedTokens = locked ? scene.tokens.filter((t) => selection.includes(t.id)) : [];

  function select(id, additive) {
    if (!additive) {
      setSelection([id]);
      return;
    }
    setSelection((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }

  // ---- images (scène déverrouillée)

  async function handleFiles(e) {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const { dataUrl, w, h } = await prepareImage(file);
        const { imageId } = await api.uploadSceneImage(scene.id, dataUrl);
        const s = sceneRef.current;
        const k = Math.min(1, (s.width * 0.6) / w, (s.height * 0.6) / h);
        const c = viewRef.current ? viewRef.current.center() : { x: s.width / 2, y: s.height / 2 };
        const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60);
        const im = { id: newId(), imageId, name, x: c.x - (w * k) / 2, y: c.y - (h * k) / 2, w: w * k, h: h * k, hidden: false };
        update((cur) => ({ ...cur, images: [...cur.images, im] }));
        setSelection([im.id]);
      } catch (err) {
        showToast(err.message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  function patchImage(id, changes, save) {
    update((s) => ({ ...s, images: s.images.map((i) => (i.id === id ? { ...i, ...changes } : i)) }), save);
  }

  function moveImageLayer(id, toFront) {
    update((s) => {
      const im = s.images.find((i) => i.id === id);
      const rest = s.images.filter((i) => i.id !== id);
      return { ...s, images: toFront ? [...rest, im] : [im, ...rest] };
    });
  }

  function removeImage(id) {
    update((s) => ({ ...s, images: s.images.filter((i) => i.id !== id) }));
    setSelection([]);
  }

  function fitSceneToImages() {
    const ims = sceneRef.current.images;
    if (!ims.length) return;
    const minX = Math.min(...ims.map((i) => i.x));
    const minY = Math.min(...ims.map((i) => i.y));
    const maxX = Math.max(...ims.map((i) => i.x + i.w));
    const maxY = Math.max(...ims.map((i) => i.y + i.h));
    update((s) => ({
      ...s,
      width: Math.round(Math.min(10000, Math.max(300, maxX - minX))),
      height: Math.round(Math.min(10000, Math.max(300, maxY - minY))),
      images: s.images.map((i) => ({ ...i, x: i.x - minX, y: i.y - minY }))
    }));
    setTimeout(() => viewRef.current && viewRef.current.fit(), 0);
  }

  // ---- pions (scène verrouillée)

  function addToken() {
    if (!pickId) {
      showToast(pickKind === 'enemy' ? 'Choisis un ennemi.' : 'Choisis un personnage.');
      return;
    }
    const isEnemy = pickKind === 'enemy';
    const s = sceneRef.current;
    const c = viewRef.current ? viewRef.current.center() : { x: s.width / 2, y: s.height / 2 };
    const p = clampToBounds(sceneBounds(s), c.x, c.y);
    const t = {
      id: newId(),
      characterId: pickId,
      x: p.x,
      y: p.y,
      size: newTokenSize,
      hidden: false,
      kind: isEnemy ? 'enemy' : 'character',
      faction: isEnemy ? 'enemy' : 'ally'
    };
    update((cur) => ({ ...cur, tokens: [...cur.tokens, t] }));
    setSelection([t.id]);
  }

  function patchToken(id, changes, save) {
    update((s) => ({ ...s, tokens: s.tokens.map((t) => (t.id === id ? { ...t, ...changes } : t)) }), save);
  }

  function removeTokens(ids) {
    update((s) => ({ ...s, tokens: s.tokens.filter((t) => !ids.includes(t.id)) }));
    setSelection([]);
  }

  function resizeTokens(ids, size) {
    update((s) => ({ ...s, tokens: s.tokens.map((t) => (ids.includes(t.id) ? { ...t, size } : t)) }));
  }

  function cycleFaction(id) {
    update((s) => ({
      ...s,
      tokens: s.tokens.map((t) => (t.id === id ? { ...t, faction: FACTIONS[t.faction || 'ally'].next } : t))
    }));
  }

  function renameImage(id, name) {
    update((s) => ({ ...s, images: s.images.map((i) => (i.id === id ? { ...i, name: name.trim().slice(0, 60) } : i)) }));
  }

  function copyTokens() {
    const toCopy = sceneRef.current.tokens.filter((t) => selection.includes(t.id));
    if (!toCopy.length) return;
    tokenClipboard = toCopy.map((t) => ({ ...t }));
    pasteCountRef.current = 0;
    showToast(`${toCopy.length} personnage${toCopy.length > 1 ? 's' : ''} copié${toCopy.length > 1 ? 's' : ''}.`);
  }

  function pasteTokens() {
    if (!tokenClipboard.length) return;
    if (!sceneRef.current.locked) {
      showToast('Verrouille la scène pour coller des personnages.');
      return;
    }
    pasteCountRef.current += 1;
    const offset = 40 * pasteCountRef.current;
    const b = sceneBounds(sceneRef.current);
    const pasted = tokenClipboard
      .filter((t) => charactersById[t.characterId])
      .map((t) => ({ ...t, id: newId(), ...clampToBounds(b, t.x + offset, t.y + offset) }));
    update((cur) => ({ ...cur, tokens: [...cur.tokens, ...pasted] }));
    setSelection(pasted.map((t) => t.id));
  }

  keyHandlerRef.current = (e) => {
    if (isTyping(e.target) || document.querySelector('.overlay')) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'c' && selectedTokens.length) {
      e.preventDefault();
      copyTokens();
    } else if (mod && key === 'v' && tokenClipboard.length) {
      e.preventDefault();
      pasteTokens();
    } else if (mod && key === 'a' && locked) {
      e.preventDefault();
      setSelection(sceneRef.current.tokens.map((t) => t.id));
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedTokens.length) {
      e.preventDefault();
      removeTokens(selectedTokens.map((t) => t.id));
    } else if (e.key === 'Escape') {
      setSelection([]);
    }
  };

  function toggleImageHidden(id) {
    update((s) => ({ ...s, images: s.images.map((i) => (i.id === id ? { ...i, hidden: !i.hidden } : i)) }));
  }

  function setTokenHp(id, hp) {
    update((s) => ({ ...s, hp: { ...(s.hp || {}), [id]: hp } }), false);
    sendHp(sceneRef.current.id, id, hp);
  }

  async function clearStrokes() {
    update((s) => ({ ...s, strokes: [] }), false);
    try {
      await api.clearAllStrokes(sceneRef.current.id);
    } catch (e) {
      showToast(e.message);
    }
  }

  function goNextTurnClearing() {
    // Le serveur efface les dessins quand le tour change : on fait pareil tout de suite à l'écran.
    update((s) => ({ ...s, ...nextTurn(s), strokes: [] }));
  }

  function patchTokenField(id, changes) {
    update((s) => ({ ...s, tokens: s.tokens.map((t) => (t.id === id ? { ...t, ...changes } : t)) }));
  }

  function toggleTokenDead(id) {
    update((s) => ({ ...s, tokens: s.tokens.map((t) => (t.id === id ? { ...t, dead: !t.dead } : t)) }));
  }

  function reorderInitiative(ids) {
    update((s) => ({ ...s, initiative: ids }));
  }

  function goNextTurn() {
    update((s) => ({ ...s, ...nextTurn(s) }));
  }

  function toggleInitiativeLock() {
    update((s) => ({ ...s, initiativeLocked: !s.initiativeLocked }));
  }

  function patchGrid(changes) {
    update((s) => ({ ...s, grid: { enabled: false, size: DEFAULT_CELL, opacity: 0.35, ...(s.grid || {}), ...changes } }));
  }

  function setFog(cells, size) {
    update((s) => ({ ...s, fog: { size: size || fogCellSize(s), cells } }), false);
  }

  function coverAllFog() {
    const s = sceneRef.current;
    const size = (s.grid && s.grid.size) || DEFAULT_CELL;
    update((cur) => ({ ...cur, fog: { size, cells: allCells(sceneBounds(cur), size) } }));
  }

  function clearFog() {
    update((s) => ({ ...s, fog: { size: (s.grid && s.grid.size) || DEFAULT_CELL, cells: [] } }));
  }

  function toggleTokenHidden(id) {
    update((s) => ({ ...s, tokens: s.tokens.map((t) => (t.id === id ? { ...t, hidden: !t.hidden } : t)) }));
  }

  function setGroupHidden(group, hidden) {
    update((s) => ({ ...s, [group]: s[group].map((x) => ({ ...x, hidden })) }));
  }

  async function toggleLock() {
    const nextLocked = !locked;
    update((s) => ({ ...s, locked: nextLocked }), false);
    setSelection([]);
    await saveNow(true);
    showToast(nextLocked ? 'Scène verrouillée : place maintenant les personnages.' : 'Scène déverrouillée : tu peux retoucher les images.');
  }

  async function handleShow() {
    await saveNow();
    onSetActive(isActive ? null : scene.id);
  }

  const editor = {
    selection,
    imagesEditable: !locked && !fogEditing,
    tokensEditable: locked && !fogEditing,
    fogEditing,
    fogBrush,
    onFogPaint: setFog,
    onFogPaintEnd: scheduleSave,
    onImagePointerDown(e, im) {
      if (e.button !== 0) return; // clic droit : déplacer la carte
      setSelection([im.id]);
      startDrag(
        e,
        viewScale.current,
        (dx, dy) => patchImage(im.id, { x: im.x + dx, y: im.y + dy }, false),
        scheduleSave
      );
    },
    onResizePointerDown(e, im) {
      if (e.button !== 0) return;
      const ratio = im.h / im.w;
      startDrag(
        e,
        viewScale.current,
        (dx) => {
          const w = Math.max(20, im.w + dx);
          patchImage(im.id, { w, h: w * ratio }, false);
        },
        scheduleSave
      );
    },
    onTokenPointerDown(e, t) {
      if (e.button !== 0) return; // clic droit : déplacer la carte
      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation();
        select(t.id, true);
        return;
      }
      // Glisser un pion déjà sélectionné déplace toute la sélection.
      const ids = selection.includes(t.id) ? selection : [t.id];
      if (!selection.includes(t.id)) setSelection([t.id]);
      const s = sceneRef.current;
      const b = sceneBounds(s);
      const start = Object.fromEntries(s.tokens.filter((x) => ids.includes(x.id)).map((x) => [x.id, { x: x.x, y: x.y }]));
      startDrag(
        e,
        viewScale.current,
        (dx, dy) =>
          update(
            (cur) => ({
              ...cur,
              tokens: cur.tokens.map((x) =>
                start[x.id]
                  ? { ...x, ...clampToBounds(b, start[x.id].x + dx, start[x.id].y + dy) }
                  : x
              )
            }),
            false
          ),
        scheduleSave
      );
    }
  };

  const layers =
    layersSlot &&
    createPortal(
      <LayersPanel
        scene={scene}
        charactersById={charactersById}
        selection={selection}
        onSelect={select}
        onRenameImage={renameImage}
        onCycleFaction={cycleFaction}
        onToggleImage={toggleImageHidden}
        onToggleToken={toggleTokenHidden}
        onToggleGroup={setGroupHidden}
      />,
      layersSlot
    );

  return (
    <div className="game-editor">
      {layers}
      <div className="game-editor-bar">
        <input
          className="game-scene-name"
          value={scene.name}
          maxLength={80}
          onChange={(e) => update((s) => ({ ...s, name: e.target.value }))}
          aria-label="Nom de la scène"
        />
        <span className={`badge ${locked ? 'badge-principal' : 'badge-secondaire'}`}>{locked ? 'Verrouillée' : 'En préparation'}</span>
        {isActive && <span className="badge badge-mj">Affichée aux joueurs</span>}
        <span className="spacer" />
        {(scene.strokes || []).length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearStrokes} title="Effacer les dessins des joueurs">
            🧽 Effacer les dessins
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={toggleLock}>
          {locked ? '🔓 Déverrouiller' : '🔒 Verrouiller la scène'}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${isActive ? '' : 'btn-primary'}`}
          onClick={handleShow}
          disabled={!locked && !isActive}
          title={locked ? '' : "Verrouille la scène avant de l'afficher"}
        >
          {isActive ? 'Ne plus afficher' : 'Afficher aux joueurs'}
        </button>
        <button type="button" className="btn btn-danger btn-sm" onClick={onDelete}>
          Supprimer
        </button>
      </div>

      {!locked ? (
        <div className="game-tools">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => fileRef.current.click()} disabled={uploading > 0}>
            {uploading > 0 ? `Import… (${uploading})` : '+ Importer des images'}
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={handleFiles} />
          <label className="game-field">
            Largeur
            <input
              type="number"
              min="300"
              max="10000"
              step="100"
              value={scene.width}
              onChange={(e) => update((s) => ({ ...s, width: Number(e.target.value) || s.width }))}
              onBlur={(e) => update((s) => ({ ...s, width: Math.min(10000, Math.max(300, Number(e.target.value) || 300)) }))}
            />
          </label>
          <label className="game-field">
            Hauteur
            <input
              type="number"
              min="300"
              max="10000"
              step="100"
              value={scene.height}
              onChange={(e) => update((s) => ({ ...s, height: Number(e.target.value) || s.height }))}
              onBlur={(e) => update((s) => ({ ...s, height: Math.min(10000, Math.max(300, Number(e.target.value) || 300)) }))}
            />
          </label>
          <label className="game-field">
            Fond
            <input type="color" value={scene.background} onChange={(e) => update((s) => ({ ...s, background: e.target.value }))} className="color-swatch-input" />
          </label>
          <button type="button" className="btn btn-ghost btn-sm" onClick={fitSceneToImages} disabled={!scene.images.length}>
            Adapter la scène aux images
          </button>
          {selectedImage && (
            <span className="game-selection">
              Image :
              <button type="button" className="btn btn-sm" onClick={() => moveImageLayer(selectedImage.id, true)}>
                Premier plan
              </button>
              <button type="button" className="btn btn-sm" onClick={() => moveImageLayer(selectedImage.id, false)}>
                Arrière-plan
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => removeImage(selectedImage.id)}>
                Retirer
              </button>
            </span>
          )}
        </div>
      ) : (
        <div className="game-tools">
          <div className="pick-switch" role="group" aria-label="Type de pion">
            <button
              type="button"
              className={pickKind === 'character' ? 'active' : ''}
              onClick={() => {
                setPickKind('character');
                setPickId('');
              }}
            >
              Compagnons
            </button>
            <button
              type="button"
              className={`enemy ${pickKind === 'enemy' ? 'active' : ''}`}
              onClick={() => {
                setPickKind('enemy');
                setPickId('');
              }}
            >
              Ennemis
            </button>
          </div>
          {pickKind === 'enemy' ? (
            <select value={pickId} onChange={(e) => setPickId(e.target.value)} aria-label="Ennemi à ajouter" className="pick-enemy">
              <option value="">{enemies.length ? 'Choisir un ennemi…' : "Aucun ennemi : crée-en dans l'onglet Ennemis"}</option>
              {enemies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <select value={pickId} onChange={(e) => setPickId(e.target.value)} aria-label="Personnage à ajouter">
              <option value="">Choisir un personnage du registre…</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <label className="game-field">
            Taille
            <input type="range" min="20" max="600" step="5" value={newTokenSize} onChange={(e) => setNewTokenSize(Number(e.target.value))} />
            <span className="game-field-value">{newTokenSize}</span>
          </label>
          <button type="button" className="btn btn-primary btn-sm" onClick={addToken}>
            + Ajouter à la scène
          </button>
        </div>
      )}

      <div className="game-tools game-board-tools">
        <label className="game-check">
          <input type="checkbox" checked={!!(scene.grid && scene.grid.enabled)} onChange={(e) => patchGrid({ enabled: e.target.checked })} />
          Grille
        </label>
        {scene.grid && scene.grid.enabled && (
          <>
            <label className="game-field">
              Case
              <input
                type="range"
                min="20"
                max="300"
                step="5"
                value={(scene.grid || { enabled: false, size: DEFAULT_CELL, opacity: 0.35 }).size}
                onChange={(e) => patchGrid({ size: Number(e.target.value) })}
              />
              <span className="game-field-value">{(scene.grid || { enabled: false, size: DEFAULT_CELL, opacity: 0.35 }).size}</span>
            </label>
            <label className="game-field">
              Opacité
              <input
                type="range"
                min="0.05"
                max="1"
                step="0.05"
                value={(scene.grid || { enabled: false, size: DEFAULT_CELL, opacity: 0.35 }).opacity}
                onChange={(e) => patchGrid({ opacity: Number(e.target.value) })}
              />
            </label>
          </>
        )}
        <span className="game-tools-sep" />
        <button
          type="button"
          className={`btn btn-sm ${fogEditing ? 'btn-locked' : ''}`}
          onClick={() => {
            setFogEditing((f) => !f);
            setSelection([]);
          }}
          aria-pressed={fogEditing}
        >
          {fogEditing ? '🌫 Édition du brouillard : activée' : '🌫 Éditer le brouillard'}
        </button>
        {fogEditing && (
          <>
            <label className="game-field" title="Taille du pinceau, en cases">
              Pinceau
              <input type="range" min="1" max="10" step="1" value={fogBrush} onChange={(e) => setFogBrush(Number(e.target.value))} />
              <span className="game-field-value">
                {fogBrush}×{fogBrush}
              </span>
            </label>
            <button type="button" className="btn btn-ghost btn-sm" onClick={coverAllFog}>
              Tout couvrir
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearFog} disabled={!(scene.fog && scene.fog.cells && scene.fog.cells.length)}>
              Tout dégager
            </button>
          </>
        )}
        {selectedTokens.length > 0 && (
          <span className="game-selection game-selection-inline">
            {selectedTokens.length === 1
              ? charactersById[selectedTokens[0].characterId]?.name || 'Pion'
              : `${selectedTokens.length} pions`}{' '}
            :
            <input
              type="range"
              min="20"
              max="600"
              step="5"
              value={selectedTokens[0].size}
              onChange={(e) => resizeTokens(selectedTokens.map((t) => t.id), Number(e.target.value))}
              aria-label="Taille des pions sélectionnés"
            />
            <span className="game-field-value">{Math.round(selectedTokens[0].size)}</span>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => removeTokens(selectedTokens.map((t) => t.id))}>
              Retirer
            </button>
          </span>
        )}
      </div>

      <p className="game-hint">
        {fogEditing
          ? 'Brouillard : clic gauche (glisser) pour ajouter des cases noires, clic droit pour en retirer, Ctrl + clic gauche (ou molette enfoncée) pour déplacer la carte. Les joueurs ne voient pas les personnages sous le brouillard.'
          : locked
          ? 'Glisse les pions pour les placer. Ctrl+clic pour en sélectionner plusieurs, Ctrl+C / Ctrl+V pour les dupliquer, Suppr pour les retirer. Molette pour zoomer, glisse le fond pour te déplacer.'
          : 'Glisse une image pour la déplacer, tire le coin doré pour la redimensionner. Verrouille la scène quand le décor est prêt.'}
      </p>

      <SceneViewport
        ref={viewRef}
        width={scene.width}
        height={scene.height}
        bounds={sceneBounds(scene)}
        background={scene.background}
        fitKey={scene.id}
        onBackgroundPointerDown={(e) => {
          if (!(e.ctrlKey || e.metaKey)) setSelection([]);
        }}
      >
        {(scale) => {
          viewScale.current = scale;
          return <SceneContent scene={scene} charactersById={charactersById} scale={scale} editor={editor} />;
        }}
      </SceneViewport>

      {initiativeSlot &&
        createPortal(
      <InitiativeTracker
        scene={scene}
        charactersById={charactersById}
        selection={selection}
        onSelect={select}
        onReorder={reorderInitiative}
        onNextTurn={goNextTurnClearing}
        onToggleLock={toggleInitiativeLock}
        onToggleHidden={toggleTokenHidden}
        onToggleDead={toggleTokenDead}
        onSetHp={setTokenHp}
      />,
          initiativeSlot
        )}
    </div>
  );
}

function EyeIcon({ open }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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

function EyeButton({ hidden, label, onClick }) {
  return (
    <button
      type="button"
      className={`layer-eye ${hidden ? 'off' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-pressed={!hidden}
      aria-label={`${hidden ? 'Afficher' : 'Cacher'} ${label}`}
      title={hidden ? 'Caché aux joueurs : cliquer pour afficher' : 'Visible : cliquer pour cacher aux joueurs'}
    >
      <EyeIcon open={!hidden} />
    </button>
  );
}

/** Calques de la scène, à la Photoshop : le plus haut en premier, un œil pour cacher aux joueurs. */
function LayersPanel({ scene, charactersById, selection, onSelect, onRenameImage, onCycleFaction, onToggleImage, onToggleToken, onToggleGroup }) {
  const [renaming, setRenaming] = useState(null);
  const tokens = [...scene.tokens].reverse();
  const images = [...scene.images].reverse();
  const groups = [
    {
      key: 'tokens',
      title: 'Personnages',
      items: tokens.map((t) => {
        const c = charactersById[t.characterId];
        const faction = t.faction || 'ally';
        return {
          id: t.id,
          hidden: t.hidden,
          label: c ? c.name : 'Inconnu',
          faction,
          thumb: c && c.avatar ? <img src={c.avatar} alt="" className="round" /> : <span className="layer-thumb-dot" />,
          toggle: () => onToggleToken(t.id)
        };
      })
    },
    {
      key: 'images',
      title: 'Décors',
      items: images.map((im, i) => ({
        id: im.id,
        hidden: im.hidden,
        label: im.name || `Image ${images.length - i}`,
        renamable: true,
        thumb: <img src={imageUrl(im.imageId)} alt="" />,
        toggle: () => onToggleImage(im.id)
      }))
    }
  ];

  return (
    <div className="game-layers">
      {groups.map((g) => {
        const hiddenCount = g.items.filter((x) => x.hidden).length;
        const allHidden = g.items.length > 0 && hiddenCount === g.items.length;
        return (
          <div key={g.key} className="layer-group">
            <div className="layer-group-head">
              <span>
                {g.title} <em>{g.items.length}</em>
                {hiddenCount > 0 && <em> · {hiddenCount} caché{hiddenCount > 1 ? 's' : ''}</em>}
              </span>
              {g.items.length > 0 && (
                <EyeButton hidden={allHidden} label={`tous les ${g.title.toLowerCase()}`} onClick={() => onToggleGroup(g.key, !allHidden)} />
              )}
            </div>
            {g.items.length === 0 && <div className="layer-empty">{g.key === 'tokens' ? 'Aucun personnage' : 'Aucune image'}</div>}
            {g.items.map((x) => (
              <div
                key={x.id}
                className={`layer-row ${x.hidden ? 'off' : ''} ${selection.includes(x.id) ? 'selected' : ''}`}
                onClick={(e) => onSelect(x.id, e.ctrlKey || e.metaKey)}
              >
                <EyeButton hidden={x.hidden} label={x.label} onClick={x.toggle} />
                {x.faction ? (
                  <button
                    type="button"
                    className={`layer-thumb layer-faction faction-${x.faction}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCycleFaction(x.id);
                    }}
                    title={`${FACTIONS[x.faction].label} : cliquer pour passer à ${FACTIONS[FACTIONS[x.faction].next].label}`}
                    aria-label={`${x.label} : ${FACTIONS[x.faction].label}. Changer de camp`}
                  >
                    {x.thumb}
                  </button>
                ) : (
                  <span className="layer-thumb">{x.thumb}</span>
                )}
                {renaming === x.id ? (
                  <input
                    className="layer-rename"
                    defaultValue={x.label}
                    maxLength={60}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      if (e.target.value.trim()) onRenameImage(x.id, e.target.value);
                      setRenaming(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.target.blur();
                      if (e.key === 'Escape') {
                        e.target.value = x.label;
                        e.target.blur();
                      }
                    }}
                    aria-label="Nom du décor"
                  />
                ) : (
                  <span
                    className="layer-name"
                    title={x.renamable ? `${x.label} (double-clic pour renommer)` : x.label}
                    onDoubleClick={x.renamable ? () => setRenaming(x.id) : undefined}
                  >
                    {x.label}
                  </span>
                )}
                {x.faction && <span className={`layer-faction-tag faction-${x.faction}`}>{FACTIONS[x.faction].label}</span>}
                {x.renamable && renaming !== x.id && (
                  <button
                    type="button"
                    className="layer-edit"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenaming(x.id);
                    }}
                    title="Renommer"
                    aria-label={`Renommer ${x.label}`}
                  >
                    ✎
                  </button>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// L'échelle courante du canevas, lue par les glisser-déposer (hors rendu React).
const viewScale = { current: 1 };

function MjView({ characters, charactersById: registryById, showToast }) {
  const [enemies, setEnemies] = useState([]);
  const [initiativeSlot, setInitiativeSlot] = useState(null);
  const charactersById = useMemo(
    () => ({ ...registryById, ...Object.fromEntries(enemies.map((e) => [e.id, { ...e, kind: 'enemy' }])) }),
    [registryById, enemies]
  );

  useEffect(() => {
    api
      .getEnemies()
      .then(setEnemies)
      .catch(() => setEnemies([]));
  }, []);

  const [scenes, setScenes] = useState(null);
  const [trash, setTrash] = useState([]);
  const [showTrash, setShowTrash] = useState(false);
  const [activeSceneId, setActiveSceneId] = useState(null);
  const [currentId, setCurrentId] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [layersSlot, setLayersSlot] = useState(null);

  function refresh() {
    return api
      .getScenes()
      .then((res) => {
        setScenes(res.scenes);
        setTrash(res.trash || []);
        setActiveSceneId(res.activeSceneId);
        setCurrentId((cur) => cur ?? (res.scenes[0] && res.scenes[0].id) ?? null);
      })
      .catch((e) => showToast(e.message));
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate() {
    try {
      const s = await api.createScene(`Scène ${(scenes?.length || 0) + 1}`);
      await refresh();
      setCurrentId(s.id);
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleSetActive(sceneId) {
    try {
      const res = await api.setActiveScene(sceneId);
      setActiveSceneId(res.activeSceneId);
      showToast(res.activeSceneId ? 'La scène est affichée aux joueurs.' : "Plus aucune scène n'est affichée.");
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleDelete(sceneId) {
    try {
      await api.deleteScene(sceneId);
      setConfirm(null);
      setCurrentId(null);
      await refresh();
      showToast('Scène mise à la corbeille (restaurable pendant 30 jours).');
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleRestore(sceneId) {
    try {
      await api.restoreScene(sceneId);
      await refresh();
      setCurrentId(sceneId);
      showToast('Scène restaurée.');
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handlePurge(sceneId) {
    try {
      await api.purgeScene(sceneId);
      setConfirm(null);
      await refresh();
    } catch (e) {
      showToast(e.message);
    }
  }

  function handleSaved(saved) {
    setScenes((list) =>
      (list || []).map((s) =>
        s.id === saved.id ? { ...s, name: saved.name, locked: saved.locked, images: saved.images.length, tokens: saved.tokens.length } : s
      )
    );
  }

  if (!scenes) return <p className="game-empty">Chargement des scènes…</p>;
  const current = scenes.find((s) => s.id === currentId);

  return (
    <div className="game-mj">
      <aside className="game-scenes">
        <div className="game-scenes-head">
          <h3>Scènes</h3>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleCreate}>
            + Nouvelle
          </button>
        </div>
        {scenes.length === 0 && <p className="game-empty">Aucune scène. Crée la première !</p>}
        {scenes.map((s) => (
          <div key={s.id} className="game-scene-entry">
          <button
            type="button"
            className={`game-scene-item ${s.id === currentId ? 'current' : ''}`}
            onClick={() => setCurrentId(s.id)}
          >
            <span className="game-scene-item-name">
              {s.locked ? '🔒 ' : ''}
              {s.name}
            </span>
            <span className="game-scene-item-meta">
              {s.images} image{s.images > 1 ? 's' : ''} · {s.tokens} pion{s.tokens > 1 ? 's' : ''}
              {s.id === activeSceneId && <b> · affichée</b>}
            </span>
          </button>
          {s.id === currentId && <div className="game-layers-slot" ref={setLayersSlot} />}
          </div>
        ))}
        {trash.length > 0 && (
          <div className="game-trash">
            <button type="button" className="game-trash-toggle" onClick={() => setShowTrash((v) => !v)} aria-expanded={showTrash}>
              🗑 Corbeille ({trash.length}) {showTrash ? '▾' : '▸'}
            </button>
            {showTrash &&
              trash.map((t) => (
                <div key={t.id} className="game-trash-item">
                  <span className="game-trash-name" title={t.name}>
                    {t.name}
                  </span>
                  <span className="game-trash-date">{new Date(t.deletedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
                  <button type="button" className="btn btn-sm" onClick={() => handleRestore(t.id)} title="Restaurer">
                    ↺
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setConfirm({ ...t, purge: true })}
                    title="Supprimer définitivement"
                  >
                    ✕
                  </button>
                </div>
              ))}
          </div>
        )}
      </aside>

      {current ? (
        <SceneEditor
          key={current.id}
          sceneId={current.id}
          characters={characters}
          enemies={enemies}
          charactersById={charactersById}
          isActive={current.id === activeSceneId}
          layersSlot={layersSlot}
          initiativeSlot={initiativeSlot}
          onSaved={handleSaved}
          onSetActive={handleSetActive}
          onDelete={() => setConfirm(current)}
          showToast={showToast}
        />
      ) : (
        <div className="game-editor">
          <div className="empty-state">
            <p>Choisis une scène à gauche ou crée-en une nouvelle.</p>
          </div>
        </div>
      )}

      <div className="game-initiative-slot" ref={setInitiativeSlot} />

      {confirm && (
        <ConfirmModal
          message={
            confirm.purge
              ? `Supprimer définitivement « ${confirm.name} » et ses images ? Ce n'est pas réversible.`
              : `Mettre la scène « ${confirm.name} » à la corbeille ? Tu pourras la restaurer pendant 30 jours.`
          }
          onConfirm={() => (confirm.purge ? handlePurge(confirm.id) : handleDelete(confirm.id))}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

export default function GameView({ user, characters, showToast }) {
  const [mode, setMode] = useState(user.mj ? 'mj' : 'joueur');
  const charactersById = useMemo(() => Object.fromEntries(characters.map((c) => [c.id, c])), [characters]);
  const sortedCharacters = useMemo(
    () => [...characters].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr')),
    [characters]
  );

  useEffect(() => {
    if (!user.mj) setMode('joueur');
  }, [user.mj]);

  return (
    <div className="game">
      {user.mj && (
        <div className="game-mode">
          <button type="button" className={mode === 'mj' ? 'active' : ''} onClick={() => setMode('mj')}>
            Mes scènes
          </button>
          <button type="button" className={mode === 'joueur' ? 'active' : ''} onClick={() => setMode('joueur')}>
            Vue des joueurs
          </button>
        </div>
      )}
      {mode === 'mj' && user.mj ? (
        <MjView characters={sortedCharacters} charactersById={charactersById} showToast={showToast} />
      ) : (
        <PlayerView user={user} charactersById={charactersById} showToast={showToast} />
      )}
    </div>
  );
}
