/** Absolute http(s) URL — R2/CDN; needs CORS for canvas sampling (loupe). */
export function isRemoteUrl(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

/** Set before assigning src so drawImage + getImageData stay untainted. */
export function allowCanvasCors(img: HTMLImageElement, src: string) {
  if (isRemoteUrl(src)) img.crossOrigin = 'anonymous';
  else img.removeAttribute('crossorigin');
}
