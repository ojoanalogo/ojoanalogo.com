import { isRemoteUrl } from '../types/photos';

/** Long edge in px for the landing wall (tiles are far smaller on screen). */
export const WALL_PX = 1000;
/** Long edge in px for the lightbox and social previews. */
export const FULL_PX = 2400;

/**
 * URL of a resized copy served by Cloudflare Image Transformations. The
 * original file is never changed; Cloudflare caches each size after the first
 * request. `fit=scale-down` keeps small originals from being upscaled.
 *
 * Dev servers have no /cdn-cgi/image route, so they get the original file.
 */
export function imageVariant(src: string, width: number): string {
  if (import.meta.env.DEV) return src;
  const options = `width=${width},format=auto,quality=80,fit=scale-down`;
  if (isRemoteUrl(src)) return `${new URL(src).origin}/cdn-cgi/image/${options}/${src}`;
  return `/cdn-cgi/image/${options}/${src.replace(/^\//, '')}`;
}
