import { createCanvas, type Canvas } from '@napi-rs/canvas';
import type { CV } from '../../src/core/cv.ts';
import type { Quad, RgbaImage } from '../../src/core/types.ts';
import { drawDocument, type DocumentKind } from './documents.ts';
import { Random } from './random.ts';
import { noiseField, projectPage, renderScene, type Field, type Rgb, type Sheet } from './scene.ts';

export type Group = 'clear' | 'hard' | 'negative';
export type Surface = 'dark-wood' | 'light-wood' | 'grey-desk' | 'white-desk' | 'pattern' | 'light-display';

export interface Scenario {
  name: string;
  group: Group;
  description: string;
}

/**
 * clear: a visible, non-overlapping page. The 95% target applies here.
 * hard: detection may fail, but must then ask for review.
 * negative: nothing should ever be accepted.
 */
export const SCENARIOS: Scenario[] = [
  { name: 'angled-invoice', group: 'clear', description: 'Invoice on wood, strong perspective' },
  { name: 'receipt', group: 'clear', description: 'Small, narrow receipt' },
  { name: 'large-invoice', group: 'clear', description: 'Page that nearly fills the frame' },
  { name: 'rotated', group: 'clear', description: 'Page rotated by any angle' },
  { name: 'dark-background', group: 'clear', description: 'Page on a dark surface' },
  { name: 'patterned', group: 'clear', description: 'Checks, stripes, dots or tiles' },
  { name: 'low-resolution', group: 'clear', description: '640 px photo with heavy JPEG loss' },
  { name: 'light-display', group: 'clear', description: 'Invoice on a lit display with a dark bezel' },
  { name: 'cluttered', group: 'clear', description: 'Phone, pen and mug beside the page' },
  { name: 'framed-page', group: 'clear', description: 'Page with an ornate printed border' },
  { name: 'white-counter', group: 'hard', description: 'Bordered page on a white shop counter with a box and price card' },
  { name: 'white-on-white', group: 'hard', description: 'White page on a white desk' },
  { name: 'shadowed', group: 'hard', description: 'Hard cast shadow across the page' },
  { name: 'crumpled', group: 'hard', description: 'Creased paper with uneven edges' },
  { name: 'overlapping', group: 'hard', description: 'Page lying on top of another page' },
  { name: 'no-document', group: 'negative', description: 'Desk, phone and objects, no page' },
  { name: 'empty-display', group: 'negative', description: 'Lit display with nothing on it' },
  { name: 'cut-off', group: 'negative', description: 'Page runs out of the photo' },
];

export interface Sample {
  scenario: Scenario;
  seed: number;
  image: RgbaImage;
  jpeg: Buffer;
  /** True corners of the target page, or null for scenes without one complete page. */
  truth: Quad | null;
  /** True width / height of the page. */
  aspect: number;
  id: string;
}

const clamp = (v: number): number => Math.max(0, Math.min(255, v));
const shade = (c: Rgb, d: number): Rgb => [clamp(c[0] + d), clamp(c[1] + d), clamp(c[2] + d)];

function surface(kind: Surface, r: Random, w: number, h: number): (x: number, y: number) => Rgb {
  const grain = noiseField(r, w / 3, h / 160, w, h);
  const fine = noiseField(r, w / 12, 3, w, h);
  const blotch = noiseField(r, w / 5, h / 5, w, h);
  switch (kind) {
    case 'dark-wood':
    case 'light-wood': {
      const base: Rgb = kind === 'dark-wood' ? [92, 58, 38] : [196, 160, 118];
      const planks = r.range(0.2, 0.35) * h;
      return (x, y) => shade(base, grain(x, y) * 18 + fine(x, y) * 8 + blotch(x, y) * 8 - (y % planks < 3 ? 35 : 0));
    }
    case 'grey-desk': {
      const g = r.range(70, 150);
      return (x, y) => shade([g, g + 3, g + 8], blotch(x, y) * 10 + fine(x, y) * 3);
    }
    case 'white-desk': {
      const g = r.range(222, 238);
      const tint = r.range(-4, 4);
      return (x, y) => shade([g + tint, g, g - tint], blotch(x, y) * 4);
    }
    case 'pattern': {
      const a: Rgb = r.pick<Rgb>([[60, 88, 140], [150, 60, 60], [70, 120, 90], [205, 196, 180]]);
      const b: Rgb = r.pick<Rgb>([[225, 220, 208], [180, 170, 150], [40, 44, 60]]);
      const s = r.range(28, 80) * (w / 1600);
      const t = r.range(0, Math.PI / 2);
      const [ca, sa] = [Math.cos(t), Math.sin(t)];
      const style = r.int(0, 3);
      return (x, y) => {
        const u = x * ca + y * sa;
        const v = -x * sa + y * ca;
        const cu = ((u / s) % 1 + 1) % 1;
        const cw = ((v / s) % 1 + 1) % 1;
        const on =
          style === 0 ? (Math.floor(u / s) + Math.floor(v / s)) % 2 === 0
          : style === 1 ? cu < 0.4
          : style === 2 ? Math.hypot(cu - 0.5, cw - 0.5) < 0.28
          : cu < 0.08 || cw < 0.08;
        return shade(on ? a : b, blotch(x, y) * 8);
      };
    }
    case 'light-display': {
      // A lit panel, slightly off-axis, with a dark bezel and a dim room behind it.
      const l = w * r.range(0.04, 0.1);
      const top = h * r.range(0.04, 0.09);
      const slant = r.range(-0.03, 0.03);
      const bezel = w * 0.018;
      const g = r.range(214, 236);
      return (x, y) => {
        const u = x + y * slant;
        const v = y - x * slant;
        const inside = Math.min(u - l, w - l - u, v - top, h - top - v);
        if (inside > bezel) return shade([g - 6, g, g + 6], blotch(x, y) * 4);
        if (inside > 0) return [28, 29, 32];
        return shade([112, 106, 100], blotch(x, y) * 14);
      };
    }
  }
}

function object(draw: (c: ReturnType<Canvas['getContext']>, w: number, h: number) => void, w: number, h: number): Canvas {
  const canvas = createCanvas(w, h);
  draw(canvas.getContext('2d'), w, h);
  return canvas;
}

const phone = (): Canvas =>
  object((c, w, h) => {
    c.fillStyle = '#17181c';
    c.beginPath();
    c.roundRect(0, 0, w, h, 34);
    c.fill();
    c.fillStyle = '#2b3140';
    c.fillRect(14, 40, w - 28, h - 80);
  }, 240, 480);
const pen = (): Canvas =>
  object((c, w, h) => {
    c.fillStyle = '#1c3d8f';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#c9ccd4';
    c.fillRect(0, 0, w, 40);
  }, 22, 420);
const mug = (): Canvas =>
  object((c, w) => {
    c.fillStyle = '#e8e4da';
    c.beginPath();
    c.arc(w / 2, w / 2, w / 2 - 2, 0, 7);
    c.fill();
    c.fillStyle = '#4a2c1a';
    c.beginPath();
    c.arc(w / 2, w / 2, w / 2 - 22, 0, 7);
    c.fill();
  }, 240, 240);

function place(canvas: Canvas, r: Random, w: number, h: number, cx: number, cy: number, scale: number): Sheet {
  const roll = r.range(0, 360);
  const size = (canvas.height * scale) / Math.min(w, h);
  const aspect = canvas.width / canvas.height;
  const t = (roll * Math.PI) / 180;
  const bw = Math.abs(aspect * Math.cos(t)) + Math.abs(Math.sin(t));
  const bh = Math.abs(aspect * Math.sin(t)) + Math.abs(Math.cos(t));
  const fill = (size * Math.min(w, h)) / Math.min(w / bw, h / bh);
  return {
    canvas,
    corners: projectPage(aspect, { pitch: 0, yaw: 0, roll, fill, offset: { x: cx - 0.5, y: cy - 0.5 } }, w, h),
    shadow: 0.35,
  };
}

/** Moves the page so all corners keep a small margin inside the frame, shrinking if needed. */
function fitted(aspect: number, r: Random, w: number, h: number, o: { tilt: number; roll: number; fill: [number, number] }): Quad {
  const pitch = r.range(-o.tilt, o.tilt);
  const yaw = r.range(-o.tilt, o.tilt);
  const roll = r.range(-o.roll, o.roll);
  let fill = r.range(o.fill[0], o.fill[1]);
  const margin = Math.max(w, h) * 0.012;
  for (;;) {
    const q = projectPage(aspect, { pitch, yaw, roll, fill, offset: { x: 0, y: 0 } }, w, h);
    const xs = q.map((p) => p.x);
    const ys = q.map((p) => p.y);
    const roomX = w - 2 * margin - (Math.max(...xs) - Math.min(...xs));
    const roomY = h - 2 * margin - (Math.max(...ys) - Math.min(...ys));
    if (roomX >= 0 && roomY >= 0) {
      const dx = margin - Math.min(...xs) + roomX * r.range(0.2, 0.8);
      const dy = margin - Math.min(...ys) + roomY * r.range(0.2, 0.8);
      return q.map((p) => ({ x: p.x + dx, y: p.y + dy })) as Quad;
    }
    fill *= 0.96;
  }
}

export async function makeSample(cv: CV, name: string, seed: number, longSide = 1600): Promise<Sample> {
  const scenario = SCENARIOS.find((s) => s.name === name);
  if (!scenario) throw new Error(`Unknown scenario: ${name}`);
  const r = new Random(seed * 7919 + [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7));
  const long = name === 'low-resolution' ? 640 : longSide;
  const portrait = r.next() < 0.75;
  const w = portrait ? long * 0.75 : long;
  const h = portrait ? long : long * 0.75;
  const id = `SMARTSCAN-${name}-${seed}`;

  let kind: DocumentKind = r.pick(['invoice', 'letter', 'form'] as const);
  let ground: Surface = r.pick(['dark-wood', 'light-wood', 'grey-desk'] as const);
  const pose: { tilt: number; roll: number; fill: [number, number] } = { tilt: 14, roll: 12, fill: [0.68, 0.9] };
  let contact = r.range(0.15, 0.4);
  const sheets: Sheet[] = [];
  const extra: Pick<Sheet, 'creases' | 'wobble'> = {};
  let hardShadow = 0;
  let paper = r.pick(['#fbfaf7', '#f6f6f6', '#fdfcf4']);

  switch (name) {
    case 'angled-invoice': kind = 'invoice'; pose.tilt = 32; pose.roll = 20; break;
    case 'receipt': kind = 'receipt'; pose.fill = [0.5, 0.85]; pose.roll = 25; break;
    case 'large-invoice': kind = 'invoice'; pose.fill = [0.93, 1]; pose.tilt = 8; pose.roll = 4; break;
    case 'rotated': pose.roll = 180; pose.fill = [0.7, 0.92]; break;
    case 'dark-background': ground = 'dark-wood'; break;
    case 'patterned': ground = 'pattern'; break;
    case 'light-display': kind = 'invoice'; ground = 'light-display'; pose.fill = [0.5, 0.72]; contact = r.range(0.14, 0.35); break;
    case 'white-counter': kind = 'invoice'; ground = 'white-desk'; contact = r.range(0.06, 0.2); paper = '#f7f8fc'; pose.fill = [0.7, 0.82]; pose.tilt = 10; break;
    case 'white-on-white': ground = 'white-desk'; contact = r.range(0.05, 0.22); paper = r.pick(['#fbfaf7', '#f6f6f6']); break;
    case 'shadowed': hardShadow = r.range(0.35, 0.62); break;
    case 'crumpled': extra.creases = r.range(9, 20); extra.wobble = r.range(3, 7) * (long / 1600); break;
    case 'overlapping': pose.fill = [0.55, 0.72]; break;
    case 'empty-display': ground = 'light-display'; break;
    case 'no-document': ground = r.pick(['dark-wood', 'light-wood', 'grey-desk', 'white-desk', 'pattern'] as const); break;
  }

  const document = drawDocument(kind, id, r, paper, name === 'framed-page' || name === 'white-counter');
  let corners = fitted(document.aspect, r, w, h, pose);
  const s = long / 1600;
  if (name === 'cluttered' || name === 'no-document') {
    if (name === 'cluttered') corners = fitted(document.aspect, r, w, h, { ...pose, fill: [0.55, 0.7] });
    sheets.push(place(phone(), r, w, h, r.range(0.05, 0.2), r.range(0.1, 0.9), s));
    sheets.push(place(mug(), r, w, h, r.range(0.85, 0.98), r.range(0.05, 0.3), s));
    sheets.push(place(pen(), r, w, h, r.range(0.8, 0.95), r.range(0.6, 0.9), s));
  }
  if (name === 'white-counter') {
    // A white box behind the page and a price card beside it: more straight edges, same colour.
    const block = (colour: string, bw: number, bh: number): Canvas => object((c) => { c.fillStyle = colour; c.fillRect(0, 0, bw, bh); }, bw, bh);
    const box = block('#d2d1cc', 1000, 400);
    const top = { x: r.range(0.35, 0.6), y: r.range(-0.02, 0.02) };
    sheets.push({ canvas: box, corners: projectPage(2.5, { pitch: 0, yaw: 0, roll: r.range(-9, 9), fill: 0.75, offset: { x: top.x - 0.5, y: top.y - 0.5 } }, w, h), shadow: 0.3 });
    sheets.push(place(block('#efeee6', 260, 200), r, w, h, r.range(0.93, 1.02), r.range(0.93, 1.02), s));
  }
  if (name === 'overlapping') {
    const under = drawDocument('letter', `${id}-under`, r, '#f4f3ee');
    const q = projectPage(under.aspect, { pitch: 5, yaw: 4, roll: r.range(12, 40) * r.sign(), fill: 0.75, offset: { x: r.range(-0.1, 0.1), y: r.range(-0.1, 0.1) } }, w, h);
    sheets.push({ canvas: under.canvas, corners: q, shadow: 0.25 });
  }
  if (name === 'cut-off') {
    const push = r.range(0.18, 0.4);
    const horizontal = r.next() < 0.5;
    const dir = r.sign();
    corners = projectPage(document.aspect, { pitch: 6, yaw: 6, roll: r.range(-10, 10), fill: r.range(0.9, 1.1), offset: { x: horizontal ? push * dir : 0, y: horizontal ? 0 : push * dir } }, w, h);
  }
  if (name !== 'no-document' && name !== 'empty-display') sheets.push({ canvas: document.canvas, corners, shadow: contact, ...extra });

  const image = await renderScene(cv, {
    width: w, height: h, sheets,
    background: surface(ground, r, w, h),
    light: lighting(r, w, h, hardShadow),
    blur: r.range(0.5, 1.1) * s,
    noise: name === 'low-resolution' ? r.range(3, 6) : r.range(1.5, 4.5),
    jpegQuality: name === 'low-resolution' ? r.int(55, 70) : r.int(78, 92),
  }, r);
  return { scenario, seed, ...image, truth: scenario.group === 'negative' ? null : corners, aspect: document.aspect, id };
}

/** Directional falloff, vignette and, when asked, a cast shadow with a fairly sharp edge. */
function lighting(r: Random, w: number, h: number, hardShadow: number): Field {
  const a = r.range(0, Math.PI * 2);
  const [ax, ay] = [Math.cos(a), Math.sin(a)];
  const fall = r.range(0.05, 0.22);
  const vignette = r.range(0.04, 0.16);
  const wave = noiseField(r, w / 2, h / 2, w, h);
  const b = r.range(0, Math.PI * 2);
  const [bx, by] = [Math.cos(b), Math.sin(b)];
  const shift = r.range(-0.15, 0.15) * w;
  const soft = r.range(0.006, 0.05) * w;
  return (x, y) => {
    const u = (x - w / 2) / w;
    const v = (y - h / 2) / h;
    let l = 0.96 - fall * (0.5 + u * ax + v * ay) - vignette * 2 * (u * u + v * v) + wave(x, y) * 0.02;
    if (hardShadow) {
      const d = (x - w / 2) * bx + (y - h / 2) * by - shift + wave(x, y) * w * 0.12;
      l *= 1 - hardShadow / (1 + Math.exp(-d / (soft / 3)));
    }
    return l;
  };
}
