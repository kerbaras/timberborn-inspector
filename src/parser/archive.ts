import { unzipSync, strFromU8 } from 'fflate';

export interface TimberArchive {
  world: Record<string, unknown>;
  metadata: Record<string, unknown>;
  versionTxt: string | null;
  thumbnail: Uint8Array | null;
}

const ZIP_MAGIC = [0x50, 0x4b];

/** Opens a `.timber` zip, or a bare `world.json`, into its parsed members. */
export function readArchive(bytes: Uint8Array): TimberArchive {
  if (bytes[0] !== ZIP_MAGIC[0] || bytes[1] !== ZIP_MAGIC[1]) {
    const text = strFromU8(bytes).replace(/^\uFEFF/, '');
    if (text.trimStart().startsWith('{')) {
      return { world: JSON.parse(text), metadata: {}, versionTxt: null, thumbnail: null };
    }
    throw new Error('Not a .timber file: expected a zip archive or a world.json.');
  }
  const files = unzipSync(bytes);
  const find = (name: string) => {
    const key = Object.keys(files).find((k) => k.split('/').pop()?.toLowerCase() === name);
    return key ? files[key] : undefined;
  };
  const world = find('world.json');
  if (!world) throw new Error('The archive has no world.json.');
  const meta = find('map_metadata.json');
  const version = find('version.txt');
  const thumb = Object.keys(files).find((k) => /\.(jpe?g|png)$/i.test(k));
  return {
    world: JSON.parse(strFromU8(world).replace(/^\uFEFF/, '')),
    metadata: meta ? JSON.parse(strFromU8(meta).replace(/^\uFEFF/, '')) : {},
    versionTxt: version ? strFromU8(version).trim() : null,
    thumbnail: thumb ? files[thumb] : null,
  };
}
