/** Draws an app icon on the device: the picture or letter stays inside the middle that round icons do not cut off. */
export interface IconPlan { picture: ImageBitmap | null; letter: string; back: string; ink: string }

export function drawIcon(canvas: HTMLCanvasElement, size: number, { picture, letter, back, ink }: IconPlan) {
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillStyle = back; c.fillRect(0, 0, size, size);
  if (picture) {
    const k = Math.min((size * 0.6) / picture.width, (size * 0.6) / picture.height), w = picture.width * k, h = picture.height * k;
    c.imageSmoothingQuality = 'high'; c.drawImage(picture, (size - w) / 2, (size - h) / 2, w, h);
  } else {
    c.fillStyle = ink; c.font = `700 ${Math.round(size * 0.5)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    const m = c.measureText(letter);
    c.fillText(letter, size / 2, size / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  }
}
export const iconPng = (size: number, plan: IconPlan) => new Promise<Blob>((ok, no) => {
  const canvas = document.createElement('canvas'); drawIcon(canvas, size, plan);
  canvas.toBlob((b) => (b ? ok(b) : no(new Error('The icon could not be drawn'))), 'image/png');
});
