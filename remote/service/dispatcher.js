import {command,publicSnapshot,PROTOCOL} from '../protocol.js';
import {createDiagnostics} from '../diagnostics.js';
import {cataloguePage,catalogueHome,gameDetail} from '../catalogue.js';

// The engine is injected; the TV app and the standalone host use the same queue implementation.
export function createDispatcher({queue,listGames,getGame,storageRoots,freeBytes,driveName,diskUsage=()=>null,formatsOf=game=>game.formats||[],availableReleases=game=>game.releases||[],recommended=()=>-1,version,mode='service',journal,diagnostics=createDiagnostics('elf.dispatch')}) {
  const snapshot=()=>publicSnapshot({protocol:PROTOCOL,version,name:'My PS5',mode,
    drives:storageRoots().map(root=>{let total=0;try{total=diskUsage(root)?.total||0;}catch{}return {root,name:driveName(root),free:freeBytes(root),total};}),
    jobs:queue.snapshot().map(j=>({id:j.id,title:j.title,state:j.state,gameId:j.gameId,
      cover:getGame(j.gameId)?.art?.cover,format:j.artifact?.format||j.release?.format,provider:j.release?.provider,root:j.root,
      written:j.written||j.progress?.written||0,total:j.total||j.progress?.total||0,
      speed:j.bytesPerSecond||j.progress?.bytesPerSecond||0,
      needsBrowser:j.state==='awaiting-browser',captureState:j.captureState,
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
      return gameDetail(game,{releases,recommended:recommended(releases),related:listGames().filter(g=>g.id!==game.id&&g.genres?.some(genre=>game.genres?.includes(genre))).slice(0,8)});
    }
    if(method==='downloads.enqueue') {
      const game=getGame(a.gameId),release=game&&availableReleases(game).find(r=>r.id===a.releaseId);
      if(!game||!release)throw new Error('Source unavailable. Refresh this game.');
      if(!storageRoots().includes(a.root))throw new Error('This drive is not connected.');
      // Reuse an unfinished game even when another device chooses a different source.
      const finished=['installed','downloaded','file-downloaded','extracted','installer-required','extraction-required','cancelled'];
      const existing=queue.snapshot().find(job=>job.gameId===game.id&&!finished.includes(job.state));
      if(existing)return {id:existing.id};
      return {id:queue.enqueue(game,release,a.root)};
    }
    if(!queue.snapshot().some(j=>j.id===a.id))throw new Error('Download unavailable.');
    const methods={'downloads.pause':'pause','downloads.resume':'resume','downloads.cancel':'cancel',
      'downloads.openBrowser':'openBrowser','downloads.confirmCapturedFile':'confirmCapturedFile',
      'downloads.continueWithURL':'continueWithURL'};
    const fn=methods[method];
    if(!fn||typeof queue[fn]!=='function')throw new Error('Unsupported action.');
    await queue[fn](a.id,...method==='downloads.confirmCapturedFile'?[a.accepted]:method==='downloads.continueWithURL'?[a.url]:[]);
    return {ok:true};
  }
  async function dispatch(value) {
    const started=Date.now(),fields={commandId:value.id,method:value.method};
    const previous=journal.get(value.id);
    if(previous){diagnostics.emit('command.replayed',{...fields,duplicate:true,ok:previous.state==='done'});return previous.state==='done'?previous.result:{id:value.id,ok:false,error:'A previous attempt was interrupted. Check Downloads before trying again.'};}
    diagnostics.emit('command.started',fields);
    // Persist before executing so redelivery after a lost response never repeats a destructive action.
    journal.set(value.id,{state:'started'});
    let result;
    try{result={id:value.id,ok:true,value:await execute(value)};}
    catch(error){diagnostics.error('command.failed',error,fields);result={id:value.id,ok:false,error:'The console could not complete this action. Refresh Downloads and try again.'};}
    journal.set(value.id,{state:'done',result});diagnostics.emit('command.complete',{...fields,ok:result.ok,durationMs:Date.now()-started});return result;
  }
  return {snapshot,dispatch};
}
