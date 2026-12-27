/**
 * Pure decisions and geometry for the first screen. No DOM access, so they are
 * unit-tested under Node.
 */

/**
 * Viewports narrower than this (width / height) get the portrait composition:
 * the solar system on top, the terminal underneath. spaceDeck.css, planets.css
 * and index.html use the same 23/20 ratio in media queries; keep them in step.
 */
export const PORTRAIT_MAX_ASPECT = 23 / 20;
export const PORTRAIT_MEDIA = '(max-aspect-ratio: 23/20)';

/** Length of the live scene's fly-in, and of the poster's zoom that stands in for it. */
export const SCENE_DOCK_MS = 1700;
export const POSTER_DOCK_MS = 750;
/** The fly-in from the solar-system map is longer: it starts thousands of units out. */
export const MAP_DOCK_MS = 2800;

/** @returns {string | null} The raw, still untrusted, `?cmd=` value of a URL's query string. */
export const readDeepLink = (search) => new URLSearchParams(search ?? '').get('cmd');

/**
 * Where points of an image end up on screen when it is drawn with `object-fit:
 * cover`: the planets in the still image, for their names and click targets.
 *
 * @param {{
 *   viewport: { width: number, height: number },
 *   image: { width: number, height: number },
 *   anchor: { x: number, y: number },
 *   points: readonly { id: string, x: number, y: number, radius: number }[],
 * }} input Points are fractions of the image (`radius` of its height); `anchor` is its `object-position`.
 * @returns {{ id: string, x: number, y: number, radius: number }[]} In viewport pixels.
 */
export const coverPoints = ({ viewport, image, anchor, points }) => {
  const cover = Math.max(viewport.width / image.width, viewport.height / image.height);
  const width = image.width * cover;
  const height = image.height * cover;
  return points.map(({ id, x, y, radius }) => ({
    id,
    x: (viewport.width - width) * anchor.x + x * width,
    y: (viewport.height - height) * anchor.y + y * height,
    radius: radius * height,
  }));
};

/** Longest side the zoomed poster may reach, as a multiple of the viewport. */
const MAX_POSTER_ZOOM = 9;

/**
 * The CSS transform that makes the monitor's screen fill the viewport, for the
 * poster's "fly-in" on devices without the live scene.
 *
 * The poster is drawn with `object-fit: cover`, so the screen's position on
 * the page depends on how the image is cropped for this viewport. `anchor` is
 * the image's `object-position` as fractions (0.5 / 0.5 is centred; the
 * portrait poster uses 0.5 / 0 so its top edge is never cropped).
 *
 * @param {{
 *   viewport: { width: number, height: number },
 *   image: { width: number, height: number },
 *   screen: { x: number, y: number, width: number, height: number },
 *   anchor?: { x: number, y: number },
 * }} input `screen` is the monitor glass as fractions of the image.
 * @returns {{ translateX: number, translateY: number, scale: number }}
 *   Apply as `translate(Xpx, Ypx) scale(S)` with `transform-origin: center`.
 */
export const computePosterZoom = ({ viewport, image, screen, anchor = { x: 0.5, y: 0.5 } }) => {
  const identity = { translateX: 0, translateY: 0, scale: 1 };
  const sizes = [viewport?.width, viewport?.height, image?.width, image?.height, screen?.width, screen?.height];
  if (!sizes.every((value) => Number.isFinite(value) && value > 0)) return identity;

  const cover = Math.max(viewport.width / image.width, viewport.height / image.height);
  const shownWidth = image.width * cover;
  const shownHeight = image.height * cover;

  // Where the image's top-left corner sits, then the screen centre measured
  // from the centre of the viewport.
  const left = (viewport.width - shownWidth) * anchor.x;
  const top = (viewport.height - shownHeight) * anchor.y;
  const offsetX = left + screen.x * shownWidth - viewport.width / 2;
  const offsetY = top + screen.y * shownHeight - viewport.height / 2;

  const fill = Math.max(viewport.width / (screen.width * shownWidth), viewport.height / (screen.height * shownHeight));
  const scale = Math.min(MAX_POSTER_ZOOM, Math.max(1, fill));

  // Scaling about the centre moves the screen to offset * scale; shift it back.
  return { translateX: -offsetX * scale, translateY: -offsetY * scale, scale };
};
