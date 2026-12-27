import { useEffect, useRef } from 'react';
import { lerp } from '../intro/mouseMath';

/** Degrees at the edge of the window. */
const DEFAULT_MAX_ROTATION = 5;
/** Subtle depth shift in pixels at the edge of the window. */
const DEFAULT_MAX_TRANSLATE = 4;
const SETTLE_EPSILON = 0.01;

/**
 * Lerped parallax tilt and depth shift on the terminal shell, driven by
 * pointer position.
 *
 * Only bound on fine pointers without reduced-motion. Writes are coalesced to
 * one per animation frame and idle out when settled or when the tab is hidden.
 */
export const useTiltEffect = (
  targetRef,
  { enabled = true, maxRotation = DEFAULT_MAX_ROTATION, maxTranslate = DEFAULT_MAX_TRANSLATE } = {}
) => {
  const target = useRef({ rotX: 0, rotY: 0, tx: 0, ty: 0 });
  const current = useRef({ rotX: 0, rotY: 0, tx: 0, ty: 0 });
  const rafId = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    if (window.matchMedia('(pointer: coarse)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const tick = () => {
      rafId.current = 0;
      const el = targetRef.current;
      if (!el || document.hidden) return;

      const cur = current.current;
      const tgt = target.current;
      cur.rotX = lerp(cur.rotX, tgt.rotX, 0.12);
      cur.rotY = lerp(cur.rotY, tgt.rotY, 0.12);
      cur.tx = lerp(cur.tx, tgt.tx, 0.12);
      cur.ty = lerp(cur.ty, tgt.ty, 0.12);

      el.style.transform = `perspective(1000px) translate3d(${cur.tx.toFixed(2)}px, ${cur.ty.toFixed(2)}px, 0) rotateX(${cur.rotX.toFixed(3)}deg) rotateY(${cur.rotY.toFixed(3)}deg)`;

      const settled =
        Math.abs(tgt.rotX - cur.rotX) < SETTLE_EPSILON &&
        Math.abs(tgt.rotY - cur.rotY) < SETTLE_EPSILON &&
        Math.abs(tgt.tx - cur.tx) < SETTLE_EPSILON &&
        Math.abs(tgt.ty - cur.ty) < SETTLE_EPSILON;

      if (!settled) {
        rafId.current = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!rafId.current && !document.hidden) {
        rafId.current = requestAnimationFrame(tick);
      }
    };

    const onMove = (e) => {
      const nx = (e.clientX - window.innerWidth / 2) / (window.innerWidth / 2 || 1);
      const ny = (e.clientY - window.innerHeight / 2) / (window.innerHeight / 2 || 1);
      target.current = {
        rotX: ny * -maxRotation,
        rotY: nx * maxRotation,
        tx: nx * maxTranslate,
        ty: ny * maxTranslate,
      };
      wake();
    };

    const onLeave = () => {
      target.current = { rotX: 0, rotY: 0, tx: 0, ty: 0 };
      wake();
    };

    const onVisibility = () => {
      if (document.hidden && rafId.current) {
        cancelAnimationFrame(rafId.current);
        rafId.current = 0;
      } else if (!document.hidden) {
        wake();
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId.current) cancelAnimationFrame(rafId.current);
      rafId.current = 0;
    };
  }, [targetRef, enabled, maxRotation, maxTranslate]);
};
