import { useEffect, useRef, useState } from "react"

import {
  drawSprite,
  fitSprite,
  loadSprites,
  PLATE_URL,
  pick,
  type Rect,
  type Sprite,
  type Sprites,
} from "./sprites"

// All sizes come from the Figma frame (1728 x 1117). The stage keeps these
// units and scales as one piece to fit the window.
const STAGE_W = 1728
const STAGE_H = 1117

const COLS = 9
const ROWS = 4
const CELL_W = 192
const CELL_H = 119
const BIG_PASTRY = { w: 346, h: 215 }
const BOUNCER_SPEED = 190

// Times for the transitions between the screens, in seconds.
/** The title screen and the score screen fade out for this time. */
const SCREEN_FADE_OUT = 0.35
/** The big pastries fade in with the title and with the score. */
const BOUNCER_FADE_IN = 0.9
const GAME_SLIDE_IN = 0.6
/** The fork and the fruit leave for this time when a run ends. */
const GAME_EXIT = 0.45
/** The fruit stays on the fork for this time, so the player can get ready. */
const LAUNCH_DELAY = 0.9
const FALL_GRAVITY = 3200

const FORK_W = 240
const FORK_H = 31
const FORK_Y = 1085
const FORK_SURFACE_Y = FORK_Y + 8
const FORK_KEY_SPEED = 1500

const FRUIT_SIZE = 48
const FRUIT_RADIUS = 22
const START_SPEED = 820
const MAX_SPEED = 1300
const SPEED_STEP = 12
const MAX_BOUNCE_ANGLE = (60 * Math.PI) / 180
/** How much of the full rolling speed the fruit takes from a surface. */
const SPIN_GRIP = 0.25

// A hit pushes the pastries near it. A spring then pulls them back.
const NUDGE_REACH = 290
const NUDGE_PUSH = 420
const NUDGE_SPRING = 320
const NUDGE_DAMPING = 13

// The fruit pushes the fork down and tilts it. A spring brings it back.
const FORK_DIP_PUSH = 300
const FORK_TILT_PUSH = 1.6
const FORK_SPRING = 420
const FORK_DAMPING = 14

const POINTS_PER_BITE = 10
const PASTRY_PIXEL_RATIO = 2

type Phase =
  | "loading"
  | "error"
  | "start"
  /** The title screen fades out. */
  | "leaving"
  | "playing"
  /** The run is over, and the game pieces leave the screen. */
  | "falling"
  | "over"
  /** The score screen fades out. */
  | "closing"
type Side = "left" | "right"

type Pastry = {
  /** Own canvas, so a bite can erase pixels from this pastry only. */
  canvas: HTMLCanvasElement
  cell: Rect
  /** The part that the fruit can still hit. */
  body: Rect
  bitten: boolean
  /** Set when the player loses and the pastry drops off the screen. */
  fall: { delay: number; speed: number; spin: number } | null
  dropY: number
  angle: number
  /** Offset from the home position after a hit near this pastry. */
  nudge: { x: number; y: number; vx: number; vy: number }
}

type Run = {
  pastries: Pastry[]
  fruit: Sprite
  x: number
  y: number
  vx: number
  vy: number
  speed: number
  forkX: number
  score: number
  /** Seconds since the run started. */
  age: number
  /** Seconds since the run ended. */
  exitAge: number
  /** How far the hit of the fruit moved the fork: down, and in rotation. */
  forkDip: { y: number; vy: number; tilt: number; vtilt: number }
  /** Rotation of the fruit, in radians, and its speed in radians a second. */
  angle: number
  spin: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function createPastry(sprite: Sprite, cell: Rect): Pastry {
  const canvas = document.createElement("canvas")
  canvas.width = cell.w * PASTRY_PIXEL_RATIO
  canvas.height = cell.h * PASTRY_PIXEL_RATIO
  const local = fitSprite(sprite, { x: 0, y: 0, w: cell.w, h: cell.h }, 3)
  const ctx = canvas.getContext("2d")
  if (ctx) {
    ctx.scale(PASTRY_PIXEL_RATIO, PASTRY_PIXEL_RATIO)
    drawSprite(ctx, sprite, local)
  }
  // The pastry is round, so the hit box is a little smaller than the picture.
  const inset = 6
  return {
    canvas,
    cell,
    body: {
      x: cell.x + local.x + inset,
      y: cell.y + local.y + inset,
      w: local.w - inset * 2,
      h: local.h - inset * 2,
    },
    bitten: false,
    fall: null,
    dropY: 0,
    angle: 0,
    nudge: { x: 0, y: 0, vx: 0, vy: 0 },
  }
}

/** Erases one half of the pastry and leaves round tooth marks on the edge. */
function biteHalf(pastry: Pastry, side: Side) {
  const { cell, body } = pastry
  const ctx = pastry.canvas.getContext("2d")
  const cutX = cell.w / 2
  if (ctx) {
    ctx.save()
    ctx.globalCompositeOperation = "destination-out"
    ctx.fillRect(side === "left" ? 0 : cutX, 0, cutX, cell.h)
    const direction = side === "left" ? 1 : -1
    for (let y = -6; y < cell.h + 20;) {
      const radius = 13 + Math.random() * 6
      ctx.beginPath()
      ctx.arc(cutX - direction * 4, y + radius, radius, 0, Math.PI * 2)
      ctx.fill()
      y += radius * 1.7
    }
    ctx.restore()
  }

  const biteDepth = 12
  const cut = cell.x + cutX
  const left = side === "left" ? cut + biteDepth : body.x
  const right = side === "left" ? body.x + body.w : cut - biteDepth
  pastry.body = { x: left, y: body.y, w: right - left, h: body.h }
  pastry.bitten = true
}

function createRun(sprites: Sprites): Run {
  const pastries: Pastry[] = []
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      pastries.push(
        createPastry(pick(sprites.pastries), {
          x: col * CELL_W,
          y: row * CELL_H,
          w: CELL_W,
          h: CELL_H,
        })
      )
    }
  }
  const angle = (Math.random() * 2 - 1) * ((35 * Math.PI) / 180)
  return {
    pastries,
    fruit: pick(sprites.fruits),
    x: STAGE_W / 2,
    y: FORK_SURFACE_Y - FRUIT_RADIUS,
    vx: START_SPEED * Math.sin(angle),
    vy: -START_SPEED * Math.cos(angle),
    speed: START_SPEED,
    forkX: STAGE_W / 2,
    score: 0,
    age: 0,
    exitAge: 0,
    forkDip: { y: 0, vy: 0, tilt: 0, vtilt: 0 },
    angle: 0,
    spin: 0,
  }
}

function bounceOffWalls(run: Run) {
  if (run.x < FRUIT_RADIUS) {
    run.x = FRUIT_RADIUS
    run.vx = Math.abs(run.vx)
  } else if (run.x > STAGE_W - FRUIT_RADIUS) {
    run.x = STAGE_W - FRUIT_RADIUS
    run.vx = -Math.abs(run.vx)
  }
  if (run.y < FRUIT_RADIUS) {
    run.y = FRUIT_RADIUS
    run.vy = Math.abs(run.vy)
  }
}

function bounceOffFork(run: Run) {
  const bottom = run.y + FRUIT_RADIUS
  const reach = FORK_W / 2 + FRUIT_RADIUS * 0.6
  if (
    run.vy <= 0 ||
    bottom < FORK_SURFACE_Y ||
    bottom > FORK_SURFACE_Y + 26 ||
    Math.abs(run.x - run.forkX) > reach
  ) {
    return
  }
  // The place of the hit on the fork sets the new direction.
  const offset = clamp((run.x - run.forkX) / (FORK_W / 2), -1, 1)
  const angle = offset * MAX_BOUNCE_ANGLE
  run.vx = run.speed * Math.sin(angle)
  run.vy = -run.speed * Math.cos(angle)
  run.y = FORK_SURFACE_Y - FRUIT_RADIUS
  // The fork gives way: it dips, and the side that was hit goes down more.
  run.forkDip.vy += FORK_DIP_PUSH
  run.forkDip.vtilt += offset * FORK_TILT_PUSH
}

function stepForkDip(run: Run, dt: number) {
  const dip = run.forkDip
  dip.vy += (-FORK_SPRING * dip.y - FORK_DAMPING * dip.vy) * dt
  dip.vtilt += (-FORK_SPRING * dip.tilt - FORK_DAMPING * dip.vtilt) * dt
  dip.y += dip.vy * dt
  dip.tilt += dip.vtilt * dt
}

function bounceOffPastries(run: Run) {
  for (let i = 0; i < run.pastries.length; i++) {
    const pastry = run.pastries[i]
    const { body } = pastry
    const nearX = clamp(run.x, body.x, body.x + body.w)
    const nearY = clamp(run.y, body.y, body.y + body.h)
    const dx = run.x - nearX
    const dy = run.y - nearY
    if (dx * dx + dy * dy >= FRUIT_RADIUS * FRUIT_RADIUS) continue

    const fromSide = Math.abs(dx) > Math.abs(dy)
    if (fromSide) {
      run.vx = Math.sign(dx) * Math.abs(run.vx)
      run.x = nearX + Math.sign(dx) * FRUIT_RADIUS
    } else {
      const direction = dy === 0 ? -Math.sign(run.vy) || 1 : Math.sign(dy)
      run.vy = direction * Math.abs(run.vy)
      run.y = nearY + direction * FRUIT_RADIUS
    }

    nudgeNeighbours(run, pastry)
    if (pastry.bitten) {
      run.pastries.splice(i, 1)
    } else {
      // The fruit eats the half that it touched.
      const center = pastry.cell.x + pastry.cell.w / 2
      const touched = fromSide ? dx < 0 : run.x < center
      biteHalf(pastry, touched ? "left" : "right")
    }

    run.score += POINTS_PER_BITE
    const faster = Math.min(MAX_SPEED, run.speed + SPEED_STEP)
    run.vx *= faster / run.speed
    run.vy *= faster / run.speed
    run.speed = faster
    return
  }
}

/** Pushes the pastries near the hit away from it. Nearer ones move more. */
function nudgeNeighbours(run: Run, hit: Pastry) {
  const hitX = hit.cell.x + hit.cell.w / 2
  const hitY = hit.cell.y + hit.cell.h / 2
  for (const pastry of run.pastries) {
    if (pastry === hit) {
      // The hit pastry moves away from the fruit.
      const length = Math.hypot(hitX - run.x, hitY - run.y) || 1
      pastry.nudge.vx += ((hitX - run.x) / length) * NUDGE_PUSH * 0.6
      pastry.nudge.vy += ((hitY - run.y) / length) * NUDGE_PUSH * 0.6
      continue
    }
    const dx = pastry.cell.x + pastry.cell.w / 2 - hitX
    const dy = pastry.cell.y + pastry.cell.h / 2 - hitY
    const distance = Math.hypot(dx, dy)
    if (distance >= NUDGE_REACH) continue
    const push = NUDGE_PUSH * (1 - distance / NUDGE_REACH)
    pastry.nudge.vx += (dx / distance) * push
    pastry.nudge.vy += (dy / distance) * push
  }
}

function stepNudges(run: Run, dt: number) {
  for (const { nudge } of run.pastries) {
    nudge.vx += (-NUDGE_SPRING * nudge.x - NUDGE_DAMPING * nudge.vx) * dt
    nudge.vy += (-NUDGE_SPRING * nudge.y - NUDGE_DAMPING * nudge.vy) * dt
    nudge.x += nudge.vx * dt
    nudge.y += nudge.vy * dt
  }
}

/**
 * A bounce changes the spin of the fruit. The surface grips the fruit, so the
 * fruit starts to roll in the direction that it moves along that surface.
 */
function spinFromBounce(run: Run, oldVx: number, oldVy: number) {
  let rolling: number
  if (Math.sign(run.vy) !== Math.sign(oldVy)) {
    // A surface below or above: the fork, the top edge, or a pastry.
    rolling = (run.vy < 0 ? run.vx : -run.vx) / FRUIT_RADIUS
  } else if (Math.sign(run.vx) !== Math.sign(oldVx)) {
    // A surface at the left or the right: a side edge or a pastry.
    rolling = (run.vx > 0 ? -run.vy : run.vy) / FRUIT_RADIUS
  } else {
    return
  }
  run.spin += (rolling * SPIN_GRIP - run.spin) * 0.7
}

/** Moves the game forward. Returns true when the run is over. */
function stepRun(run: Run, dt: number, forkDirection: number) {
  run.forkX = clamp(
    run.forkX + forkDirection * FORK_KEY_SPEED * dt,
    FORK_W / 2,
    STAGE_W - FORK_W / 2
  )

  run.age += dt
  stepNudges(run, dt)
  stepForkDip(run, dt)
  if (run.age < LAUNCH_DELAY) {
    run.x = run.forkX
    // The fruit leaves the fork with the spin of a fruit that rolls off it.
    run.spin = (run.vx / FRUIT_RADIUS) * SPIN_GRIP
    return false
  }

  // Small steps keep the fast fruit from passing through a pastry.
  const steps = Math.max(1, Math.ceil((run.speed * dt) / 8))
  const stepTime = dt / steps
  for (let i = 0; i < steps; i++) {
    const { vx, vy } = run
    run.x += run.vx * stepTime
    run.y += run.vy * stepTime
    run.angle += run.spin * stepTime
    bounceOffWalls(run)
    bounceOffFork(run)
    bounceOffPastries(run)
    spinFromBounce(run, vx, vy)
    if (run.pastries.length === 0) return true
    if (run.y - FRUIT_RADIUS > STAGE_H) return true
  }
  return false
}

/** Lets go of all pastries. Each one starts at a slightly different time. */
function startFall(run: Run) {
  for (const pastry of run.pastries) {
    pastry.fall = {
      delay: Math.random() * 0.35,
      speed: 0,
      spin: (Math.random() - 0.5) * 4,
    }
  }
}

/** Moves the game pieces out. Returns true when all are off the screen. */
function stepFall(run: Run, dt: number, bottom: number) {
  run.exitAge += dt
  let done = run.exitAge >= GAME_EXIT
  for (const pastry of run.pastries) {
    const { fall } = pastry
    if (!fall) continue
    fall.delay -= dt
    if (fall.delay <= 0) {
      fall.speed += FALL_GRAVITY * dt
      pastry.dropY += fall.speed * dt
      pastry.angle += fall.spin * dt
    }
    // The extra margin covers a pastry that is turned on its corner.
    if (pastry.cell.y + pastry.dropY < bottom + CELL_W / 2) done = false
  }
  return done
}

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

function drawRun(ctx: CanvasRenderingContext2D, run: Run, fork: Sprite) {
  // At the start of a run, the pastries slide in from the top, and the fork
  // and the fruit slide in from the bottom.
  const progress = reducedMotion() ? 1 : clamp(run.age / GAME_SLIDE_IN, 0, 1)
  const left = Math.pow(1 - progress, 3)
  const pastryOffset = -left * (ROWS * CELL_H + 40)
  // At the end of a run, the fork and the fruit sink and fade out.
  const exit = clamp(run.exitAge / GAME_EXIT, 0, 1)
  const forkTravel = STAGE_H - FORK_Y + FRUIT_SIZE + 40
  const forkOffset = (left + exit * exit) * forkTravel

  ctx.save()
  ctx.translate(0, pastryOffset)
  for (const pastry of run.pastries) {
    const { cell, nudge } = pastry
    const x = cell.x + nudge.x
    const y = cell.y + nudge.y
    if (!pastry.fall) {
      ctx.drawImage(pastry.canvas, x, y, cell.w, cell.h)
      continue
    }
    ctx.save()
    ctx.translate(x + cell.w / 2, y + cell.h / 2 + pastry.dropY)
    ctx.rotate(pastry.angle)
    ctx.drawImage(pastry.canvas, -cell.w / 2, -cell.h / 2, cell.w, cell.h)
    ctx.restore()
  }
  ctx.restore()

  ctx.save()
  ctx.globalAlpha = 1 - exit
  ctx.translate(0, forkOffset)
  ctx.save()
  ctx.translate(run.forkX, FORK_Y + FORK_H / 2 + run.forkDip.y)
  ctx.rotate(run.forkDip.tilt)
  drawSprite(
    ctx,
    fork,
    fitSprite(fork, {
      x: -FORK_W / 2,
      y: -FORK_H / 2,
      w: FORK_W,
      h: FORK_H,
    })
  )
  ctx.restore()
  ctx.translate(run.x, run.y)
  ctx.rotate(run.angle)
  drawSprite(
    ctx,
    run.fruit,
    fitSprite(run.fruit, {
      x: -FRUIT_SIZE / 2,
      y: -FRUIT_SIZE / 2,
      w: FRUIT_SIZE,
      h: FRUIT_SIZE,
    })
  )
  ctx.restore()
}

/** A big pastry that drifts and bounces off the window edges. */
type Bouncer = {
  sprite: Sprite
  box: Rect
  vx: number
  vy: number
}

type Bounds = { left: number; top: number; right: number; bottom: number }

function createBouncer(sprite: Sprite, x: number, y: number): Bouncer {
  const sign = () => (Math.random() < 0.5 ? -1 : 1)
  return {
    sprite,
    box: fitSprite(sprite, { x, y, ...BIG_PASTRY }),
    vx: sign() * BOUNCER_SPEED,
    vy: sign() * BOUNCER_SPEED * 0.72,
  }
}

function stepBouncer(bouncer: Bouncer, dt: number, bounds: Bounds) {
  const { box } = bouncer
  box.x += bouncer.vx * dt
  box.y += bouncer.vy * dt
  if (box.x < bounds.left) {
    box.x = bounds.left
    bouncer.vx = Math.abs(bouncer.vx)
  } else if (box.x + box.w > bounds.right) {
    box.x = bounds.right - box.w
    bouncer.vx = -Math.abs(bouncer.vx)
  }
  if (box.y < bounds.top) {
    box.y = bounds.top
    bouncer.vy = Math.abs(bouncer.vy)
  } else if (box.y + box.h > bounds.bottom) {
    box.y = bounds.bottom - box.h
    bouncer.vy = -Math.abs(bouncer.vy)
  }
}

const SCORE_FONT_SIZE = 800
let measureContext: CanvasRenderingContext2D | null = null

/**
 * Returns the distance from the top of the score text box to the middle of
 * the visible digits. Some digits in this font go below the baseline (3, 4)
 * and some do not (1, 2, 0), so the middle changes with the score.
 */
function measureScoreCenter(text: string) {
  measureContext ??= document.createElement("canvas").getContext("2d")
  if (!measureContext) return 507
  measureContext.font = `${SCORE_FONT_SIZE}px "Jacquard 24"`
  const m = measureContext.measureText(text)
  return (
    m.fontBoundingBoxAscent +
    (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2
  )
}

function getViewport() {
  return { w: window.innerWidth, h: window.innerHeight }
}

const WIN_TEXT =
  "absolute top-[calc(50%-95.5px)] -translate-x-1/2 font-blackletter text-[160px] leading-[normal] tracking-[-9.6px] whitespace-nowrap motion-safe:delay-300 motion-safe:duration-1000"

/** The screen after the player eats all the pastries. */
function WinScreen({ fadeIn }: { fadeIn: string }) {
  return (
    <div role="status" aria-label="You ate them all">
      <img
        src={PLATE_URL}
        alt=""
        draggable={false}
        className={`absolute top-[164px] left-[335px] h-[800px] w-[1057px] max-w-none motion-safe:duration-1000 ${fadeIn}`}
      />
      <p aria-hidden className={`left-[calc(50%-618px)] ${WIN_TEXT} ${fadeIn}`}>
        You ate
      </p>
      <p aria-hidden className={`left-[calc(50%+598px)] ${WIN_TEXT} ${fadeIn}`}>
        them all
      </p>
    </div>
  )
}

export function DrozdzowkaGame() {
  const [phase, setPhase] = useState<Phase>("loading")
  const [score, setScore] = useState(0)
  const [won, setWon] = useState(false)
  const [viewport, setViewport] = useState(getViewport)
  const scale = Math.min(viewport.w / STAGE_W, viewport.h / STAGE_H)

  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const phaseRef = useRef<Phase>("loading")
  const spritesRef = useRef<Sprites | null>(null)
  const runRef = useRef<Run | null>(null)
  const bouncersRef = useRef<Bouncer[]>([])
  const keysRef = useRef({ left: false, right: false })
  const overAtRef = useRef(0)
  const leftAtRef = useRef(0)
  const shownAtRef = useRef(0)

  function changePhase(next: Phase) {
    phaseRef.current = next
    setPhase(next)
  }

  function showStart() {
    const sprites = spritesRef.current
    if (!sprites) return
    bouncersRef.current = [createBouncer(pick(sprites.pastries), 0, 902)]
    shownAtRef.current = performance.now()
    changePhase("start")
  }

  function startRun() {
    const sprites = spritesRef.current
    if (!sprites) return
    runRef.current = createRun(sprites)
    setScore(0)
    changePhase("playing")
  }

  /** Enter, a click, or a tap moves to the next screen. */
  function goToNextScreen() {
    const current = phaseRef.current
    if (current === "start") {
      // The title fades out first. The game loop starts the run after that.
      leftAtRef.current = performance.now()
      changePhase("leaving")
    }
    // A short pause stops an accidental skip just after the score appears.
    if (current === "over" && performance.now() - overAtRef.current > 500) {
      // The score fades out first. The game loop shows the title after that.
      leftAtRef.current = performance.now()
      changePhase("closing")
    }
  }

  function moveForkTo(clientX: number) {
    const run = runRef.current
    const stage = stageRef.current
    if (!run || !stage || phaseRef.current !== "playing") return
    const box = stage.getBoundingClientRect()
    const x = ((clientX - box.left) / box.width) * STAGE_W
    run.forkX = clamp(x, FORK_W / 2, STAGE_W - FORK_W / 2)
  }

  // Load the images once.
  useEffect(() => {
    let cancelled = false
    loadSprites()
      .then((sprites) => {
        if (cancelled) return
        spritesRef.current = sprites
        showStart()
      })
      .catch(() => {
        if (!cancelled) changePhase("error")
      })
    return () => {
      cancelled = true
    }
    // This effect reads only refs, so it runs one time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the stage as large as the window allows.
  useEffect(() => {
    const onResize = () => setViewport(getViewport())
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  // Keyboard and pointer input.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Enter" && !event.repeat) goToNextScreen()
      if (event.key === "ArrowLeft") keysRef.current.left = true
      if (event.key === "ArrowRight") keysRef.current.right = true
      if (event.key.startsWith("Arrow")) event.preventDefault()
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === "ArrowLeft") keysRef.current.left = false
      if (event.key === "ArrowRight") keysRef.current.right = false
    }
    function onPointerMove(event: PointerEvent) {
      moveForkTo(event.clientX)
    }
    function onPointerDown(event: PointerEvent) {
      goToNextScreen()
      moveForkTo(event.clientX)
    }
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerdown", onPointerDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerdown", onPointerDown)
    }
    // The handlers read only refs, so one registration is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The game loop: move, then draw.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx) return

    // The canvas covers the full window. The stage sits in its center, so
    // the big pastries can drift past the stage to the window edges.
    const pixelRatio = window.devicePixelRatio || 1
    canvas.width = Math.round(viewport.w * pixelRatio)
    canvas.height = Math.round(viewport.h * pixelRatio)
    const offsetX = (viewport.w - STAGE_W * scale) / 2
    const offsetY = (viewport.h - STAGE_H * scale) / 2
    const pixelScale = scale * pixelRatio
    const bounds: Bounds = {
      left: -offsetX / scale,
      top: -offsetY / scale,
      right: STAGE_W + offsetX / scale,
      bottom: STAGE_H + offsetY / scale,
    }

    let frame = 0
    let last = performance.now()

    function showScore(run: Run, sprites: Sprites, now: number) {
      // A win shows the empty plate. A loss shows the score and two pastries.
      const hasWon = run.pastries.length === 0
      bouncersRef.current = hasWon
        ? []
        : [
            createBouncer(pick(sprites.pastries), 274, 245),
            createBouncer(pick(sprites.pastries), 1087, 511),
          ]
      setWon(hasWon)
      overAtRef.current = now
      shownAtRef.current = now
      setScore(run.score)
      changePhase("over")
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick)
      const dt = Math.min((now - last) / 1000, 1 / 30)
      last = now

      const sprites = spritesRef.current

      // A screen that fades out gives way to the next one when it is gone.
      const fadeOut = (now - leftAtRef.current) / 1000 / SCREEN_FADE_OUT
      if (fadeOut >= 1) {
        if (phaseRef.current === "leaving") startRun()
        else if (phaseRef.current === "closing") showStart()
      }

      const run = runRef.current
      if (phaseRef.current === "playing" && run && sprites) {
        const keys = keysRef.current
        const direction = (keys.right ? 1 : 0) - (keys.left ? 1 : 0)
        if (stepRun(run, dt, direction)) {
          // The pastries that are left fall down, and the fork leaves.
          if (!reducedMotion()) {
            startFall(run)
            changePhase("falling")
          } else {
            showScore(run, sprites, now)
          }
        }
      } else if (phaseRef.current === "falling" && run && sprites) {
        if (stepFall(run, dt, bounds.bottom)) showScore(run, sprites, now)
      }

      ctx!.setTransform(1, 0, 0, 1, 0, 0)
      ctx!.clearRect(0, 0, canvas!.width, canvas!.height)
      ctx!.setTransform(
        pixelScale,
        0,
        0,
        pixelScale,
        offsetX * pixelRatio,
        offsetY * pixelRatio
      )
      if (!sprites) return

      const inGame =
        phaseRef.current === "playing" || phaseRef.current === "falling"
      if (inGame && run) {
        ctx!.globalAlpha = 1
        drawRun(ctx!, run, sprites.fork)
      } else {
        const current = phaseRef.current
        const fading = current === "leaving" || current === "closing"
        const shown = (now - shownAtRef.current) / 1000 / BOUNCER_FADE_IN
        ctx!.globalAlpha =
          clamp(shown, 0, 1) * (fading ? clamp(1 - fadeOut, 0, 1) : 1)
        for (const bouncer of bouncersRef.current) {
          stepBouncer(bouncer, dt, bounds)
          drawSprite(ctx!, bouncer.sprite, bouncer.box)
        }
      }
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [viewport, scale])

  const isTitle =
    phase === "loading" ||
    phase === "error" ||
    phase === "start" ||
    phase === "leaving"
  // The title and the score fade out before the next screen appears.
  const isFadingOut = phase === "leaving" || phase === "closing"
  const fadeOut = `transition-opacity ease-in ${isFadingOut ? "opacity-0" : ""}`
  const fadeIn =
    "motion-safe:animate-in motion-safe:fade-in motion-safe:fill-mode-backwards motion-safe:ease-out"

  return (
    <main
      className={`fixed inset-0 touch-none overflow-hidden bg-dough text-black select-none ${
        phase === "playing" ? "cursor-none" : ""
      }`}
    >
      <div
        ref={stageRef}
        className="absolute top-1/2 left-1/2 origin-center"
        style={{
          width: STAGE_W,
          height: STAGE_H,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        {isTitle && (
          <div
            className={fadeOut}
            style={{ transitionDuration: `${SCREEN_FADE_OUT}s` }}
          >
            {/* The left offset centers the visible letters: the negative
                tracking after the last letter moves them 13.4px to the right. */}
            <h1
              className={`absolute top-[calc(50%-249.5px)] left-[calc(50%-13.4px)] -translate-x-1/2 font-blackletter text-[446.863px] leading-[normal] font-normal tracking-[-26.8118px] whitespace-nowrap motion-safe:duration-1000 ${fadeIn}`}
            >
              Dróżdżowka
            </h1>
            <p
              className={`absolute top-[726px] left-1/2 -translate-x-1/2 font-pixel text-[24px] leading-[normal] tracking-[-1.44px] whitespace-nowrap motion-safe:delay-500 motion-safe:duration-700 ${fadeIn}`}
            >
              {phase === "loading" && "Loading..."}
              {phase === "error" && "Could not load the images"}
              {(phase === "start" || phase === "leaving") && (
                <span className="inline-block motion-safe:animate-soft-blink">
                  Press Enter
                </span>
              )}
            </p>
          </div>
        )}

        {(phase === "over" || phase === "closing") && (
          <div
            className={fadeOut}
            style={{ transitionDuration: `${SCREEN_FADE_OUT}s` }}
          >
            {won ? (
              <WinScreen fadeIn={fadeIn} />
            ) : (
              <p
                aria-live="polite"
                aria-label={`Score: ${score}`}
                style={{
                  top: `calc(50% - ${measureScoreCenter(String(score))}px)`,
                }}
                className={`absolute left-1/2 -translate-x-1/2 font-blackletter text-[800px] leading-[normal] whitespace-nowrap motion-safe:duration-1000 ${fadeIn}`}
              >
                {score}
              </p>
            )}
          </div>
        )}
      </div>

      <canvas
        ref={canvasRef}
        aria-label="Game board: move the fork to bounce the fruit into the pastries"
        className="pointer-events-none absolute inset-0 size-full"
      />
    </main>
  )
}
