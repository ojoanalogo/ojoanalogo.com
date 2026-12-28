import type { CmsPhoto } from '../content.config';
import { isRemoteUrl } from '../types/photos';

export type GalleryPhotoItem = {
  src: string;
  alt?: string;
};

/** Resolve album photos from CMS frontmatter (R2 URLs). */
export function resolveGalleryPhotos(cmsPhotos: CmsPhoto[] | undefined): GalleryPhotoItem[] {
  return (cmsPhotos ?? [])
    .filter((p) => p.image)
    .map((p) => {
      // Nothing processes local files, so a relative path would ship as a broken image.
      if (!isRemoteUrl(p.image) && !p.image.startsWith('/')) {
        throw new Error(`Photo "${p.image}" must be an http(s) URL or a path under public/.`);
      }
      return { src: p.image, alt: p.alt };
    });
}
