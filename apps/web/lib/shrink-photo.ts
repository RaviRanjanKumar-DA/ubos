/** Shrinks a chosen picture in the browser, so phone photos upload quickly and stay under the limit. */
export function shrink(file: File, longest = 1200): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, longest / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // a see-through PNG would turn black
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('That picture could not be read'))), 'image/jpeg', 0.82);
    };
    img.onerror = () => reject(new Error('Choose a JPG, PNG or WebP photo'));
    img.src = url;
  });
}
