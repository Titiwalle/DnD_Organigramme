import { useEffect, useRef, useState } from 'react';

/**
 * Dessins posés sur la scène (en unités de scène, comme les pions).
 * Quand `drawing` est fourni, le calque capte la souris / le doigt pour tracer.
 */
export default function SceneDrawing({ strokes, bounds, scale, drawing }) {
  const [live, setLive] = useState(null);
  const svgRef = useRef(null);
  const liveRef = useRef(null);

  useEffect(() => {
    if (!drawing) {
      liveRef.current = null;
      setLive(null);
    }
  }, [drawing]);

  function toScene(e) {
    const r = svgRef.current.getBoundingClientRect();
    return [bounds.x + ((e.clientX - r.left) / r.width) * bounds.w, bounds.y + ((e.clientY - r.top) / r.height) * bounds.h];
  }

  function handleDown(e) {
    // Clic gauche (ou doigt) : dessiner. Clic droit / molette : on laisse passer pour déplacer la carte.
    if (!drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      svgRef.current.setPointerCapture(e.pointerId);
    } catch (err) {
      // pas de capture possible (pointeur déjà relâché) : on dessine quand même
    }
    const stroke = { color: drawing.color, width: Math.max(2, 5 / scale), points: [toScene(e)] };
    liveRef.current = stroke;
    setLive({ ...stroke });
  }

  function handleMove(e) {
    const stroke = liveRef.current;
    if (!stroke) return;
    const p = toScene(e);
    const last = stroke.points[stroke.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 2 / scale || stroke.points.length >= 1500) return;
    stroke.points.push(p);
    setLive({ ...stroke, points: [...stroke.points] });
  }

  function handleUp() {
    const stroke = liveRef.current;
    liveRef.current = null;
    setLive(null);
    if (stroke && stroke.points.length >= 2) drawing.onStroke(stroke);
  }

  const all = live ? [...(strokes || []), live] : strokes || [];

  return (
    <svg
      ref={svgRef}
      className={`scene-drawing ${drawing ? 'active' : ''}`}
      style={{ left: bounds.x, top: bounds.y }}
      width={bounds.w}
      height={bounds.h}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
    >
      {all.map((s, i) => (
        <polyline
          key={s.id || `live-${i}`}
          points={s.points.map((p) => p.join(',')).join(' ')}
          fill="none"
          stroke={s.color || '#e6c458'}
          strokeWidth={s.width || 6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
