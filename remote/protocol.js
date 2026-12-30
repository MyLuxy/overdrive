// Shared by the relay, web client and console service. No native or Node dependencies.
export const PROTOCOL = 1;
export const METHODS = Object.freeze(['catalog.home', 'catalog.list', 'catalog.game', 'downloads.enqueue', 'downloads.debrid',
  'downloads.pause', 'downloads.resume', 'downloads.cancel', 'downloads.remove', 'downloads.openBrowser', 'downloads.reconnect',
  'downloads.confirmCapturedFile', 'downloads.continueWithURL']);
export function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function text(value, max = 160) { return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f]/.test(value); }
export function command(value) {
  if (!record(value) || !METHODS.includes(value.method) || !record(value.args)) throw new Error('Unsupported command.');
  const a = value.args;
  if(value.method==='catalog.home')return {method:value.method,args:{}};
  if (value.method === 'catalog.list') {
    if (a.query !== undefined && (typeof a.query !== 'string' || a.query.length > 100)) throw new Error('Search is too long.');
    if (a.offset !== undefined && (!Number.isInteger(a.offset) || a.offset < 0 || a.offset > 100000)) throw new Error('Invalid page.');
    if (a.platform !== undefined && !['all', 'ps4', 'ps5'].includes(a.platform)) throw new Error('Invalid platform.');
    if(a.genre!==undefined&&a.genre!=='all'&&!text(a.genre,60))throw new Error('Invalid genre.');
    if(a.sort!==undefined&&!['newest','title','rating','popular','size'].includes(a.sort))throw new Error('Invalid sort.');
    if(a.format!==undefined&&!['all','pkg','exfat','rar','7z','zip','ffpkg','unknown'].includes(a.format))throw new Error('Invalid format.');
    return {method:value.method,args:{query:a.query || '',offset:a.offset || 0,platform:a.platform || 'all',
      genre:a.genre||'all',sort:a.sort||'newest',format:a.format||'all'}};
  }
  if (value.method === 'catalog.game') {
    if (!text(a.id, 100)) throw new Error('Invalid game.');
    return {method:value.method,args:{id:a.id}};
  }
  if (value.method === 'downloads.debrid') {
    if (!text(a.gameId,100) || !text(a.releaseId,200)) throw new Error('Choose a game and a source.');
    return {method:value.method,args:{gameId:a.gameId,releaseId:a.releaseId}};
  }
  if (value.method === 'downloads.enqueue') {
    if (!text(a.gameId,100) || !text(a.releaseId,200) || !text(a.root,128)) throw new Error('Choose a game, source and drive.');
    if(a.platform!==undefined&&!['ps4','ps5'].includes(a.platform))throw new Error('Invalid edition.');
    if(a.listingId!==undefined&&!text(a.listingId,100))throw new Error('Invalid listing.');
    // Where a PKG downloads: in Overdrive, or in the background through the PS5's own Downloads.
    if(a.mode!==undefined&&!['here','console'].includes(a.mode))throw new Error('Choose where to download it.');
    if(a.remember!==undefined&&(typeof a.remember!=='boolean'||!a.mode))throw new Error('Choose where to download it.');
    // Whether TorBox fetches it, when the console has it linked.
    if(a.debrid!==undefined&&!['none','torbox'].includes(a.debrid))throw new Error('Choose how to download it.');
    if(a.rememberDebrid!==undefined&&(typeof a.rememberDebrid!=='boolean'||!a.debrid))throw new Error('Choose how to download it.');
    return {method:value.method,args:{gameId:a.gameId,releaseId:a.releaseId,root:a.root,...(a.debrid?{debrid:a.debrid}:{}),...(a.rememberDebrid?{rememberDebrid:true}:{}),...(a.mode?{mode:a.mode}:{}),...(a.remember?{remember:true}:{}),...(a.platform?{platform:a.platform}:{}),...(a.listingId?{listingId:a.listingId}:{})}};
  }
  if (!text(a.id,256)) throw new Error('Invalid download.');
  if (value.method === 'downloads.confirmCapturedFile') {
    if (typeof a.accepted !== 'boolean') throw new Error('Choose whether to accept the file.');
    return {method:value.method,args:{id:a.id,accepted:a.accepted}};
  }
  if (value.method === 'downloads.continueWithURL') {
    // The console's resolver performs the final provider and file checks.
    if (!text(a.url,8192) || !/^https:\/\/[^\s/@]+(?:\/|$)/i.test(a.url)) throw new Error('Paste a direct HTTPS download link.');
    return {method:value.method,args:{id:a.id,url:a.url}};
  }
  return {method:value.method,args:{id:a.id}};
}
// The link of a PKG the PS5 downloads in the background: expired, being replaced, or replaced and waiting
// for the player to resume it in the PS5's Downloads.
const LINKS=['expired','reconnecting','reconnected','failed','other'];
// Why a download stopped, without the link or the console folder a message may quote.
const reason = v => typeof v === 'string'
  ? v.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi,'the link').replace(/\/(?:data|mnt)(?:\/[^\s:]*)?/g,'a console folder').slice(0,200) : '';
export function publicSnapshot(value) {
  if (!record(value) || value.protocol !== PROTOCOL) throw new Error('Incompatible console service.');
  const clean = (v, max=160) => typeof v === 'string' ? v.slice(0,max) : '';
  const number = v => Number.isFinite(v) && v >= 0 ? v : 0;
  // Deliberate allowlist: queue snapshots contain signed URLs, paths, passwords and account state.
  // None of those belong on the relay.
  return {protocol:PROTOCOL,version:clean(value.version,40),name:clean(value.name,60),
    mode:clean(value.mode,24),
    ...(Array.isArray(value.capabilities)&&value.capabilities.includes('downloads.remove')?{capabilities:['downloads.remove']}:{}),
    drives:(Array.isArray(value.drives)?value.drives:[]).filter(d=>d.root==='/data'||/^\/mnt\/(usb|ext)\d+$/.test(d.root)).slice(0,20).map(d=>({root:clean(d.root,128),name:clean(d.name,80),free:number(d.free),total:number(d.total)})),
    jobs:(Array.isArray(value.jobs)?value.jobs:[]).slice(0,100).map(j=>({id:clean(j.id,256),title:clean(j.title),
      gameId:clean(j.gameId,100),cover:typeof j.cover==='string'&&j.cover.startsWith('https://')?clean(j.cover,2048):'',
      format:clean(j.format,24),provider:clean(j.provider,80),root:j.root==='/data'||/^\/mnt\/(usb|ext)\d+$/.test(j.root)?clean(j.root,128):'',
      state:clean(j.state,40),written:number(j.written),total:number(j.total),speed:number(j.speed),
      ...(record(j.preparing)?{preparing:{service:clean(j.preparing.service,20),percent:Math.min(100,Math.round(number(j.preparing.percent)))}}:{}),
      needsBrowser:j.needsBrowser===true,captureState:clean(j.captureState,40),
      needsConfirmation:j.needsConfirmation===true,
      ...(j.streamed===true?{streamed:true}:{}),
      ...(LINKS.includes(j.link)?{link:j.link}:{}),
      ...(j.state==='failed'&&reason(j.error)?{error:reason(j.error)}:{}),
      ...(j.captureState==='failed'&&reason(j.captureError)?{captureError:reason(j.captureError)}:{}),
      ...(j.needsConfirmation===true&&record(j.capturedFile)?{capturedFile:{name:clean(j.capturedFile.name,240),bytes:number(j.capturedFile.bytes)}}:{})}))};
}
