import {platformsOf} from './catalogue.js';
import {createHash} from 'node:crypto';
import {catalogueRow} from './catalogue-manifest.js';
import {homeReader,gameCard,fold} from './catalogue.js';
import {createReadCache} from './read-cache.mjs';

const fail=message=>Object.assign(new Error(message),{status:400});
function listingReader(rows){
  const search=new Map(rows.map(row=>[row,{title:fold(row.title),id:fold(row.id)}]));
  const orders={title:(a,b)=>a.title.localeCompare(b.title),rating:(a,b)=>(b.metacritic||0)-(a.metacritic||0),popular:(a,b)=>b.recommendations-a.recommendations,size:(a,b)=>a.sizeGb-b.sizeGb,newest:(a,b)=>String(b.added||b.releaseDate||'').localeCompare(String(a.added||a.releaseDate||''))};
  const sorted=new Map();
  return args=>{
    const sort=args.sort||'newest';if(!sorted.has(sort))sorted.set(sort,[...rows].sort(orders[sort]||orders.newest));
    const query=fold(args.query),matched=sorted.get(sort).filter(game=>(!args.platform||args.platform==='all'||platformsOf(game).includes(args.platform))&&(!query||search.get(game).title.includes(query)||search.get(game).id.includes(query))&&(!args.genre||args.genre==='all'||game.genres.includes(args.genre))&&(!args.format||args.format==='all'||game.formats.includes(args.format)));
    return {total:matched.length,games:matched.slice(args.offset||0,(args.offset||0)+40).map(gameCard)};
  };
}
export function createSharedCatalogue({now=Date.now,maxBytes=24*1024*1024,maxPacks=8}={}){
  const packs=new Map(),uploads=new Map(),cache=createReadCache({now,ttl:300000,maxEntries:128,maxBytes:2*1024*1024});let bytes=0;
  const valid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  return {
    has:id=>packs.has(id),
    upload(consoleId,body){
      const {revision,total,offset,rows}=body;
      if(!valid(revision)||!Number.isInteger(total)||total<0||total>20000)throw fail('Invalid catalogue manifest.');
      if(packs.has(revision))return {ready:true,revision};
      for(const [id,value]of uploads)if(value.until<=now())uploads.delete(id);
      let upload=uploads.get(revision);
      if(upload&&upload.consoleId!==consoleId)return {ready:false,retryMs:5000};
      if(!upload){if(uploads.size>=2)return {ready:false,retryMs:5000};upload={consoleId,total,rows:[],bytes:0,until:now()+30000};uploads.set(revision,upload);}
      if(upload.total!==total)throw fail('Catalogue manifest changed.');
      if(rows!==undefined){
        if(!Array.isArray(rows)||rows.length>100||!Number.isInteger(offset)||offset<0||offset>upload.rows.length||offset+rows.length>total)throw fail('Invalid catalogue page.');
        let canonical;try{canonical=rows.map(row=>catalogueRow(row,row.formats));}catch{throw fail('Invalid catalogue page.');}
        if(JSON.stringify(canonical)!==JSON.stringify(rows))throw fail('Catalogue contains unsupported fields.');
        if(offset<upload.rows.length){if(JSON.stringify(upload.rows.slice(offset,offset+rows.length))!==JSON.stringify(rows))throw fail('Catalogue page changed.');}
        else{
          upload.bytes+=Buffer.byteLength(JSON.stringify(rows));if(upload.bytes>4*1024*1024){uploads.delete(revision);throw fail('Catalogue is too large.');}
          upload.rows.push(...canonical);
        }
        upload.until=now()+30000;
      }
      if(upload.rows.length===total){
        const encoded=JSON.stringify(upload.rows),digest=createHash('sha256').update(encoded).digest('hex');
        if(digest!==revision){uploads.delete(revision);throw fail('Catalogue digest mismatch.');}
        while(packs.size>=maxPacks||bytes+upload.bytes>maxBytes){const oldest=packs.keys().next().value;if(oldest===undefined)break;bytes-=packs.get(oldest).bytes;packs.delete(oldest);cache.invalidate(oldest);}
        packs.set(revision,{rows:upload.rows,bytes:upload.bytes,page:listingReader(upload.rows)});bytes+=upload.bytes;uploads.delete(revision);return {ready:true,revision};
      }
      return {ready:false,offset:upload.rows.length};
    },
    read(id,command){
      const pack=packs.get(id);if(!pack||!['catalog.home','catalog.list'].includes(command.method))return;
      // Never kept: every visit draws other games, from lists sorted once.
      if(command.method==='catalog.home')return {ok:true,value:(pack.home??=homeReader(pack.rows))()};
      let result=cache.get(id,'public',command);if(result)return result;
      const value=pack.page(command.args);
      result={ok:true,value};cache.set(id,'public',command,result);return result;
    },
    stats:()=>({packs:packs.size,bytes,uploads:uploads.size,queryCache:cache.stats()})
  };
}
