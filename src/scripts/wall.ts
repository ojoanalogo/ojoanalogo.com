import { allowCanvasCors } from '../types/photos';
import type { WallPhoto } from '../types/wall';

/**
 * Proximity wall — an endless, pannable plane of photographs.
 *
 * A staggered grid of tiles lives on a torus slightly larger than the
 * viewport. Panning moves the plane; tiles that leave one edge re-enter on the
 * opposite side and, because every tile tracks which *virtual* cell it is
 * showing, they pick a fresh photo as they wrap — so the plane never visibly
 * repeats as long as the archive is larger than one screen.
 *
 * Each frame, a tile's scale is driven by its distance to the focal point
 * (viewport centre, nudged toward the pointer): frames bloom as they approach
 * the middle and recede toward the edges.
 */

interface WallOptions {
  variant: 'full' | 'contained';
  /** Pan the plane slowly on its own (used by the contained About wall). */
  drift?: boolean;
  /** Translate wheel/trackpad gestures into panning. */
  captureWheel?: boolean;
  /** When false, skip pointer/keyboard open (decorative backdrop). */
  interactive?: boolean;
  onOpen?: (photoIndex: number, rect: DOMRect, src: string) => void;
  onMove?: (x: number, y: number) => void;
  /** Announce the frame under the focal point (screen readers). */
  onCentre?: (photoIndex: number, alt: string) => void;
}

interface Tile {
  el: HTMLDivElement;
  img: HTMLImageElement;
  col: number;
  row: number;
  /** Position on the plane relative to the plane's centre, at zero offset. */
  gx: number;
  gy: number;
  /** Virtual cell currently shown (changes as the tile wraps). */
  vc: number;
  vr: number;
  photo: number;
  w: number;
  h: number;
  requested: boolean;
  /** Failed downloads of the current photo, and the pending retry timer. */
  retries: number;
  retryTimer: number;
  delay: number;
  sx: number;
  sy: number;
  s: number;
}

/** Soft proximity bloom — enough depth without tiles pulsing as you move. */
const MIN_SCALE = 0.92;
const MAX_SCALE = 1.1;
const INTRO_MS = 950;
const DRAG_THRESHOLD = 5;
/** A dropped download leaves the frame blank; retry with growing pauses. */
const MAX_RETRIES = 3;
const RETRY_MS = 800;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const smoothstep = (t: number) => t * t * (3 - 2 * t);
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const mod = (v: number, n: number) => ((v % n) + n) % n;

export const wallRegistry = new WeakMap<HTMLElement, ProximityWall>();

/**
 * Photo index for virtual cell (c, r) is `(c + r * step) mod n`. Repeats of a
 * frame then sit on a lattice; pick the step whose nearest repeat is farthest
 * away on the staggered grid (rows are offset by half a column and spaced at
 * ~0.665 of a column).
 */
function spreadStep(n: number) {
  if (n < 3) return 1;
  let best = 1;
  let bestScore = -1;
  for (let s = 1; s < n; s++) {
    let nearest = Infinity;
    for (let dr = -10; dr <= 10; dr++) {
      for (let dc = -14; dc <= 14; dc++) {
        if ((!dr && !dc) || mod(dc + dr * s, n) !== 0) continue;
        const off = dr % 2 ? 0.5 : 0;
        const dx = Math.min(Math.abs(dc + off), Math.abs(dc - off));
        nearest = Math.min(nearest, Math.hypot(dx, dr * 0.665));
      }
    }
    if (nearest > bestScore) {
      bestScore = nearest;
      best = s;
    }
  }
  return best;
}

export class ProximityWall {
  readonly photos: WallPhoto[];
  private readonly root: HTMLElement;
  private readonly layer: HTMLElement;
  private readonly opts: WallOptions;
  private readonly ac = new AbortController();
  private readonly ro: ResizeObserver;
  private io: IntersectionObserver | null = null;

  private tiles: Tile[] = [];
  private aspects: number[];
  private step = 1;

  private cols = 0;
  private rows = 0;
  private colStep = 0;
  private rowStep = 0;
  private baseH = 0;
  private worldW = 1;
  private worldH = 1;
  private vw = 0;
  private vh = 0;
  private halfDiag = 1;

  private cur = { x: 0, y: 0 };
  private target = { x: 0, y: 0 };
  private focus = { x: 0, y: 0 };
  private focusTarget = { x: 0, y: 0 };

  private drag: {
    id: number;
    x0: number;
    y0: number;
    lx: number;
    ly: number;
    lt: number;
    vx: number;
    vy: number;
    active: boolean;
  } | null = null;
  private suppressClick = false;

  private raf = 0;
  private lastT = 0;
  private introStart = 0;
  private introDone = false;
  private paused = false;
  private inView = true;
  private resizeTimer = 0;
  private reduced: boolean;
  private readonly finePointer: boolean;
  private lastCentrePhoto = -1;
  private lastLoupeAt = 0;
  private lastMoveAt = 0;
  private wasMoving = false;
  private readonly motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(root: HTMLElement, photos: WallPhoto[], opts: WallOptions) {
    this.root = root;
    this.photos = photos;
    this.opts = opts;
    this.layer = root.querySelector<HTMLElement>('[data-wall-layer]')!;
    this.aspects = photos.map((p) => p.w / p.h);
    this.reduced = this.motionMq.matches;
    this.finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    this.step = spreadStep(photos.length);

    this.introDone = this.reduced; // must be set before build() hides tiles
    this.measure();
    this.build();
    this.introStart = performance.now();

    this.bind();
    this.ro = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.relayout(), 120);
    });
    this.ro.observe(root);

    if (opts.variant === 'contained') {
      this.io = new IntersectionObserver(([entry]) => {
        this.inView = entry.isIntersecting;
        if (this.inView) this.kick();
      });
      this.io.observe(root);
    }

    wallRegistry.set(root, this);
    this.kick();
  }

  /* ------------------------------------------------------------------ */
  /* Layout                                                              */
  /* ------------------------------------------------------------------ */

  private measure() {
    const rect = this.root.getBoundingClientRect();
    this.vw = Math.max(1, rect.width);
    this.vh = Math.max(1, rect.height);
    this.halfDiag = Math.hypot(this.vw, this.vh) / 2;

    if (this.opts.variant === 'contained') {
      this.colStep = clamp(this.vw * 0.46, 150, 280);
      this.baseH = this.colStep * 0.36;
    } else {
      this.colStep = clamp(this.vw * 0.3, 260, 520);
      this.baseH = clamp(this.colStep * 0.4, 110, 200);
    }
    this.rowStep = this.colStep * 0.665;

    this.cols = Math.ceil(this.vw / this.colStep) + 3;
    this.rows = Math.ceil(this.vh / this.rowStep) + 3;
    if (this.rows % 2) this.rows += 1; // keep the stagger consistent across the seam
    this.worldW = this.cols * this.colStep;
    this.worldH = this.rows * this.rowStep;

    this.focus.x = this.focusTarget.x = this.vw / 2;
    this.focus.y = this.focusTarget.y = this.vh / 2;
  }

  private photoFor(vc: number, vr: number) {
    return mod(vc + vr * this.step, this.photos.length);
  }

  private build() {
    this.layer.replaceChildren();
    this.tiles = [];
    const frag = document.createDocumentFragment();

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const el = document.createElement('div');
        el.className = 'wall-tile';
        el.setAttribute('aria-hidden', 'true');
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        el.append(img);
        frag.append(el);

        const gx = (col - this.cols / 2) * this.colStep + (row % 2 ? this.colStep / 2 : 0);
        const gy = (row - this.rows / 2) * this.rowStep;
        const d = Math.hypot(gx, gy) / this.halfDiag;
        const tile: Tile = {
          el,
          img,
          col,
          row,
          gx,
          gy,
          vc: Number.NaN,
          vr: Number.NaN,
          photo: -1,
          w: 0,
          h: 0,
          requested: false,
          retries: 0,
          retryTimer: 0,
          delay: 80 + d * 520 + Math.random() * 90,
          sx: 0,
          sy: 0,
          s: 1,
        };
        if (!this.introDone) el.style.opacity = '0';
        img.addEventListener('load', () => this.onTileLoad(tile), { signal: this.ac.signal });
        img.addEventListener('error', () => this.onTileError(tile), { signal: this.ac.signal });
        this.tiles.push(tile);
      }
    }

    this.layer.append(frag);
  }

  /**
   * First load of an unsized (R2) frame tells us its real aspect ratio. The
   * viewer may have measured it first, so always reconcile with the record.
   */
  private onTileLoad(tile: Tile) {
    tile.el.classList.add('is-loaded');
    // A resting loupe over this tile has nothing drawn yet.
    window.dispatchEvent(new CustomEvent('preview-loupe:invalidate'));
    const p = this.photos[tile.photo];
    const { naturalWidth: w, naturalHeight: h } = tile.img;
    if (!p.sized && w && h) {
      p.w = w;
      p.h = h;
      p.sized = true;
    }
    const aspect = p.w / p.h;
    if (Math.abs(aspect - this.aspects[tile.photo]) < 0.005) return;
    this.aspects[tile.photo] = aspect;
    for (const t of this.tiles) if (t.photo === tile.photo) this.sizeTile(t);
    this.kick();
  }

  private sizeTile(t: Tile) {
    // Size by long edge so portraits aren't skinny stamps next to landscapes.
    const aspect = this.aspects[t.photo];
    const long = this.baseH * 1.5;
    if (aspect >= 1) {
      t.w = long;
      t.h = long / aspect;
    } else {
      t.h = long;
      t.w = long * aspect;
    }
    t.el.style.width = `${t.w}px`;
    t.el.style.height = `${t.h}px`;
    t.s = Number.NaN; // force a transform write next frame (size changed)
  }

  private assign(t: Tile, vc: number, vr: number) {
    t.vc = vc;
    t.vr = vr;
    const photo = this.photoFor(vc, vr);
    if (photo === t.photo) return;
    t.photo = photo;
    t.requested = false;
    t.retries = 0;
    window.clearTimeout(t.retryTimer);
    t.el.classList.remove('is-loaded');
    t.img.removeAttribute('src');
    const p = this.photos[photo];
    const caption = [p?.album?.title, p?.label].filter(Boolean).join(' · ');
    if (caption) t.img.dataset.caption = caption;
    else delete t.img.dataset.caption;
    this.sizeTile(t);
  }

  /** Try the same frame again after a failed download, a few times, then give up. */
  private onTileError(tile: Tile) {
    if (!tile.requested || tile.retries >= MAX_RETRIES) return;
    const photo = tile.photo;
    const wait = RETRY_MS * 2 ** tile.retries;
    tile.retries += 1;
    window.clearTimeout(tile.retryTimer);
    tile.retryTimer = window.setTimeout(() => {
      if (this.ac.signal.aborted || tile.photo !== photo || !tile.requested) return;
      tile.img.removeAttribute('src');
      this.request(tile);
    }, wait);
  }

  private request(t: Tile) {
    const p = this.photos[t.photo];
    t.requested = true;
    // R2 frames must be CORS-enabled or the loupe canvas taints on sample.
    allowCanvasCors(t.img, p.src);
    t.img.src = p.src;
  }

  private relayout() {
    const { cols, rows } = this;
    const prevW = this.vw;
    const prevH = this.vh;
    this.measure();
    if (cols !== this.cols || rows !== this.rows) {
      this.build();
    } else {
      for (const t of this.tiles) {
        t.gx = (t.col - this.cols / 2) * this.colStep + (t.row % 2 ? this.colStep / 2 : 0);
        t.gy = (t.row - this.rows / 2) * this.rowStep;
        if (t.photo >= 0) this.sizeTile(t);
      }
    }
    if (prevW !== this.vw || prevH !== this.vh) this.kick();
  }

  /* ------------------------------------------------------------------ */
  /* Input                                                               */
  /* ------------------------------------------------------------------ */

  private bind() {
    const { signal } = this.ac;
    const root = this.root;
    const interactive = this.opts.interactive !== false;

    const onMotion = () => {
      this.reduced = this.motionMq.matches;
      this.kick();
    };
    this.motionMq.addEventListener('change', onMotion, { signal });

    if (interactive) {
      root.addEventListener('pointerdown', (e) => this.onDown(e), { signal });
      root.addEventListener('pointermove', (e) => this.onMove(e), { signal });
      root.addEventListener('pointerup', (e) => this.onUp(e), { signal });
      root.addEventListener('pointercancel', (e) => this.onUp(e), { signal });
      root.addEventListener(
        'pointerleave',
        () => {
          this.focusTarget.x = this.vw / 2;
          this.focusTarget.y = this.vh / 2;
          this.kick();
        },
        { signal },
      );
      root.addEventListener('click', (e) => this.onClick(e), { signal });
      root.addEventListener('keydown', (e) => this.onKey(e), { signal });
      root.addEventListener('dragstart', (e) => e.preventDefault(), { signal });
    }

    if (interactive && this.opts.captureWheel !== false) {
      root.addEventListener(
        'wheel',
        (e) => {
          if (e.ctrlKey) return; // pinch-zoom gesture: the browser handles zoom
          e.preventDefault();
          const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.vh : 1;
          let dx = e.deltaX * unit;
          let dy = e.deltaY * unit;
          if (e.shiftKey && !dx) [dx, dy] = [dy, 0];
          this.target.x -= dx;
          this.target.y -= dy;
          this.kick();
        },
        { signal, passive: false },
      );
    }

    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) this.kick();
      },
      { signal },
    );
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 || this.paused) return;
    if (document.querySelector('[data-preview-loupe]')?.classList.contains('is-held')) return;
    this.suppressClick = false;
    this.drag = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      lt: e.timeStamp,
      vx: 0,
      vy: 0,
      active: false,
    };
  }

  private onMove(e: PointerEvent) {
    const rect = this.root.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    // Released outside the wall before the drag started: no pointerup reached us.
    if (this.drag && !this.drag.active && e.buttons === 0) this.drag = null;

    const d = this.drag;
    if (d && d.id === e.pointerId) {
      if (!d.active && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > DRAG_THRESHOLD) {
        d.active = true;
        this.suppressClick = true;
        try {
          this.root.setPointerCapture(e.pointerId);
        } catch {
          /* pointer already released */
        }
      }
      if (d.active) {
        const dx = e.clientX - d.lx;
        const dy = e.clientY - d.ly;
        const dt = Math.max(1, e.timeStamp - d.lt);
        // Exponential moving average of velocity (px/ms) for the release fling.
        d.vx = d.vx * 0.6 + (dx / dt) * 0.4;
        d.vy = d.vy * 0.6 + (dy / dt) * 0.4;
        this.target.x += dx;
        this.target.y += dy;
      }
      d.lx = e.clientX;
      d.ly = e.clientY;
      d.lt = e.timeStamp;
    }

    if (this.finePointer && e.pointerType === 'mouse') {
      // Keep the bloom near centre — only a light nudge toward the pointer.
      this.focusTarget.x = this.vw / 2 + (px - this.vw / 2) * 0.14;
      this.focusTarget.y = this.vh / 2 + (py - this.vh / 2) * 0.14;
    }
    this.kick();
  }

  private onUp(e: PointerEvent) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    if (d.active) {
      // Ignore stale velocity if the pointer rested before release.
      const idle = e.timeStamp - d.lt > 80;
      if (!this.reduced && !idle) {
        this.target.x += clamp(d.vx * 260, -1400, 1400);
        this.target.y += clamp(d.vy * 260, -1400, 1400);
      }
    }
    this.kick();
  }

  private onClick(e: MouseEvent) {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    const tileEl = (e.target as Element | null)?.closest<HTMLElement>('.wall-tile');
    const tile = tileEl ? this.tiles.find((t) => t.el === tileEl) : undefined;
    if (tile) this.open(tile);
  }

  private onKey(e: KeyboardEvent) {
    if (this.paused) return;
    const stepX = this.colStep;
    const stepY = this.rowStep;
    switch (e.key) {
      case 'ArrowLeft':
        this.target.x += stepX;
        break;
      case 'ArrowRight':
        this.target.x -= stepX;
        break;
      case 'ArrowUp':
        this.target.y += stepY;
        break;
      case 'ArrowDown':
        this.target.y -= stepY;
        break;
      case 'Enter':
      case ' ': {
        const t = this.centreTile();
        if (t) this.open(t);
        break;
      }
      default:
        return;
    }
    e.preventDefault();
    this.kick();
  }

  private open(t: Tile) {
    if (t.photo < 0) return;
    if (!t.requested) this.request(t);
    const rect = t.img.getBoundingClientRect();
    this.opts.onOpen?.(t.photo, rect, t.img.currentSrc || t.img.src);
  }

  private centreTile() {
    let best: Tile | undefined;
    for (const t of this.tiles) if (!best || t.s > best.s) best = t;
    return best;
  }

  /** Loupe canvas warp is expensive — cap while flinging, sharpen on settle. */
  private notifyLoupe(force: boolean) {
    const now = performance.now();
    // ~30 Hz while moving (was ~15 Hz); settle always forces a final paint.
    if (!force && now - this.lastLoupeAt < 32) return;
    this.lastLoupeAt = now;
    window.dispatchEvent(new CustomEvent('preview-loupe:invalidate'));
  }

  /* ------------------------------------------------------------------ */
  /* Frame loop                                                          */
  /* ------------------------------------------------------------------ */

  private kick() {
    if (this.raf || this.paused) return;
    this.lastT = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number) => {
    this.raf = 0;
    const dt = this.lastT ? Math.min(64, now - this.lastT) : 16.667;
    this.lastT = now;
    const ease = (base: number) => (this.reduced ? 1 : 1 - Math.pow(1 - base, dt / 16.667));

    const drifting =
      !!this.opts.drift && !this.reduced && this.inView && !this.drag && !document.hidden;
    if (drifting) {
      this.target.x -= 0.018 * dt;
      this.target.y -= 0.006 * dt;
    }

    const a = ease(this.drag?.active ? 0.38 : 0.085);
    this.cur.x += (this.target.x - this.cur.x) * a;
    this.cur.y += (this.target.y - this.cur.y) * a;

    const fa = ease(0.035);
    this.focus.x += (this.focusTarget.x - this.focus.x) * fa;
    this.focus.y += (this.focusTarget.y - this.focus.y) * fa;

    const introT = now - this.introStart;
    let introRunning = false;
    const margin = 260;

    for (const t of this.tiles) {
      // Where is this tile on the endless plane, and which virtual cell is it?
      const wx = t.gx + this.cur.x + this.worldW / 2;
      const wy = t.gy + this.cur.y + this.worldH / 2;
      const cycleX = Math.floor(wx / this.worldW);
      const cycleY = Math.floor(wy / this.worldH);
      const sx = this.vw / 2 + (wx - cycleX * this.worldW) - this.worldW / 2;
      const sy = this.vh / 2 + (wy - cycleY * this.worldH) - this.worldH / 2;

      const vc = t.col - cycleX * this.cols;
      const vr = t.row - cycleY * this.rows;
      if (vc !== t.vc || vr !== t.vr) this.assign(t, vc, vr);

      const dist = Math.hypot(sx - this.focus.x, sy - this.focus.y) / this.halfDiag;
      let s =
        MIN_SCALE + (MAX_SCALE - MIN_SCALE) * smoothstep(clamp(1 - (dist - 0.12) / 0.88, 0, 1));

      if (!this.introDone) {
        const p = clamp((introT - t.delay) / INTRO_MS, 0, 1);
        if (p < 1) introRunning = true;
        const e = easeOutExpo(p);
        s *= 0.5 + 0.5 * e;
        t.el.style.opacity = e.toFixed(3);
      }

      if (!t.requested) {
        const hw = (t.w * s) / 2 + margin;
        const hh = (t.h * s) / 2 + margin;
        if (sx + hw > 0 && sx - hw < this.vw && sy + hh > 0 && sy - hh < this.vh) this.request(t);
      }

      if (sx !== t.sx || sy !== t.sy || s !== t.s) {
        const ss = s.toFixed(4);
        t.el.style.transform = `translate3d(${(sx - t.w / 2).toFixed(2)}px, ${(sy - t.h / 2).toFixed(2)}px, 0) scale(${ss})`;
        t.sx = sx;
        t.sy = sy;
        t.s = s;
      }
    }

    if (!this.introDone && !introRunning) {
      this.introDone = true;
      for (const t of this.tiles) t.el.style.removeProperty('opacity');
    }

    const planeMoving =
      Math.abs(this.target.x - this.cur.x) > 0.05 ||
      Math.abs(this.target.y - this.cur.y) > 0.05 ||
      !!this.drag?.active ||
      drifting;
    const focusMoving =
      Math.abs(this.focusTarget.x - this.focus.x) > 0.1 ||
      Math.abs(this.focusTarget.y - this.focus.y) > 0.1;
    const moving = planeMoving || focusMoving;

    // HUD coords ~10 Hz while moving.
    if (this.opts.onMove && (!moving || now - this.lastMoveAt > 100)) {
      this.lastMoveAt = now;
      this.opts.onMove(this.cur.x, this.cur.y);
    }

    if (this.opts.onCentre) {
      const centre = this.centreTile();
      if (centre && centre.photo >= 0 && centre.photo !== this.lastCentrePhoto) {
        this.lastCentrePhoto = centre.photo;
        this.opts.onCentre(centre.photo, this.photos[centre.photo].alt);
      }
    }

    // Loupe: sparse samples during motion, one sharp refresh on settle.
    if (moving) {
      this.notifyLoupe(false);
      this.wasMoving = true;
    } else if (this.wasMoving) {
      this.wasMoving = false;
      this.notifyLoupe(true);
    }

    if (moving || !this.introDone) {
      this.raf = requestAnimationFrame(this.frame);
    } else {
      this.cur.x = this.target.x;
      this.cur.y = this.target.y;
    }
  };

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                           */
  /* ------------------------------------------------------------------ */

  pause() {
    this.paused = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  resume() {
    this.paused = false;
    this.relayout();
    this.kick();
  }

  destroy() {
    this.pause();
    this.ac.abort();
    for (const t of this.tiles) window.clearTimeout(t.retryTimer);
    this.ro.disconnect();
    this.io?.disconnect();
    window.clearTimeout(this.resizeTimer);
    wallRegistry.delete(this.root);
  }
}
