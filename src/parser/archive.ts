import { unzipSync, strFromU8 } from 'fflate';

export interface TimberArchive {
  world: Record<string, unknown>;
  metadata: Record<string, unknown>;
  versionTxt: string | null;
  thumbnail: Uint8Array | null;
}

const ZIP_MAGIC = [0x50, 0x4b];

/** Opens a `.timber` zip, or a bare `world.json`, into its parsed members. */
/** Only these entries are expanded; anything else in the zip is skipped. */
const WANTED = /^(world\.json|(map|save)_metadata\.json|version\.txt|.*\.(jpe?g|png|timber))$/;
const MAX_ENTRY_BYTES = 512 * 2 ** 20;

export function readArchive(bytes: Uint8Array, depth = 0): TimberArchive {
  if (bytes[0] !== ZIP_MAGIC[0] || bytes[1] !== ZIP_MAGIC[1]) {
    const text = strFromU8(bytes).replace(/^\uFEFF/, '');
    if (text.trimStart().startsWith('{')) {
      return { world: JSON.parse(text), metadata: {}, versionTxt: null, thumbnail: null };
    }
    throw new Error('Not a .timber file: expected a zip archive or a world.json.');
  }
  const files = unzipSync(bytes, {
    filter: (f) => {
      const base = f.name.split('/').pop()?.toLowerCase() ?? '';
      if (!WANTED.test(base)) return false;
      if (f.originalSize > MAX_ENTRY_BYTES) {
        throw new Error(`${f.name} would expand to ${Math.round(f.originalSize / 2 ** 20)} MB, more than the ${MAX_ENTRY_BYTES / 2 ** 20} MB limit.`);
      }
      return true;
    },
  });
  const find = (name: string) => {
    const key = Object.keys(files).find((k) => k.split('/').pop()?.toLowerCase() === name);
    return key ? files[key] : undefined;
  };
  const world = find('world.json');
  if (!world) {
    // Map downloads (mod.io, Steam) often wrap the .timber in another zip.
    const inner = Object.keys(files).find((k) => k.toLowerCase().endsWith('.timber') && !/(^|\/)(__MACOSX\/|\._)/.test(k));
    if (inner && depth < 2) return readArchive(files[inner], depth + 1);
    throw new Error('The archive has no world.json and no .timber map inside.');
  }
  const meta = find('map_metadata.json') ?? find('save_metadata.json');
  const version = find('version.txt');
  const thumb = Object.keys(files).find((k) => /thumbnail\.(jpe?g|png)$/i.test(k)) ?? Object.keys(files).find((k) => /\.(jpe?g|png)$/i.test(k));
  return {
    world: JSON.parse(strFromU8(world).replace(/^\uFEFF/, '')),
    metadata: meta ? JSON.parse(strFromU8(meta).replace(/^\uFEFF/, '')) : {},
    versionTxt: version ? strFromU8(version).trim() : null,
    thumbnail: thumb ? files[thumb] : null,
  };
}
