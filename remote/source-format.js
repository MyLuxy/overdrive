const known=new Set(['pkg','fpkg','ffpkg','exfat','ffpfs','ffpfsc','rar','7z','zip']);
const archives=new Set(['rar','7z','zip']);
const normalize=value=>String(value||'').trim().toLowerCase();
// Only source-specific evidence is used. Size, host and another mirror's format
// cannot establish what this particular download contains.
export function sourceFormat(source={}){
  const raw=normalize(source.format);
  const files=[source.filename,...(source.parts||[]).flatMap(part=>[part.filename,...(part.sources||[]).map(item=>item.filename)])].filter(Boolean);
  const extension=files.map(name=>String(name).match(/\.(ffpfsc|ffpfs|ffpkg|fpkg|pkg|exfat|rar|7z|zip)(?:\.\d+)?$/i)?.[1]?.toLowerCase()).find(Boolean);
  const label=String(source.label||'').match(/\b(ffpfsc|ffpfs|ffpkg|fpkg|pkg|exfat)\b/i)?.[1]?.toLowerCase();
  const format=known.has(raw)&&!archives.has(raw)?raw:label||extension||(archives.has(raw)?raw:'unknown');
  const archiveFormat=archives.has(normalize(source.archiveFormat))?normalize(source.archiveFormat):
    archives.has(extension)?extension:archives.has(raw)?raw:'';
  return {format,archiveFormat};
}
export function sourceFormatLabel(source){
  const {format,archiveFormat}=sourceFormat(source);
  const name=format==='exfat'?'exFAT':format.toUpperCase();
  if(format==='unknown')return 'Format not provided';
  return archiveFormat&&archiveFormat!==format?`${name} · ${archiveFormat.toUpperCase()} archive`:
    archives.has(format)?`${name} archive`:name;
}
