import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import QRCode from 'qrcode';
import type { Random } from './random.ts';

export type DocumentKind = 'invoice' | 'letter' | 'receipt' | 'form';

/** Flat, undistorted document artwork. Corner marks sit close to the edge to expose clipping. */
export interface FlatDocument {
  canvas: Canvas;
  aspect: number;
  id: string;
}

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Encodes 12 digits as an EAN-13 bar pattern, adding the check digit. */
export function ean13(digits12: string): { code: string; bars: string } {
  const sum = [...digits12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  const code = digits12 + ((10 - (sum % 10)) % 10);
  const parity = EAN_PARITY[Number(code[0])]!;
  const invert = (s: string): string => [...s].map((c) => (c === '0' ? '1' : '0')).join('');
  let bars = '101';
  for (let i = 1; i <= 6; i++) {
    const l = EAN_L[Number(code[i])]!;
    bars += parity[i - 1] === 'L' ? l : [...invert(l)].reverse().join('');
  }
  bars += '01010';
  for (let i = 7; i <= 12; i++) bars += invert(EAN_L[Number(code[i])]!);
  return { code, bars: bars + '101' };
}

function drawBarcode(c: SKRSContext2D, digits: string, x: number, y: number, unit: number, h: number): void {
  c.fillStyle = '#111';
  [...ean13(digits).bars].forEach((bit, i) => bit === '1' && c.fillRect(x + i * unit, y, unit, h));
}

function drawQr(c: SKRSContext2D, text: string, x: number, y: number, size: number): void {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const cell = size / modules.size;
  c.fillStyle = '#111';
  for (let r = 0; r < modules.size; r++)
    for (let k = 0; k < modules.size; k++)
      if (modules.get(r, k)) c.fillRect(x + k * cell, y + r * cell, cell + 0.3, cell + 0.3);
}

/** Security-style guilloche border near the page edge plus a faint pattern, as on some tax invoices. */
function drawFrame(c: SKRSContext2D, W: number, H: number, r: Random): void {
  const edge = W * r.range(0.022, 0.04);
  const band = W * r.range(0.02, 0.035);
  const colour = r.pick(['#5a68b8', '#4d7f6a', '#8a5560']);
  c.strokeStyle = '#e6e6ea';
  c.lineWidth = 2;
  for (let y = edge + band + 20; y < H - edge - band; y += 26)
    for (let x = edge + band + 14; x < W - edge - band - 10; x += 26) c.strokeRect(x, y, 12, 16);
  c.strokeStyle = colour;
  for (const [k, width] of [[0, 2], [band, 5], [band + 9, 2]] as const) {
    c.lineWidth = width;
    c.strokeRect(edge + k, edge + k, W - 2 * (edge + k), H - 2 * (edge + k));
  }
  c.lineWidth = 1.4;
  for (let x = edge; x < W - edge - band; x += 9)
    for (const y of [edge, H - edge - band]) {
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + band, y + band); c.moveTo(x + band, y); c.lineTo(x, y + band); c.stroke();
    }
  for (let y = edge; y < H - edge - band; y += 9)
    for (const x of [edge, W - edge - band]) {
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + band, y + band); c.moveTo(x + band, y); c.lineTo(x, y + band); c.stroke();
    }
}

const WORDS = 'delivery payment service quantity order total account storage office paper annual client contract schedule material balance transport signed received amount notice period supply'.split(' ');
const phrase = (r: Random, n: number): string => Array.from({ length: n }, () => r.pick(WORDS)).join(' ');

export function drawDocument(kind: DocumentKind, id: string, r: Random, paper = '#fbfaf7', frame = false): FlatDocument {
  const W = kind === 'receipt' ? 560 : 1100;
  const aspect = kind === 'receipt' ? r.range(0.36, 0.5) : kind === 'form' ? 8.5 / 11 : 210 / 297;
  const H = Math.round(W / aspect);
  const canvas = createCanvas(W, H);
  const c = canvas.getContext('2d');
  c.fillStyle = paper;
  c.fillRect(0, 0, W, H);

  // Coloured corner marks 1.2% from the edge: TL red, TR green, BR blue, BL magenta.
  const inset = W * 0.012;
  const mark = W * 0.022;
  (['#d01818', '#12912f', '#1c3fd0', '#c018b8'] as const).forEach((colour, i) => {
    c.fillStyle = colour;
    c.fillRect(i === 0 || i === 3 ? inset : W - inset - mark, i < 2 ? inset : H - inset - mark, mark, mark);
  });

  if (frame) drawFrame(c, W, H, r);
  const m = W * (frame ? 0.105 : 0.075);
  const accent = r.pick(['#14408c', '#a31d24', '#1f6b3a', '#3c3c44']);
  const body = '#222';
  const line = (text: string, x: number, y: number, size: number, colour = body, weight = ''): void => {
    c.fillStyle = colour;
    c.font = `${weight} ${size}px Arial`;
    c.fillText(text, x, y);
  };

  if (kind === 'receipt') {
    line('CITY MARKET', m, 80, 44, body, 'bold');
    line(phrase(r, 3), m, 115, 22);
    let y = 170;
    const bottom = H - 330;
    while (y < bottom) {
      line(phrase(r, 2), m, y, 23);
      line(r.range(1, 90).toFixed(2), W - m - 80, y, 23);
      y += 38;
    }
    c.fillStyle = body;
    c.fillRect(m, y - 8, W - 2 * m, 3);
    line('TOTAL', m, y + 34, 34, body, 'bold');
    line(r.range(50, 400).toFixed(2), W - m - 120, y + 34, 34, body, 'bold');
    drawQr(c, id, W / 2 - 75, y + 65, 150);
    drawBarcode(c, '400638133393', W / 2 - 95, y + 235, 2, 50);
    return { canvas, aspect: W / H, id };
  }

  // Letterhead with a logo block.
  c.fillStyle = accent;
  c.beginPath();
  c.arc(m + 45, 120, 45, 0, 7);
  c.fill();
  line('NORTHGATE SUPPLY', m + 110, 118, 38, accent, 'bold');
  line(phrase(r, 5), m + 110, 150, 20, '#555');
  drawQr(c, id, W - m - 170, 70, 170);

  if (kind === 'letter') {
    let y = 330;
    while (y < H - 330) {
      for (let i = 0; i < r.int(3, 6) && y < H - 330; i++, y += 36) line(phrase(r, r.int(8, 10)).slice(0, 78), m, y, 23);
      y += 28;
    }
  } else {
    line(kind === 'form' ? 'Delivery form' : 'Tax invoice', m, 285, 46, body, 'bold');
    const top = 330;
    const rows = r.int(9, 15);
    const rowH = Math.min(62, (H - 330 - top) / (rows + 1));
    c.fillStyle = accent;
    c.fillRect(m, top, W - 2 * m, rowH);
    line('Description', m + 14, top + rowH * 0.65, 24, '#fff', 'bold');
    line('Amount', W - m - 130, top + rowH * 0.65, 24, '#fff', 'bold');
    c.strokeStyle = '#555';
    c.lineWidth = 2;
    for (let i = 1; i <= rows; i++) {
      c.strokeRect(m, top + rowH * i, W - 2 * m, rowH);
      line(phrase(r, 4), m + 14, top + rowH * (i + 0.65), 22);
      line(r.range(10, 9000).toFixed(2), W - m - 130, top + rowH * (i + 0.65), 22);
    }
    c.beginPath();
    c.moveTo(W - m - 160, top + rowH);
    c.lineTo(W - m - 160, top + rowH * (rows + 1));
    c.stroke();
  }

  // Signature, stamp and a 1D barcode near the foot of the page.
  c.strokeStyle = '#1a2f8a';
  c.lineWidth = 4;
  c.beginPath();
  c.moveTo(m, H - 150);
  for (let i = 1; i < 9; i++) c.quadraticCurveTo(m + i * 34 - 17, H - 150 + r.range(-60, 50), m + i * 34, H - 150);
  c.stroke();
  c.strokeStyle = '#b3262e';
  c.lineWidth = 6;
  c.strokeRect(W / 2 - 70, H - 215, 190, 80);
  line('PAID', W / 2 - 25, H - 158, 44, '#b3262e', 'bold');
  drawBarcode(c, '400638133393', W - m - 285, H - 225, 3, 110);
  return { canvas, aspect: W / H, id };
}
