import { getFeaturedPhotos } from '../data/featured';
import type { WallPhoto } from '../types/wall';
import type { Album } from './albums';
import { FULL_PX, WALL_PX, imageVariant } from './imageVariant';

/** R2 scans are 35 mm frames; assume 3:2 until the browser measures them. */
const ASSUMED_W = 3;
const ASSUMED_H = 2;

/** `src` is the original file: it stays the identity; the URLs are resized copies. */
async function toWallPhoto(
  src: string,
  alt: string,
  album?: WallPhoto['album'],
  label?: string,
): Promise<WallPhoto> {
  return {
    id: src,
    src: imageVariant(src, WALL_PX),
    full: imageVariant(src, FULL_PX),
    w: ASSUMED_W,
    h: ASSUMED_H,
    sized: false,
    alt,
    label,
    album,
  };
}

export async function albumWallPhotos(album: Album): Promise<WallPhoto[]> {
  const link = { title: album.title, href: album.href };
  return Promise.all(
    album.photos.map((photo, i) =>
      toWallPhoto(
        photo.src,
        photo.alt?.trim() || `${album.title} — cuadro ${i + 1}`,
        link,
        photo.alt?.trim(),
      ),
    ),
  );
}

/**
 * Everything on the landing wall: featured frames first, then every album
 * frame, de-duplicated by URL. Featured frames inherit the album link when the
 * same file also lives in an album.
 */
export async function homeWallPhotos(albums: Album[]): Promise<WallPhoto[]> {
  const albumPhotos = (await Promise.all(albums.map(albumWallPhotos))).flat();
  const byId = new Map(albumPhotos.map((p) => [p.id, p]));

  const featured = await Promise.all(
    getFeaturedPhotos().map(async (photo) => {
      const alt = photo.alt?.trim();
      const wall = await toWallPhoto(photo.src, alt || 'Foto destacada', undefined, alt);
      const twin = byId.get(wall.id);
      return twin
        ? { ...wall, album: twin.album, alt: alt || twin.alt, label: alt || twin.label }
        : wall;
    }),
  );

  const seen = new Set<string>();
  return [...featured, ...albumPhotos].filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
}
