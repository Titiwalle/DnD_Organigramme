import { useRef, useState } from 'react';

export const DEFAULT_CELL = 70;

/**
 * Zone utile de la scène : le cadre de la scène plus toutes les images, même celles posées
 * en dehors. Les pions, les dessins et le brouillard peuvent aller partout dans cette zone.
 */
export function sceneBounds(scene) {
  let minX = 0;
  let minY = 0;
  let maxX = scene.width;
  let maxY = scene.height;
  for (const im of scene.images || []) {
    minX = Math.min(minX, im.x);
    minY = Math.min(minY, im.y);
    maxX = Math.max(maxX, im.x + im.w);
    maxY = Math.max(maxY, im.y + im.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function clampToBounds(b, x, y) {
  return { x: Math.min(b.x + b.w, Math.max(b.x, x)), y: Math.min(b.y + b.h, Math.max(b.y, y)) };
}

/** Grille carrée calée sur l'origine de la scène, dessinée sur toute la zone utile. */
export function GridLayer({ grid, bounds, scale }) {
  if (!grid || !grid.enabled) return null;
  const size = grid.size || DEFAULT_CELL;
  const id = `grid-${size}`;
  return (
    <svg
      className="scene-grid"
      style={{ left: bounds.x, top: bounds.y }}
      width={bounds.w}
      height={bounds.h}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
      aria-hidden="true"
    >
      <defs>
        <pattern id={id} x="0" y="0" width={size} height={size} patternUnits="userSpaceOnUse">
          <path d={`M ${size} 0 L 0 0 0 ${size}`} fill="none" stroke="#000" strokeWidth={Math.max(1, 2.2 / scale)} opacity="0.55" />
          <path d={`M ${size} 0 L 0 0 0 ${size}`} fill="none" stroke="#fff" strokeWidth={Math.max(0.6, 1 / scale)} />
        </pattern>
      </defs>
      <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} fill={`url(#${id})`} opacity={grid.opacity ?? 0.35} />
    </svg>
  );
}

/** Cases couvertes par un pinceau de `brush` × `brush` cases centré sur le point (x, y). */
function brushCells(x, y, size, brush) {
  const n = Math.max(1, brush || 1);
  const start = -Math.floor((n - 1) / 2);
  const ci = Math.floor(x / size);
  const cj = Math.floor(y / size);
  const keys = [];
  for (let di = start; di < start + n; di++) for (let dj = start; dj < start + n; dj++) keys.push(`${ci + di},${cj + dj}`);
  return keys;
}

/**
 * Brouillard de guerre : des cases noires.
 * - joueurs (`viewer`) : presque opaque, les pions dessous ne leur sont même pas envoyés ;
 * - MJ : semi-transparent, pour continuer à voir la carte ;
 * - édition : clic gauche ajoute, clic droit retire (molette enfoncée pour se déplacer).
 */
export function FogLayer({ fog, cellSize, bounds, viewer, editing, brush = 1, onPaint, onPaintEnd }) {
  const svgRef = useRef(null);
  const paint = useRef(null);
  const [hover, setHover] = useState(null);
  const cells = (fog && fog.cells) || [];
  const size = cellSize || DEFAULT_CELL;
  if (!cells.length && !editing) return null;

  function toScene(e) {
    const r = svgRef.current.getBoundingClientRect();
    return { x: bounds.x + ((e.clientX - r.left) / r.width) * bounds.w, y: bounds.y + ((e.clientY - r.top) / r.height) * bounds.h };
  }

  function apply(p) {
    const st = paint.current;
    // Interpole entre deux positions pour ne pas sauter de case quand on glisse vite.
    const steps = st.last ? Math.ceil(Math.hypot(p.x - st.last.x, p.y - st.last.y) / (size / 3)) : 0;
    let changed = false;
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 1;
      const x = st.last ? st.last.x + (p.x - st.last.x) * t : p.x;
      const y = st.last ? st.last.y + (p.y - st.last.y) * t : p.y;
      for (const key of brushCells(x, y, size, brush)) {
        if (st.add && !st.set.has(key)) {
          st.set.add(key);
          changed = true;
        } else if (!st.add && st.set.has(key)) {
          st.set.delete(key);
          changed = true;
        }
      }
    }
    st.last = p;
    if (changed) onPaint([...st.set], size);
  }

  function handleDown(e) {
    if (!editing) return;
    // Molette enfoncée ou Ctrl + clic gauche : on laisse passer pour déplacer la carte.
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      svgRef.current.setPointerCapture(e.pointerId);
    } catch (err) {
      // pas de capture possible : on peint quand même
    }
    paint.current = { add: e.button !== 2, set: new Set(cells), last: null };
    apply(toScene(e));
  }

  function handleMove(e) {
    const p = toScene(e);
    if (editing) setHover(e.ctrlKey || e.metaKey ? null : p);
    if (paint.current) apply(p);
  }

  function handleUp() {
    if (!paint.current) return;
    paint.current = null;
    onPaintEnd();
  }

  const d = cells
    .map((c) => {
      const [i, j] = c.split(',').map(Number);
      return `M${i * size} ${j * size}h${size}v${size}h${-size}z`;
    })
    .join('');

  return (
    <svg
      ref={svgRef}
      className={`scene-fog ${editing ? 'editing' : ''}`}
      style={{ left: bounds.x, top: bounds.y }}
      width={bounds.w}
      height={bounds.h}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onPointerLeave={() => setHover(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {editing && <rect x={bounds.x} y={bounds.y} width={bounds.w} height={bounds.h} fill="transparent" />}
      <path d={d} fill="#000" opacity={viewer ? 0.86 : 0.55} />
      {!viewer && <path d={d} fill="none" stroke="#9aa4b5" strokeOpacity="0.35" strokeWidth={Math.max(1, size / 60)} strokeDasharray={`${size / 8} ${size / 8}`} />}
      {editing && hover && (() => {
        const n = Math.max(1, brush || 1);
        const start = -Math.floor((n - 1) / 2);
        return (
          <rect
            className="fog-brush"
            x={(Math.floor(hover.x / size) + start) * size}
            y={(Math.floor(hover.y / size) + start) * size}
            width={n * size}
            height={n * size}
            fill="none"
            stroke="#e6c458"
            strokeWidth={Math.max(2, size / 25)}
          />
        );
      })()}
    </svg>
  );
}

/** Toutes les cases qui touchent la zone utile (bouton « Tout couvrir »). */
export function allCells(bounds, size) {
  const cells = [];
  const i0 = Math.floor(bounds.x / size);
  const j0 = Math.floor(bounds.y / size);
  const i1 = Math.ceil((bounds.x + bounds.w) / size);
  const j1 = Math.ceil((bounds.y + bounds.h) / size);
  for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) cells.push(`${i},${j}`);
  return cells.slice(0, 40000);
}
