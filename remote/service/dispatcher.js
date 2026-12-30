import {command,publicSnapshot,PROTOCOL} from '../protocol.js';
import {createDiagnostics} from '../diagnostics.js';
import {cataloguePage,catalogueHome,gameDetail} from '../catalogue.js';
import {catalogueListing,catalogueDigest} from '../catalogue-manifest.js';

// No debrid service linked: nothing is asked and nothing goes through one.
const NO_DEBRID={linked:()=>'',mode:()=>'ask',setMode(){},supports:()=>false,serviceFor:async()=>''};
// The engine is injected; the TV app and the standalone host use the same queue implementation.
const linkOf=job=>{
  if(job.state!=='installed'||!job.streamed||!job.proxy)return '';
  if(job.reconnecting)return 'reconnecting';
  if(job.proxy.expired)return job.proxy.refusal||'expired';
  return job.proxy.halted?'reconnected':'';
};
export function createDispatcher({queue,listGames,getGame,editionsOf=game=>[game],storageRoots,freeBytes,driveName,diskUsage=()=>null,formatsOf=game=>game.formats||[],availableReleases=game=>game.releases||[],recommended=()=>-1,asksWhere=()=>false,pkgMode=()=>'ask',setPkgMode=()=>{},debrid=NO_DEBRID,debridMode=()=>'ask',version,mode='service',journal,diagnostics=createDiagnostics('elf.dispatch')}) {
  const snapshot=()=>publicSnapshot({protocol:PROTOCOL,version,name:'My PS5',mode,capabilities:typeof queue.remove==='function'?['downloads.remove']:[],
    drives:storageRoots().map(root=>{let total=0;try{total=diskUsage(root)?.total||0;}catch{}return {root,name:driveName(root),free:freeBytes(root),total};}),
    jobs:queue.snapshot().map(j=>({id:j.id,title:j.title,state:j.state,gameId:j.gameId,
      cover:getGame(j.gameId)?.art?.cover,format:j.artifact?.format||j.release?.format,provider:j.release?.provider,root:j.root,
      written:j.written||j.progress?.written||0,total:j.total||j.progress?.total||0,
      speed:j.bytesPerSecond||j.progress?.bytesPerSecond||0,
      ...(j.preparing&&['resolving','connecting'].includes(j.state)?{preparing:{service:j.preparing.service,percent:j.preparing.progress*100}}:{}),
      needsBrowser:j.state==='awaiting-browser',captureState:j.captureState,streamed:j.state==='installed'&&j.streamed===true,link:linkOf(j),
      needsConfirmation:j.captureState==='confirm',capturedFile:j.captureFile}))});
  async function execute(value) {
    const {method,args:a}=command(value);
    if(method==='catalog.home')return catalogueHome(listGames());
    if(method==='catalog.list') {
      return cataloguePage(listGames(),a,formatsOf);
    }
    if(method==='catalog.game') {
      const game=getGame(a.id);if(!game)throw new Error('Game unavailable.');
      const releases=availableReleases(game);
      // Asked as in the app: not once an answer was remembered for every PKG.
      const ask=pkgMode()==='ask';
      const service=!game.homebrew&&debrid.linked(),through=service&&debrid.mode()!=='off';
      return gameDetail(game,{asksWhere:release=>ask&&asksWhere(release),asksDebrid:release=>Boolean(through&&debrid.supports(release)),editions:editionsOf(game),releases,recommended:recommended(releases),related:listGames().filter(g=>g.id!==game.id&&g.genres?.some(genre=>game.genres?.includes(genre))).slice(0,8)});
    }
    if(method==='downloads.debrid') {
      // "ask" puts the question, a service's name is the remembered answer, "off" is the normal download:
      // also for a source the service cannot fetch, which is never explained (DownloadButton.jsx).
      const game=getGame(a.gameId),release=game&&availableReleases(game).find(r=>r.id===a.releaseId);
      if(!game||!release)throw new Error('Source unavailable. Refresh this game.');
      return {mode:await debrid.serviceFor(release)?debrid.mode():'off'};
    }
    if(method==='downloads.enqueue') {
      const game=getGame(a.gameId),release=game&&availableReleases(game).find(r=>r.id===a.releaseId);
      if(!game||!release)throw new Error('Source unavailable. Refresh this game.');
      if(a.platform&&game.platform!==a.platform)throw new Error('Edition changed. Refresh this game.');
      const sourcePlatform=release.platform||(/^PPSA/.test(release.titleId||'')?'ps5':/^CUSA/.test(release.titleId||'')?'ps4':null);
      if(sourcePlatform&&game.platform&&sourcePlatform!==game.platform)throw new Error('Source platform does not match this edition.');
      if(a.listingId){const listing=getGame(a.listingId);if(!listing||!editionsOf(listing).some(edition=>edition.id===game.id))throw new Error('Edition unavailable.');}
      if(!storageRoots().includes(a.root))throw new Error('This drive is not connected.');
      // Reuse an unfinished game even when another device chooses a different source.
      const finished=['installed','downloaded','file-downloaded','extracted','installer-required','extraction-required','cancelled'];
      const existing=queue.snapshot().find(job=>job.gameId===game.id&&!finished.includes(job.state));
      if(existing)return {id:existing.id};
      const streamMode=a.mode||{overdrive:'here',console:'console'}[pkgMode()];
      if(a.debrid==='torbox'&&debrid.linked()!=='torbox')throw new Error('TorBox is not linked to this console any more.');
      // Only a PKG can go to the PS5's Downloads, and only when that was answered: a page from before the
      // question came after TorBox's too sends no answer, and meant Overdrive.
      const options=a.debrid==='torbox'?{streamMode:asksWhere(release)&&streamMode||'here',debrid:'torbox'}:{streamMode,...(a.debrid==='none'||debridMode()==='off'?{debrid:'none'}:{})};
      const id=queue.enqueue(game,release,a.root,options);
      if(a.rememberDebrid)debrid.setMode(a.debrid==='none'?'off':a.debrid);
      if(a.remember)setPkgMode(a.mode==='here'?'overdrive':'console');
      return {id};
    }
    if(method==='downloads.remove') {
      const job=queue.snapshot().find(j=>j.id===a.id);
      if(!job)return {ok:true,removed:a.id};
      if(!['installed','downloaded','file-downloaded','extracted','installer-required','extraction-required'].includes(job.state))throw new Error('Only completed history can be removed.');
      if(typeof queue.remove!=='function')throw new Error('Update the console service.');
      await queue.remove(a.id);
      // Queue removal can decline a job still owned by an active task. Never
      // acknowledge a removal unless the persisted queue has actually changed.
      if(queue.snapshot().some(j=>j.id===a.id))throw new Error('The download is still busy. Try again shortly.');
      return {ok:true,removed:a.id};
    }
    if(!queue.snapshot().some(j=>j.id===a.id))throw new Error('Download unavailable.');
    const methods={'downloads.pause':'pause','downloads.resume':'resume','downloads.cancel':'cancel',
      'downloads.openBrowser':'openBrowser','downloads.reconnect':'reconnect','downloads.confirmCapturedFile':'confirmCapturedFile',
      'downloads.continueWithURL':'continueWithURL'};
    const fn=methods[method];
    if(!fn||typeof queue[fn]!=='function')throw new Error('Unsupported action.');
    await queue[fn](a.id,...method==='downloads.confirmCapturedFile'?[a.accepted]:method==='downloads.continueWithURL'?[a.url]:[]);
    return {ok:true};
  }
  // Reading a page changes nothing, so asking twice is harmless: only actions are journalled. Every record
  // is a synced rewrite of the whole journal, on the drive a download may be keeping busy.
  const reads=new Set(['catalog.home','catalog.list','catalog.game','downloads.debrid']);
  async function dispatch(value) {
    const started=Date.now(),fields={commandId:value.id,method:value.method},record=(...entry)=>{if(!reads.has(value.method))journal.set(...entry);};
    const previous=journal.get(value.id);
    if(previous){diagnostics.emit('command.replayed',{...fields,duplicate:true,ok:previous.state==='done'});return previous.state==='done'?previous.result:{id:value.id,ok:false,error:'A previous attempt was interrupted. Check Downloads before trying again.'};}
    diagnostics.emit('command.started',fields);
    // Persist before executing so redelivery after a lost response never repeats a destructive action.
    record(value.id,{state:'started'});
    let result;
    try{result={id:value.id,ok:true,value:await execute(value)};}
    catch(error){diagnostics.error('command.failed',error,fields);result={id:value.id,ok:false,error:'The console could not complete this action. Refresh Downloads and try again.'};}
    record(value.id,{state:'done',result});diagnostics.emit('command.complete',{...fields,ok:result.ok,durationMs:Date.now()-started});return result;
  }
  return {snapshot,dispatch,catalogueManifest(){const rows=catalogueListing(listGames(),formatsOf);return {rows,revision:catalogueDigest(JSON.stringify(rows))};}};
}
