// Preserve the logical per-game paths used by caches and catalog updates.
// Only one <=256 KiB pack is retained; the full catalog is never parsed at once.
export function createCatalogReader(read, {exists, overrides = new Map()} = {}) {
  const root = 'data/catalog';
  let index, packName = '', pack = null;
  return path => {
    if (!/^data\/(releases|pages)\/[a-z0-9%_-]+\.json$/i.test(path)) throw new Error('Invalid catalog resource path.');
    if (overrides.has(path)) {
      const text = overrides.get(path);
      if (text === null) throw new Error('removed by the catalog update');
      return text;
    }
    if (index === undefined) {
      if (!exists(`${root}/index.json`)) index = null; // Unpacked desktop preview / older packages.
      else {
        const parsed = JSON.parse(read(`${root}/index.json`));
        if (parsed?.format !== 1 || !parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files))
          throw new Error('Invalid catalog pack index.');
        index = parsed.files;
      }
    }
    if (index === null) return read(path);
    const name = Object.prototype.hasOwnProperty.call(index, path) && index[path];
    if (typeof name !== 'string' || !/^pack-\d{4,6}\.json$/.test(name)) throw new Error('Catalog resource is not indexed.');
    if (packName !== name) {
      packName = ''; pack = null;
      const text = read(`${root}/${name}`);
      if (text.length > 256 * 1024) throw new Error('Catalog pack exceeds its memory budget.');
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid catalog pack.');
      pack = parsed; packName = name;
    }
    if (!Object.prototype.hasOwnProperty.call(pack, path) || typeof pack[path] !== 'string')
      throw new Error('Catalog resource is missing from its pack.');
    return pack[path];
  };
}
