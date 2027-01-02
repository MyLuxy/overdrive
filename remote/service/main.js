import {downloadQueue,storageRoots,freeBytes,driveName} from '../../app/state/downloads.js';
import {filterGames,getGame,editionsOf,NO_FILTERS} from '../../app/state/catalog.js';
import {FileSystem,Http,Notifications,Downloads,Linking,BackHandler,DeviceInfo,Packages,Power} from '@ps5-react/core';
import {createUsbPackageMover} from '../../app/files/usb-package-move.js';
import english from '../../app/i18n/locales/en.json';
import {serviceLocalization} from './localization.js';
import {reloadServices} from '../../app/state/download-services.js';
import {loadList} from '../../app/state/saved.js';
import {archiveAccount} from '../../app/state/archive-account.js';
import {vikingAccount} from '../../app/state/viking-account.js';
import {VERSION} from '../../app/version.js';
import {formats as formatIndex} from '../../app/data/formats.js';
import {pausedSource} from '../../app/state/paused-hosts.js';
import {asksWhere,orderedReleases,preferredRelease} from '../../app/game/sources.js';
import {pkgMode,setPkgMode} from '../../app/state/pkg-mode.js';
import {setDebridMode} from '../../app/state/debrid-mode.js';
import {activeMode,debridFor,linkedDebrid} from '../../app/state/debrid.js';
import {debridURL} from '../../app/state/debrid-hosts.js';
import {powersOff,setPowerOff} from '../../app/state/power-off.js';
import {t} from '../../app/i18n/core.js';
import {createPowerOff} from './power-off.js';
import {createIdleExit} from './idle-exit.js';
import {createDispatcher} from './dispatcher.js';
import {createStore,createJournal} from './store.js';
import {createMailbox} from './mailbox.js';
import {createBridge} from './bridge.js';
import {createDiagnostics} from '../diagnostics.js';

const directory='/data/ps5-react/PPSA99058/service';
const diagnostics=createDiagnostics('elf.service');
const store=createStore(FileSystem,directory);
const mailbox=createMailbox(FileSystem,directory+'/ipc');
const refreshLocale=serviceLocalization({english,
  read:code=>FileSystem.readFile(`${FileSystem.appDir}/i18n/locales/${code}.json`),
  language:()=>loadList('settings.json','settings').language,
  systemLanguage:()=>DeviceInfo.get()?.language});
const queue=downloadQueue();
const packageMover=createUsbPackageMover({fs:FileSystem,http:Http,downloads:Downloads,packages:Packages,
  queue,roots:storageRoots,dataDir:directory,onBusy:()=>Power.keepAwake(queue.awake||packageMover.awake)});
queue.subscribe(()=>{if(packageMover.awake)Power.keepAwake(true);});
diagnostics.emit('engine.ready',{protocol:1,jobs:queue.snapshot().length});
const journal=createJournal(store);
const localJournal=createJournal(store,'local-commands');
// The app's own rules for a linked debrid service (DownloadButton.jsx).
const debrid={linked:()=>linkedDebrid()[0]||'',mode:()=>activeMode(),setMode:setDebridMode,supports:release=>Boolean(debridURL(release)),
  serviceFor:debridFor};
const dispatcher=createDispatcher({queue,listGames:()=>filterGames({filters:NO_FILTERS,query:'',wishlist:[]}),getGame,editionsOf,
  storageRoots,freeBytes,driveName,diskUsage:root=>FileSystem.diskUsage(root),formatsOf:game=>formatIndex[game.id]||[],
  availableReleases:game=>orderedReleases(game.releases.filter(release=>!pausedSource(release))),recommended:preferredRelease,asksWhere,pkgMode,setPkgMode,debrid,debridMode:()=>activeMode(),version:VERSION,journal});
const settings=store.get('settings')||{enabled:false,origin:'https://overdriveps5.dev'};
if(globalThis.__overdriveStandalone===true){settings.enabled=true;store.set('settings',settings);}
const bridge=createBridge({http:Http,store,dispatcher,origin:settings.origin});
if(settings.enabled)bridge.start();
if(globalThis.__overdriveStandalone===true) {
  // The ELF-only route can pair without ever opening the TV app. Approval takes
  // place on the console's browser using a short-lived, pairing-only grant.
  void (async()=>{
    for(let i=0;i<30;i++){
      // The code itself starts the connection: a console without a linked device keeps none.
      let code=null;try{code=await bridge.pair();}catch(error){diagnostics.error('approval.pair_failed',error);}
      if(code){
        try{Linking.openURL(code.approvalUrl);diagnostics.emit('approval.browser_opened');}catch(error){diagnostics.error('approval.browser_failed',error);}
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,2000));
    }
    diagnostics.emit('approval.connection_timeout',{errorType:'timeout'});
    Notifications.show('Overdrive','Cannot reach the connection service. Downloads already running continue.');
  })();
}
let draining=false,shuttingDown=false;
function endService(){
  diagnostics.emit('engine.stopping',{jobs:queue.snapshot().length});shuttingDown=true;bridge.stop();
  mailbox.publish({protocol:1,version:VERSION,identity:globalThis.__overdriveServiceIdentity||'',heartbeat:0,stopped:true,jobs:queue.snapshot(),awake:false});
  setTimeout(()=>BackHandler.exitApp(),500);
}
async function local(request) {
  const a=request.args||{};
  if(request.method==='service.stop'){
    if(packageMover.awake)throw Object.assign(new Error('Active USB move'),{publicMessage:'Wait for the USB file move before stopping the service.'});
    if(queue.awake)throw Object.assign(new Error('Active downloads'),{publicMessage:'Pause active downloads before stopping the service.'});
    endService();return {ok:true};
  }
  if(request.method==='service.enable') {
    settings.enabled=a.enabled===true;store.set('settings',settings);
    diagnostics.emit('browser.access_changed',{enabled:settings.enabled});
    if(settings.enabled)bridge.start();else bridge.stop();return {ok:true};
  }
  if(request.method==='service.pair'||request.method==='service.connect') {
    if(request.method==='service.connect'&&!settings.enabled){settings.enabled=true;store.set('settings',settings);bridge.start();}
    if(!settings.enabled)throw new Error('Enable browser access first.');
    const pairing=await bridge.pair(request.id,{reuse:request.method==='service.connect'});
    if(request.method==='service.connect')return bridge.snapshot();
    Notifications.show('Overdrive: connect a device','Open overdriveps5.dev/connect. Code: '+pairing.code);
    return pairing;
  }
  if(request.method==='service.approve')return bridge.approve(a.id,a.approved===true,request.id);
  if(request.method==='service.devices')return bridge.devices();
  if(request.method==='service.revoke')return bridge.revoke(a.id);
  if(request.method==='queue.snapshot')return queue.snapshot();
  // File moves are private TV commands, never accepted through the web relay.
  if(request.method==='files.moveToUsb')return packageMover.start({path:a.path,root:a.root});
  if(request.method==='files.cancelMove'){packageMover.cancel(a.id);return {ok:true};}
  // TV requests use the full existing queue contract, never this broader path on the relay.
  const localMethods=['enqueue','pause','resume','cancel','install','register','restart','remove','deleteFromDisk','openBrowser',
    'confirmCapturedFile','browserCaptured','reconnect','cancelBrowserCapture','continueWithURL','syncInstalls','packageInstalled','yieldArchives'];
  if(request.method.startsWith('queue.')&&localMethods.includes(request.method.slice(6))) {
    return await queue[request.method.slice(6)](...a.values);
  }
  return (await dispatcher.dispatch(request));
}
setInterval(()=>{
  if(draining)return;draining=true;
  void mailbox.drain(async request=>{
    const previous=localJournal.get(request.id);
    if(previous){diagnostics.emit('local.replayed',{commandId:request.id,method:request.method,ok:previous.state==='done'});if(previous.state!=='done')throw new Error('Previous action interrupted. Check Downloads.');return previous.value;}
    localJournal.set(request.id,{state:'started'});
    const value=await local(request);
    localJournal.set(request.id,{state:'done',value});return value;
  }).catch(error=>diagnostics.error('local.persistence_failed',error)).finally(()=>{draining=false;});
},100);
setInterval(()=>{
  if(shuttingDown)return;
  mailbox.publish({protocol:1,version:VERSION,identity:globalThis.__overdriveServiceIdentity||'',pid:'service',heartbeat:Date.now(),
    enabled:settings.enabled,remote:bridge.snapshot(),jobs:refreshLocale.snapshot(queue.snapshot()),
    fileMove:packageMover.snapshot(),awake:queue.awake||packageMover.awake});
},500);
setInterval(()=>{
  refreshLocale();
  reloadServices();
  archiveAccount.reload();
  vikingAccount.reload();
  const limit=loadList('settings.json','settings').speedLimit;
  Downloads.setRateLimit([5,10,25].includes(limit)?limit*1024*1024:0);
},2000);
const powerOff=createPowerOff({busy:()=>queue.awake||packageMover.awake,enabled:powersOff,disable:()=>setPowerOff(false),
  turnOff:()=>Power.turnOff(),warn:()=>Notifications.show('Overdrive',t('settings.powerOffNotice')),log:message=>console.log('[power-off] '+message)});
setInterval(()=>{if(!shuttingDown)powerOff(queue.snapshot());},2000);
// Overdrive Link keeps the service for a linked device, or a code that can still be used; a pending
// "turn off when downloads finish" keeps it too, as it has to outlive the last download.
const linkNeeds=()=>{const link=bridge.snapshot();return settings.enabled&&(link.linked===true||(link.code?.expires||0)>Date.now());};
const idleExit=createIdleExit({busy:()=>queue.awake||packageMover.awake||linkNeeds()||powersOff(),
  appOpen:()=>globalThis.__overdriveAppOpen?.()??null,stop:endService,log:message=>console.log('[idle-exit] '+message)});
setInterval(()=>{if(!shuttingDown)idleExit(queue.snapshot());},15000);
let lastJobs=new Map();
setInterval(()=>{
  const next=new Map();
  for(const job of queue.snapshot()){
    // States contain no provider data. Do not log filenames, URLs, titles or progress on every tick.
    const state=String(job.state||''),capture=String(job.captureState||'');
    const signature=state+'|'+capture;next.set(job.id,signature);
    if(lastJobs.get(job.id)!==signature){
      const event=['queued','resolving','connecting','downloading','paused','failed','cancelled','extracting','verifying','awaiting-browser','downloaded','installed','file-downloaded','extracted','installer-required','extraction-required','removing'].includes(state)?'job.'+state:'job.changed';
      diagnostics.emit(event,{jobId:job.id,ok:state!=='failed'});
      if(capture&&lastJobs.get(job.id)?.split('|')[1]!==capture)diagnostics.emit(['confirm','scanning','failed','idle'].includes(capture)?'capture.'+capture:'capture.changed',{jobId:job.id});
    }
  }
  lastJobs=next;diagnostics.emit('engine.summary',{jobs:next.size,awake:queue.awake,connected:bridge.snapshot().connected},60000);
},2000);
diagnostics.emit('engine.started',{protocol:1,enabled:settings.enabled});
