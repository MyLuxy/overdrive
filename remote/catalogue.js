import {genreArtwork,popularGenres} from './genre-artwork.js';
import {sourceFormat} from './source-format.js';
import {sourceInfo} from './source-info.js';
// Public presentation DTOs shared with the web preview. Never include source URLs,
// credentials, passwords or queue artifacts. Sections follow Overdrive BrowsePage.
const clean=(value,max=160)=>typeof value==='string'?value.slice(0,max):'';
const image=value=>typeof value==='string'&&/^https:\/\//i.test(value)?value.slice(0,2048):'';
export const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export const platformsOf=game=>[...new Set([game.platform,...(game.platforms||[])])].filter(value=>['ps4','ps5'].includes(value)).sort();
export function gameCard(game){
  return {id:clean(game.id,100),title:clean(game.title),platform:clean(game.platform,12),
    ...(Array.isArray(game.platforms)?{platforms:platformsOf(game)}:{}),
    cover:image(game.art?.cover||game.cover),hero:image(game.art?.hero||game.hero),logo:image(game.art?.logo||game.logo),
    sizeGb:Number.isFinite(game.sizeGb)?game.sizeGb:0,genres:(game.genres||[]).slice(0,6).map(value=>clean(value,60)),
    year:game.year||null,metacritic:game.metacritic||null,releaseDate:clean(game.releaseDate,24),
    developer:clean(game.developer),publisher:clean(game.publisher)};
}
export function cataloguePage(all,args,formatsOf=game=>game.formats||[]){
  const query=fold(args.query),genre=args.genre||'all',format=args.format||'all';
  const matches=all.filter(game=>(!args.platform||args.platform==='all'||platformsOf(game).includes(args.platform))&&
    (!query||fold(game.title).includes(query)||fold(game.id).includes(query))&&
    (genre==='all'||game.genres?.includes(genre))&&(format==='all'||formatsOf(game).includes(format)));
  const order={title:(a,b)=>a.title.localeCompare(b.title),rating:(a,b)=>(b.metacritic||0)-(a.metacritic||0),
    popular:(a,b)=>(b.recommendations||0)-(a.recommendations||0),size:(a,b)=>(a.sizeGb||0)-(b.sizeGb||0),
    newest:(a,b)=>String(b.added||b.releaseDate||'').localeCompare(String(a.added||a.releaseDate||''))};
  matches.sort(order[args.sort]||order.newest);
  const offset=args.offset||0;
  return {total:matches.length,games:matches.slice(offset,offset+40).map(gameCard)};
}
export function catalogueHome(all){
  const popular=[...all].sort((a,b)=>(b.recommendations||0)-(a.recommendations||0));
  const recent=[...all].sort((a,b)=>String(b.added||b.releaseDate||'').localeCompare(String(a.added||a.releaseDate||'')));
  const rated=[...all].filter(game=>game.metacritic).sort((a,b)=>b.metacritic-a.metacritic);
  const featured=popular.filter(game=>game.art?.hero||game.hero).slice(0,5);
  const genres=[...new Set(all.flatMap(game=>game.genres||[]))].sort();
  return {presentation:2,genres,genreTiles:genreArtwork(popular,popularGenres(genres)),total:all.length,
    featured:featured.map(game=>({...gameCard(game),summary:clean(game.shortDescription||game.summary,420)})),
    sections:[{id:'for-you',title:'You might like',games:popular.slice(0,18)},
      {id:'recent',title:'Recently added',games:recent.slice(0,18)},
      {id:'cdn',title:'On Overdrive CDN',games:recent.filter(game=>game.providers?.includes('overdrive cdn')).slice(0,18)},
      {id:'rated',title:'Top rated',games:rated.slice(0,12)}]
      .filter(section=>section.games.length).map(section=>({...section,games:section.games.map(gameCard)})),
    charts:[{title:'Most popular',games:popular.slice(0,5)},{title:'Best rated',games:rated.slice(0,5)},
      {title:'New releases',games:[...all].sort((a,b)=>String(b.releaseDate||'').localeCompare(String(a.releaseDate||''))).slice(0,5)}]
      .map(chart=>({...chart,games:chart.games.map(gameCard)}))};
}
export function gameDetail(game,{releases=game.releases||[],recommended=-1,related=[],editions=[],asksWhere=()=>false,asksDebrid=()=>false}={}){
  return {...gameCard(game),editions:editions.map(edition=>({id:clean(edition.id,100),platform:clean(edition.platform,12)})),summary:clean(game.shortDescription||game.summary,2000),
    about:(game.about||[]).slice(0,16).map(value=>clean(value,1500)),
    shots:(game.shots||[]).slice(0,8).map(shot=>({url:image(shot.url),thumb:image(shot.thumb)})).filter(shot=>shot.url),
    releases:releases.slice(0,100).map(release=>[release,sourceInfo(release)]).map(([release,info])=>({id:clean(release.id,200),gameId:clean(game.id,100),platform:clean(release.platform||game.platform,12),provider:clean(release.provider||release.source,80),
      ...sourceFormat(release),filename:clean(release.filename,240),
      size:Number.isFinite(release.sizeBytes)?release.sizeBytes:0,recommended:release===releases[recommended],...(asksWhere(release)?{asksWhere:true}:{}),...(asksDebrid(release)?{asksDebrid:true}:{}),...(info?{info}:{})})),
    related:related.slice(0,8).map(gameCard)};
}
