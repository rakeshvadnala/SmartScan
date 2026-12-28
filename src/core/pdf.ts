import { PDFDocument } from 'pdf-lib';

export const PAPER_SIZES = {
  a4: { label: 'A4', mm: [210, 297] },
  a3: { label: 'A3', mm: [297, 420] },
  a5: { label: 'A5', mm: [148, 210] },
  letter: { label: 'Letter', mm: [215.9, 279.4] },
  original: { label: 'Original', mm: null },
} as const;
export type PaperSize = keyof typeof PAPER_SIZES;
export type Orientation = 'portrait' | 'landscape';

/** JPEG quality per setting. */
export const QUALITY = { low: 0.6, medium: 0.8, high: 0.93 } as const;
export type Quality = keyof typeof QUALITY;

/** Resolution limit in dots per inch on the page. Null keeps every pixel. */
export const COMPRESSION = { none: null, balanced: 200, strong: 120 } as const;
export type Compression = keyof typeof COMPRESSION;

export interface ExportSettings {
  filename: string;
  paper: PaperSize;
  /** Ignored for the original size, where every page follows its own scan. */
  orientation: Orientation;
  marginMm: number;
  quality: Quality;
  compression: Compression;
}

export const DEFAULT_EXPORT: ExportSettings = {
  filename: 'Scanned documents',
  paper: 'a4',
  orientation: 'portrait',
  marginMm: 5,
  quality: 'high',
  compression: 'balanced',
};

const MM = 72 / 25.4;
/** Original size prints full-resolution pixels at this density. */
const ORIGINAL_DPI = 300;

export interface PageLayout {
  pageWidth: number;
  pageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Fits a scan inside the margins, centred, in PDF points. Never crops or stretches. */
export function layoutPage(imageWidth: number, imageHeight: number, s: Pick<ExportSettings, 'paper' | 'orientation' | 'marginMm'>): PageLayout {
  const margin = Math.max(0, s.marginMm) * MM;
  const mm = PAPER_SIZES[s.paper].mm;
  if (!mm) {
    const width = (imageWidth * 72) / ORIGINAL_DPI;
    const height = (imageHeight * 72) / ORIGINAL_DPI;
    return { pageWidth: width + 2 * margin, pageHeight: height + 2 * margin, x: margin, y: margin, width, height };
  }
  const [short, long] = [mm[0] * MM, mm[1] * MM];
  const [pageWidth, pageHeight] = s.orientation === 'portrait' ? [short, long] : [long, short];
  const scale = Math.min((pageWidth - 2 * margin) / imageWidth, (pageHeight - 2 * margin) / imageHeight);
  if (!(scale > 0)) throw new Error('The margins leave no room for the page. Choose smaller margins.');
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { pageWidth, pageHeight, x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height };
}

/** Longest side in pixels that the compression setting allows for this page. */
export function pixelLimit(layout: PageLayout, compression: Compression): number {
  const dpi = COMPRESSION[compression];
  return dpi === null ? Infinity : Math.ceil((Math.max(layout.width, layout.height) / 72) * dpi);
}

export interface PdfPage {
  jpeg: Uint8Array;
  layout: PageLayout;
}

export async function buildPdf(pages: AsyncIterable<PdfPage> | Iterable<PdfPage>, title: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('SmartScan');
  for await (const { jpeg, layout: l } of pages) {
    const image = await pdf.embedJpg(jpeg);
    pdf.addPage([l.pageWidth, l.pageHeight]).drawImage(image, { x: l.x, y: l.y, width: l.width, height: l.height });
    // Writes the image into the document now, so its source bytes can be collected.
    await image.embed();
  }
  if (pdf.getPageCount() === 0) throw new Error('There are no pages to export.');
  return pdf.save({ useObjectStreams: true });
}

/** Makes a name safe on Windows, macOS and Linux, and ends it with .pdf once. */
export function safeFilename(name: string): string {
  const base = name
    .replace(/\.pdf$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 120);
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base);
  return `${reserved ? `${base} scan` : base || DEFAULT_EXPORT.filename}.pdf`;
}
