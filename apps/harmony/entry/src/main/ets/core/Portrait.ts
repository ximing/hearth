// Coordinates are in fractions of the preview diameter so resizing a window
// never changes the selected area of the source.
export interface Crop { x: number; y: number; zoom: number }
export interface Size { width: number; height: number }
export interface Frame extends Size { x: number; y: number }
export interface Region { x: number; y: number; size: Size }

// Enforce the mobile input limits before allocating a decoded PixelMap.
export function validSource(size: Size, bytes: number): boolean {
  return bytes <= 32 * 1024 * 1024 && size.width > 0 && size.height > 0 &&
    size.width * size.height <= 50000000
}

export function pan(size: Size, start: Crop, zoom: number, dx = 0, dy = 0): Crop {
  zoom = Math.min(4, Math.max(1, zoom))
  const scale = zoom / Math.min(size.width, size.height)
  const clamp = (v: number, dimension: number): number => {
    const edge = (dimension * scale - 1) / 2
    return Math.max(-edge, Math.min(edge, v))
  }
  return {
    x: clamp(start.x * zoom / start.zoom + dx, size.width),
    y: clamp(start.y * zoom / start.zoom + dy, size.height),
    zoom
  }
}

export function frame(size: Size, crop: Crop, diameter: number): Frame {
  const scale = crop.zoom * diameter / Math.min(size.width, size.height)
  return { width: size.width * scale, height: size.height * scale, x: crop.x * diameter, y: crop.y * diameter }
}

export function region(size: Size, crop: Crop): Region {
  const scaled = Math.min(size.width, size.height) / crop.zoom
  const edge = Math.max(1, Math.round(scaled))
  const start = (dim: number, offset: number): number =>
    Math.max(0, Math.min(dim - edge, Math.round((dim - edge) / 2 - offset * scaled)))
  return {
    x: start(size.width, crop.x),
    y: start(size.height, crop.y),
    size: { width: edge, height: edge }
  }
}
