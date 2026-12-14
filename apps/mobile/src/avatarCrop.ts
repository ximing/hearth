export type Size = { width: number; height: number };
export type Crop = { x: number; y: number; zoom: number };
export const centered: Crop = { x: 0, y: 0, zoom: 1 };
const clamp = (value: number, max: number) =>
  Math.max(-max, Math.min(max, value));

// x/y are offsets in multiples of the circular viewport diameter.
export function frame(size: Size, crop: Crop) {
  const zoom = Math.max(1, Math.min(4, crop.zoom));
  const scale = zoom / Math.min(size.width, size.height);
  const width = size.width * scale,
    height = size.height * scale;
  const x = clamp(crop.x, (width - 1) / 2);
  const y = clamp(crop.y, (height - 1) / 2);
  return { width, height, x, y, zoom, scale };
}

export function move(
  size: Size,
  initial: Crop,
  zoom: number,
  dx = 0,
  dy = 0,
): Crop {
  const factor = Math.min(4, Math.max(1, zoom)) / initial.zoom;
  const adjusted = frame(size, {
    zoom,
    x: initial.x * factor + dx,
    y: initial.y * factor + dy,
  });
  return { x: adjusted.x, y: adjusted.y, zoom: adjusted.zoom };
}

export function region(size: Size, crop: Crop) {
  const { x, y, scale } = frame(size, crop);
  const edge = Math.max(1, Math.round(1 / scale));
  const start = (dim: number, offset: number) =>
    Math.max(
      0,
      Math.min(dim - edge, Math.round((dim - edge) / 2 - offset / scale)),
    );
  return {
    originX: start(size.width, x),
    originY: start(size.height, y),
    width: edge,
    height: edge,
  };
}
