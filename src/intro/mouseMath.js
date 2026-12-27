/**
 * Pure math helpers for mouse interactions (drag inertia, parallax lerp,
 * wheel zoom clamping, and magnetic button pull).
 */

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const lerp = (current, target, factor) => current + (target - current) * factor;

/**
 * Steps damped angular velocity for drag-to-orbit inertia.
 * Returns `{ yaw, pitch, velYaw, velPitch, settled }`.
 */
export const stepDragInertia = ({
  yaw,
  pitch,
  velYaw,
  velPitch,
  dt,
  pitchLimit,
  damping = 6,
  epsilon = 1e-4,
}) => {
  const decay = Math.exp(-damping * Math.max(0, dt));
  const nextVelYaw = velYaw * decay;
  const nextVelPitch = velPitch * decay;
  const nextYaw = yaw + nextVelYaw * dt;
  const nextPitch = clamp(pitch + nextVelPitch * dt, -pitchLimit, pitchLimit);
  const settled = Math.abs(nextVelYaw) < epsilon && Math.abs(nextVelPitch) < epsilon;
  return {
    yaw: nextYaw,
    pitch: nextPitch,
    velYaw: settled ? 0 : nextVelYaw,
    velPitch: settled ? 0 : nextVelPitch,
    settled,
  };
};

/**
 * Computes a clamped magnetic pull offset (in px) toward the pointer relative
 * to an element's bounding box.
 */
export const computeMagneticOffset = (clientX, clientY, rect, maxPullPx = 4.5, strength = 0.22) => {
  if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = (clientX - cx) * strength;
  const dy = (clientY - cy) * strength;
  return {
    x: clamp(dx, -maxPullPx, maxPullPx),
    y: clamp(dy, -maxPullPx, maxPullPx),
  };
};

/**
 * Applies a wheel delta to the clamped solar-system zoom factor.
 */
export const stepZoomScale = (current, deltaY, { min = 0.55, max = 1.65, sensitivity = 0.001 } = {}) =>
  clamp(current * Math.exp(deltaY * sensitivity), min, max);
