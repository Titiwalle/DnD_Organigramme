import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';

const MIN_SCALE = 0.05;
const MAX_SCALE = 6;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Grand canevas qu'on déplace (glisser le fond) et qu'on zoome (molette, pincement, boutons).
 * Le contenu est dessiné en « unités de scène » : 1 unité = 1 px à 100 %.
 * `children(scale)` reçoit l'échelle courante (utile pour convertir un déplacement de souris).
 */
const SceneViewport = forwardRef(function SceneViewport({ width, height, bounds, background, fitKey, onBackgroundPointerDown, children }, ref) {
  const boxRef = useRef(null);
  const [cam, setCam] = useState({ x: 0, y: 0, s: 0.4 });
  const camRef = useRef(cam);
  camRef.current = cam;
  const pointers = useRef(new Map());
  const gesture = useRef(null);

  function fit() {
    const box = boxRef.current;
    const b = bounds || { x: 0, y: 0, w: width, h: height };
    if (!box || !b.w || !b.h) return;
    const { clientWidth: vw, clientHeight: vh } = box;
    const s = clamp(Math.min(vw / b.w, vh / b.h) * 0.94, MIN_SCALE, MAX_SCALE);
    setCam({ s, x: (vw - b.w * s) / 2 - b.x * s, y: (vh - b.h * s) / 2 - b.y * s });
  }

  function zoomAt(factor, mx, my) {
    setCam((c) => {
      const s = clamp(c.s * factor, MIN_SCALE, MAX_SCALE);
      const k = s / c.s;
      return { s, x: mx - (mx - c.x) * k, y: my - (my - c.y) * k };
    });
  }

  function zoomCenter(factor) {
    const box = boxRef.current;
    if (box) zoomAt(factor, box.clientWidth / 2, box.clientHeight / 2);
  }

  useImperativeHandle(ref, () => ({
    fit,
    /** Centre de la vue, en unités de scène (pour poser un nouvel élément là où l'on regarde). */
    center() {
      const box = boxRef.current;
      const c = camRef.current;
      if (!box) return { x: width / 2, y: height / 2 };
      return { x: (box.clientWidth / 2 - c.x) / c.s, y: (box.clientHeight / 2 - c.y) / c.s };
    }
  }));

  useEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    function onWheel(e) {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    }
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, []);

  function localPoint(e) {
    const r = boxRef.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function startGesture() {
    const pts = [...pointers.current.values()];
    const c = camRef.current;
    if (pts.length === 1) {
      gesture.current = { type: 'pan', start: pts[0], cam: c };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      gesture.current = {
        type: 'pinch',
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        cam: c
      };
    }
  }

  function handlePointerDown(e) {
    // Clic gauche, clic droit ou molette enfoncée : tous déplacent la carte.
    if (e.pointerType === 'mouse' && e.button > 2) return;
    if (onBackgroundPointerDown) onBackgroundPointerDown(e);
    try {
      boxRef.current.setPointerCapture(e.pointerId);
    } catch (err) {
      // pointeur déjà relâché : pas de capture, le geste continue quand même
    }
    pointers.current.set(e.pointerId, localPoint(e));
    startGesture();
  }

  function handlePointerMove(e) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, localPoint(e));
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (g.type === 'pan' && pts.length === 1) {
      setCam({ ...g.cam, x: g.cam.x + pts[0].x - g.start.x, y: g.cam.y + pts[0].y - g.start.y });
    } else if (g.type === 'pinch' && pts.length >= 2) {
      const [a, b] = pts;
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const s = clamp(g.cam.s * (dist / g.dist), MIN_SCALE, MAX_SCALE);
      const k = s / g.cam.s;
      setCam({ s, x: mid.x - (g.mid.x - g.cam.x) * k, y: mid.y - (g.mid.y - g.cam.y) * k });
    }
  }

  function handlePointerUp(e) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size) startGesture();
    else gesture.current = null;
  }

  return (
    <div
      ref={boxRef}
      className="scene-viewport"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="scene-world"
        style={{
          width,
          height,
          background: background || '#15130f',
          transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})`
        }}
      >
        {children(cam.s)}
      </div>
      <div className="scene-zoom" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => zoomCenter(1 / 1.25)} aria-label="Dézoomer">−</button>
        <span>{Math.round(cam.s * 100)}%</span>
        <button type="button" onClick={() => zoomCenter(1.25)} aria-label="Zoomer">+</button>
        <button type="button" className="scene-recenter" onClick={fit} title="Recadrer la vue sur toute la scène">
          ⌖ Recentrer
        </button>
      </div>
    </div>
  );
});

export default SceneViewport;

/** Pion rond d'un personnage du registre (avatar, sinon initiales). */
export function Token({ token, character, scale, selected, hidden, current, onPointerDown }) {
  const size = token.size;
  const name = character ? character.name : 'Inconnu';
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
  return (
    <div
      className={`scene-token ${selected ? 'selected' : ''} ${onPointerDown ? 'editable' : ''} ${hidden ? 'layer-hidden' : ''} faction-${token.faction || 'ally'} ${token.dead ? 'dead' : ''} ${current ? 'current' : ''}`}
      style={{ left: token.x - size / 2, top: token.y - size / 2, width: size, height: size }}
      onPointerDown={onPointerDown}
      title={name}
    >
      <div className="scene-token-disc" style={{ borderWidth: Math.max(2, size * 0.045), fontSize: size * 0.36 }}>
        {character && character.avatar ? <img src={character.avatar} alt="" draggable={false} /> : <span>{initials || '?'}</span>}
      </div>
      <div className="scene-token-name" style={{ fontSize: Math.max(12, size * 0.18) }}>
        {name}
      </div>
    </div>
  );
}

export function imageUrl(imageId) {
  return `/api/game/images/${imageId}`;
}
