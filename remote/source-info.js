// What a source holds beyond its host and format, read from its catalogue label: the game, an update
// or a DLC, its region and version, the firmware it needs. Mirrored in the website; the rules are the
// app's own (app/game/sources.js, app/state/release-sets.js), and a test keeps the two in step.
// A label that says nothing gives nothing: no guess is ever shown.
const REGION=/\b(USA|EUR|JPN|ASIA|KOR|CHN)\b/;
const PATCH_FILES=/backport[+_ -]*files/i;
const isDlc=label=>/\bDLCs?\b/i.test(label)&&!/\b(?:game|full)\b|\+\s*(?:all\s+)?DLCs?\b|\bwith\s+(?:all\s+)?DLCs?\b|\bincl/i.test(label);
export function sourceInfo(source={}){
  const label=String(source.label||''),first=source.parts?.[0]?.sources?.[0]??source;
  const backport=/\bback\s*port\b/i.test(label);
  const kind=PATCH_FILES.test(`${first.url||''} ${first.browserUrl||''} ${label}`)?'files':isDlc(label)?'dlc':
    /\b(?:base|game|full)\b/i.test(label)?'game':/\b(?:update|patch)\b/i.test(label)?'update':'';
  const named=[...label.matchAll(/\b(\d{1,2})\.xx\b/gi)].map(match=>Number(match[1]));
  const exact=label.match(/(?:^|[^v\d.])(\d{1,2}\.\d{2})\+/i)?.[1]||label.match(/\bback\s*port\s+(\d{1,2}\.\d{2})\b/i)?.[1];
  const firmware=named.length?`${backport?Math.min(...named):Math.max(...named)}.xx`:exact||'';
  const version=(String(source.version||'').match(/^v?(\d[\w.]{0,11})$/i)||label.match(/\bv(\d+(?:\.\d+)*)\b/i))?.[1]||'';
  const region=label.match(REGION)?.[1]||'';
  const info={...(kind?{kind}:{}),...(version?{version}:{}),...(region?{region}:{}),...(backport&&kind!=='files'?{backport:true}:{}),...(firmware?{firmware}:{})};
  return Object.keys(info).length?info:null;
}
