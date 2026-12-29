// A small 3D engine for blocks on a slab, drawn on a 2D canvas so it needs no library.
import type { Shape } from "@/lib/measures";
import type { Profile } from "@/lib/health";

type Colour = [number, number, number];
type Mark = [x: number, label: string, value?: string];
export type Scene = { nx: number; nz: number; heights: number[]; colours: Colour[]; marks: Mark[] };

const BLUE: Colour = [31, 51, 255];
const WHITE: Colour = [250, 250, 250];
const INK: Colour = [34, 36, 40];
const GREY: Colour = [150, 154, 160];
const FLOOR: Colour = [176, 180, 185];

const NX = 28;
const NZ = 12;
const TALL = 8.5;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => 1 - (1 - t) ** 4;

function build(nx: number, cell: (i: number, j: number) => [number, Colour], marks: Mark[] = []): Scene {
  const scene: Scene = { nx, nz: NZ, heights: [], colours: [], marks };
  for (let i = 0; i < nx; i++) for (let j = 0; j < NZ; j++) {
    const [height, colour] = cell(i, j);
    scene.heights.push(height);
    scene.colours.push(colour);
  }
  return scene;
}

/** Between two neighbouring readings, or null outside the time they cover. */
function between(readings: [number, number][], hour: number) {
  const next = readings.findIndex(([h]) => h >= hour);
  if (next === -1) return null;
  if (next === 0) return readings[0][0] - hour < 1 ? readings[0][1] : null;
  const [[h0, v0], [h1, v1]] = [readings[next - 1], readings[next]];
  return lerp(v0, v1, (hour - h0) / (h1 - h0 || 1));
}

export function sceneFor(shape: Shape): Scene {
  if (shape.kind === "day") {
    const { readings, low, high } = shape;
    const last = readings.at(-1)?.[0] ?? -1;
    return build(NX, (i) => {
      const hour = ((i + 0.5) / NX) * 24;
      const current = readings.length > 0 && Math.floor((last / 24) * NX) === i;
      const value = current ? readings.at(-1)![1] : between(readings, hour);
      return value === null ? [0.12, FLOOR] : [0.4 + TALL * clamp((value - low) / (high - low || 1), 0, 1), current ? BLUE : WHITE];
    }, [[0.6, "00:00"], [7, "06:00"], [14, "12:00"], [21, "18:00"], [27.4, "24:00"]]);
  }
  const { bars, floor } = shape;
  const wide = bars.length > 7 ? 3 : 4;
  const top = Math.max(...bars.map((b) => b.value ?? 0));
  return build(bars.length * wide, (i, j) => {
    const bar = bars[Math.floor(i / wide)];
    if (i % wide === wide - 1 || j < 2 || j > 9 || bar.value === null) return [0.12, FLOOR];
    return [0.3 + (top > floor ? TALL * clamp((bar.value - floor) / (top - floor), 0, 1) : 0), bar === bars.at(-1) ? BLUE : WHITE];
  }, bars.flatMap((b, i): Mark[] => ((bars.length - 1 - i) % (bars.length > 7 ? 3 : 1) ? [] : [[i * wide + (wide - 1) / 2, b.label, b.value === null ? "–" : b.text]])));
}

/** An activity as a ridge: the blue line is what was recorded, and the sides only fall away from it. */
export function sceneForProfile({ kind, values }: Profile): Scene {
  const low = kind === "height" ? 0 : Math.min(...values) * 0.8;
  const span = Math.max(...values) - low || 1;
  // A flat ride should look flat, so small climbs don't fill the whole height.
  const tall = kind === "height" ? clamp(span / 14, 2.5, TALL) : TALL * 0.8;
  const road = 7;
  return build(NX, (i, j) => {
    const size = values.length / NX;
    const part = values.slice(Math.floor(i * size), Math.max(Math.floor((i + 1) * size), Math.floor(i * size) + 1));
    const height = (part.reduce((a, b) => a + b, 0) / part.length - low) / span;
    const away = Math.abs(j - road);
    const y = 0.5 + tall * height * (j === road ? 1 : Math.max(0.15, 1 - away * 0.11));
    return [y, j === road ? BLUE : height > 0.7 && away < 4 ? WHITE : height > 0.35 ? [214, 217, 221] : GREY];
  }, [[1, "Start"], [27, "Finish"]]);
}

export function createWorld(canvas: HTMLCanvasElement) {
  const c = canvas.getContext("2d")!;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tilt = 0.56;
  let angle = -0.5;
  let w = 0, h = 0, frame = 0, started = 0;
  let now: Scene | null = null, from: Scene | null = null, to: Scene | null = null;

  const rgb = (colour: Colour, k: number) => `rgb(${colour.map((v) => Math.round(clamp(v * k, 0, 255))).join()})`;

  function draw() {
    c.clearRect(0, 0, w, h);
    if (!now || !w) return;
    const { nx, nz, heights, colours, marks } = now;
    const ca = Math.cos(angle), sa = Math.sin(angle), st = Math.sin(tilt), ct = Math.cos(tilt);
    const s = Math.min(w / (Math.hypot(nx, nz) * 1.05), h / ((nx + nz) * 0.36 + 9)) * 0.94;
    const cx = w / 2, cy = h * 0.63;
    const at = (x: number, y: number, z: number): [number, number] => {
      const X = x - nx / 2, Z = z - nz / 2;
      return [cx + (X * ca - Z * sa) * s, cy + (X * sa + Z * ca) * st * s - y * ct * s];
    };
    const face = (points: [number, number][], fill: string) => {
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.fillStyle = c.strokeStyle = fill;
      c.lineWidth = 0.6;
      c.fill();
      c.stroke();
    };
    const box = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, colour: Colour) => {
      const A = [x0, z0], B = [x1, z0], C = [x1, z1], D = [x0, z1];
      const sides: [number[], number[], number, number][] = [[A, B, -ca, 0.66], [B, C, sa, 0.8], [C, D, ca, 0.5], [D, A, -sa, 0.88]];
      for (const [p, q, facing, shade] of sides) {
        if (facing > 0.001) face([at(p[0], y0, p[1]), at(q[0], y0, q[1]), at(q[0], y1, q[1]), at(p[0], y1, p[1])], rgb(colour, shade * (0.86 + 0.14 * facing)));
      }
      face([at(x0, y1, z0), at(x1, y1, z0), at(x1, y1, z1), at(x0, y1, z1)], rgb(colour, 1));
    };

    c.save();
    c.filter = "blur(22px)";
    c.globalAlpha = 0.32;
    face([at(-1, -4.2, -1), at(nx + 1, -4.2, -1), at(nx + 1, -4.2, nz + 1), at(-1, -4.2, nz + 1)], "#23262c");
    c.restore();
    box(-0.5, -0.5, nx + 0.5, nz + 0.5, -1.1, 0, INK);

    // Farthest first, so nearer blocks cover the ones behind.
    const order = heights.map((_, k) => ({ i: Math.floor(k / nz), j: k % nz, k }));
    const depth = (o: { i: number; j: number }) => (o.i + 0.5 - nx / 2) * sa + (o.j + 0.5 - nz / 2) * ca;
    order.sort((a, b) => depth(a) - depth(b));
    for (const { i, j, k } of order) box(i, j, i + 1, j + 1, 0, Math.max(0.06, heights[k]), colours[k]);

    const family = getComputedStyle(canvas).fontFamily;
    c.fillStyle = "#101113";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const roomy = w > 620;
    for (const [x, label, value] of marks) {
      const [px, py] = at(x, -1.1, ca > 0 ? nz + 1.5 : -1.5);
      c.font = `${roomy && value ? 500 : 700} 14px ${family}`;
      c.fillText(label, px, py + (roomy && value ? 28 : 10));
      if (roomy && value) {
        c.font = `700 15px ${family}`;
        c.fillText(value, px, py + 10);
      }
    }
  }

  function step(time: number) {
    if (!now || !from || !to) return;
    const t = Math.min(1, (time - started) / 900);
    for (let k = 0; k < to.heights.length; k++) {
      const delay = (Math.floor(k / to.nz) / to.nx) * 0.45;
      const u = ease(clamp((t - delay) / 0.55, 0, 1));
      now.heights[k] = lerp(from.heights[k], to.heights[k], u);
      now.colours[k] = [0, 1, 2].map((n) => lerp(from!.colours[k][n], to!.colours[k][n], u)) as Colour;
    }
    draw();
    if (t < 1) frame = requestAnimationFrame(step);
  }

  const size = new ResizeObserver(() => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  });
  size.observe(canvas);
  void document.fonts.ready.then(draw);

  let drag: { x: number; angle: number } | null = null;
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, angle };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    angle = drag.angle - (e.clientX - drag.x) * 0.007;
    draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
  canvas.onkeydown = (e) => {
    const turn = { ArrowLeft: -0.15, ArrowRight: 0.15 }[e.key];
    if (!turn) return;
    angle += turn;
    draw();
    e.preventDefault();
  };

  return {
    show(scene: Scene) {
      cancelAnimationFrame(frame);
      const same = now?.nx === scene.nx;
      from = same ? { ...now!, heights: [...now!.heights], colours: [...now!.colours] } : { ...scene, heights: scene.heights.map(() => 0) };
      to = scene;
      now = { ...scene, heights: [...(calm ? scene : from).heights], colours: [...(calm ? scene : from).colours] };
      if (calm) return draw();
      started = performance.now();
      frame = requestAnimationFrame(step);
    },
    stop() {
      cancelAnimationFrame(frame);
      size.disconnect();
    },
  };
}
