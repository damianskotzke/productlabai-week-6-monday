// The images live in /public. Each one has a transparent margin, so we find
// the visible part once at load time and draw only that part.

// drozdzowka-gennny-669ce1c7.png is not in this list: the pastry in that
// file is cut off at the right edge.
const PASTRY_FILES = [
  "drozdzowka-gennny-33240e88.png",
  "drozdzowka-gennny-432f0f31.png",
  "drozdzowka-gennny-492b0ccc.png",
  "drozdzowka-gennny-d02af48d.png",
  "drozdzowka-gennny-eee64231.png",
]

const FRUIT_FILES = [
  "fruit-gennny-1b0358b0.png",
  "fruit-gennny-252e3dd7.png",
  "fruit-gennny-2b6f6418.png",
  "fruit-gennny-31a3f0f4.png",
  "fruit-gennny-5b23ce64.png",
  "fruit-gennny-b45ee349.png",
  "fruit-gennny-d4091d03.png",
  "fruit-gennny-dd47ce4b.png",
  "fruit-gennny-fd6fff10.png",
]

const FORK_FILE = "fork-gennny-a6f9a115 1.png"

/** The empty plate on the screen that shows after a win. */
export const PLATE_URL = "/plate-gennny-500671a4.png"

export type Rect = { x: number; y: number; w: number; h: number }

export type Sprite = {
  image: HTMLImageElement
  /** The visible part of the image, in image pixels. */
  source: Rect
}

export type Sprites = {
  pastries: Sprite[]
  fruits: Sprite[]
  fork: Sprite
}

function loadImage(file: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Could not load ${file}`))
    image.src = `/${encodeURIComponent(file)}`
  })
}

/** Finds the box around the pixels that are not transparent. */
function findVisibleBox(image: HTMLImageElement): Rect {
  const full = { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight }
  // A small copy is enough to find the box, and it is fast to scan.
  const step = Math.max(1, Math.round(image.naturalWidth / 300))
  const w = Math.ceil(image.naturalWidth / step)
  const h = Math.ceil(image.naturalHeight / step)
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) return full
  ctx.drawImage(image, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)

  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 24) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return full

  const x = Math.max(0, minX * step)
  const y = Math.max(0, minY * step)
  return {
    x,
    y,
    w: Math.min(full.w, (maxX + 1) * step) - x,
    h: Math.min(full.h, (maxY + 1) * step) - y,
  }
}

async function loadSprite(file: string): Promise<Sprite> {
  const image = await loadImage(file)
  return { image, source: findVisibleBox(image) }
}

export async function loadSprites(): Promise<Sprites> {
  const [pastries, fruits, fork] = await Promise.all([
    Promise.all(PASTRY_FILES.map(loadSprite)),
    Promise.all(FRUIT_FILES.map(loadSprite)),
    loadSprite(FORK_FILE),
    // The page shows the plate in an <img>. This load puts it in the cache.
    loadImage(PLATE_URL.slice(1)),
  ])
  return { pastries, fruits, fork }
}

/** Fits the sprite in the box, keeps its proportions, and centers it. */
export function fitSprite(sprite: Sprite, box: Rect, padding = 0): Rect {
  const maxW = box.w - padding * 2
  const maxH = box.h - padding * 2
  const scale = Math.min(maxW / sprite.source.w, maxH / sprite.source.h)
  const w = sprite.source.w * scale
  const h = sprite.source.h * scale
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }
}

export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite,
  target: Rect
) {
  const { x, y, w, h } = sprite.source
  ctx.drawImage(
    sprite.image,
    x,
    y,
    w,
    h,
    target.x,
    target.y,
    target.w,
    target.h
  )
}

export function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}
