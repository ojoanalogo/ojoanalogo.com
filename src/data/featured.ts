import { resolveGalleryPhotos, type GalleryPhotoItem } from '../utils/galleryPhotos';
import featuredData from './featured.json';

export function getFeaturedPhotos(): GalleryPhotoItem[] {
  return resolveGalleryPhotos(featuredData.photos);
}
