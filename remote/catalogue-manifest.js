import {HERO_POOL,gameCard} from './catalogue.js';

// Listing data only. Sources, passwords, device state and download links are
// deliberately absent; details/actions always go back to the paired console.
export function catalogueRow(game,formats=game.formats||[]){
  return {...gameCard(game),added:String(game.added||'').slice(0,40),
    recommendations:Number.isFinite(game.recommendations)?game.recommendations:0,
    providers:(Array.isArray(game.providers)?game.providers:[]).filter(value=>typeof value==='string').slice(0,40).map(value=>value.slice(0,80)),
    shortDescription:String(game.shortDescription||game.summary||'').slice(0,420),
    formats:formats.filter(value=>['pkg','exfat','rar','7z','zip','ffpkg','unknown'].includes(value)).slice(0,10)};
}

export function catalogueListing(games,formatsOf=game=>game.formats||[]){
  const featured=new Set([...games].sort((a,b)=>(b.recommendations||0)-(a.recommendations||0)).filter(game=>game.art?.hero||game.hero).slice(0,HERO_POOL));
  return games.map(game=>{
    // PS5 entries expose page summaries through a lazy filesystem getter.
    // Home uses only the summaries of the games its hero draws from; never load every detail page.
    const own=Object.getOwnPropertyDescriptor(game,'shortDescription')||Object.getOwnPropertyDescriptor(game,'summary');
    const summary=featured.has(game)?game.shortDescription||game.summary||'':own?.value||'';
    return catalogueRow({...gameCard(game),added:game.added,recommendations:game.recommendations,providers:game.providers,shortDescription:summary},formatsOf(game));
  });
}

// Portable SHA-256 for the console JS runtime (no browser/Node crypto dependency).
// It identifies canonical public catalogue bytes, never passwords or tokens.
export function catalogueDigest(text){
  const bytes=unescape(encodeURIComponent(text)),words=new Uint32Array(Math.ceil((bytes.length+9)/64)*16),K=[],H=[];let prime=2;
  while(K.length<64){let yes=true;for(let n=2;n*n<=prime;n++)if(prime%n===0){yes=false;break;}
    if(yes){if(H.length<8)H.push((Math.sqrt(prime)%1)*4294967296|0);K.push((Math.cbrt(prime)%1)*4294967296|0);}prime++;}
  for(let i=0;i<bytes.length;i++)words[i>>2]=(words[i>>2]||0)|bytes.charCodeAt(i)<<(24-(i%4)*8);
  words[bytes.length>>2]=(words[bytes.length>>2]||0)|0x80<<(24-(bytes.length%4)*8);
  const end=((bytes.length+8)>>6)*16+15;words[end]=bytes.length*8;words[end-1]=Math.floor(bytes.length/536870912);
  const rotate=(value,count)=>(value>>>count)|(value<<(32-count));
  for(let offset=0;offset<words.length;offset+=16){
    const w=Array.from({length:64},(_,i)=>words[offset+i]|0);let [a,b,c,d,e,f,g,h]=H;
    for(let i=0;i<64;i++){
      if(i>=16){const x=w[i-15],y=w[i-2];w[i]=((rotate(x,7)^rotate(x,18)^(x>>>3))+w[i-16]+(rotate(y,17)^rotate(y,19)^(y>>>10))+w[i-7])|0;}
      const t1=(h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+K[i]+w[i])|0;
      const t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))|0;
      h=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
    }
    [a,b,c,d,e,f,g,h].forEach((value,i)=>{H[i]=(H[i]+value)|0;});
  }
  return H.map(value=>(value>>>0).toString(16).padStart(8,'0')).join('');
}
