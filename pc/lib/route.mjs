export function hostFor(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export function isDirectFile(url) {
  try {
    const { pathname } = new URL(url);
    const host = hostFor(url);
    return /\.(pkg|ffpkg|ffpfs|exfat|zip|7z|rar|tar(?:\.(?:zst|gz|xz))?)$/i.test(pathname)
      || (host === 'archive.org' && pathname.startsWith('/download/'))
      || (host === 'github.com' && /^\/[^/]+\/[^/]+\/releases\/download\//.test(pathname));
  } catch { return false; }
}

export function decideRoute(release, { torboxKey, hosters = [] } = {}) {
  if (isDirectFile(release.url) || !torboxKey) return 'Direct';
  const host = hostFor(release.url);
  const entry = hosters.find(row => row.domains?.some(value => {
    const domain = String(value).toLowerCase();
    return domain && (host === domain || host.endsWith(`.${domain}`));
  }));
  return entry && (release.sizeBytes == null || entry.per_link_size_limit == null || release.sizeBytes <= entry.per_link_size_limit) ? 'TorBox' : 'Direct';
}
