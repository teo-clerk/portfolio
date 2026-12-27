import { describe, expect, it } from 'vitest';
import { clamp, computeMagneticOffset, lerp, stepDragInertia, stepZoomScale } from '../src/intro/mouseMath';

describe('mouseMath', () => {
  it('clamps values within [min, max]', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it('lerps smoothly toward target', () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(lerp(10, 10, 0.5)).toBe(10);
  });

  it('decays drag inertia and clamps pitch', () => {
    const step = stepDragInertia({
      yaw: 0.1,
      pitch: 0.49,
      velYaw: 0.5,
      velPitch: 2.0,
      dt: 0.016,
      pitchLimit: 0.5,
    });
    expect(step.yaw).toBeGreaterThan(0.1);
    expect(step.pitch).toBe(0.5);
    expect(step.velYaw).toBeLessThan(0.5);
    expect(step.settled).toBe(false);

    const tiny = stepDragInertia({
      yaw: 0,
      pitch: 0,
      velYaw: 1e-5,
      velPitch: 1e-5,
      dt: 0.016,
      pitchLimit: 0.5,
    });
    expect(tiny.settled).toBe(true);
    expect(tiny.velYaw).toBe(0);
    expect(tiny.velPitch).toBe(0);
  });

  it('computes clamped magnetic button pull', () => {
    const rect = { left: 100, top: 100, width: 120, height: 44 };
    const center = computeMagneticOffset(160, 122, rect, 4.5, 0.22);
    expect(center).toEqual({ x: 0, y: 0 });

    const far = computeMagneticOffset(400, 0, rect, 4.5, 0.22);
    expect(far.x).toBe(4.5);
    expect(far.y).toBe(-4.5);
  });

  it('clamps zoom scale on wheel delta', () => {
    const zoomedIn = stepZoomScale(1, -400);
    expect(zoomedIn).toBeLessThan(1);
    expect(zoomedIn).toBeGreaterThanOrEqual(0.55);

    const maxOut = stepZoomScale(1.6, 5000);
    expect(maxOut).toBe(1.65);

    const minIn = stepZoomScale(0.6, -5000);
    expect(minIn).toBe(0.55);
  });
});
