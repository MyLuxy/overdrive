// PS4Mount reads packages from a USB drive's root. Copies use the existing
// asynchronous file proxy/downloader; large files never block the JS thread.
const USB = /^\/mnt\/usb\d+$/;
const ROOT = /^(\/data|\/mnt\/(?:usb|ext)\d+)\/(.+)$/;
const COMPLETE = new Set(['downloaded','file-downloaded','installer-required','installed','extracted','extraction-required']);
const STAGE = /^\.ps5-react-move-[a-z0-9-]+\.pkg$/;
const MARKER = '.ps5-react-usb-id';
const SIDECARS = ['', '.part', '.resume', '.resume.tmp', '.complete', '.complete.tmp'];
const owned = job => [job.artifact?.destination,job.downloadDestination,job.output,...job.packages||[]];
const identity = stat => stat && [stat.device,stat.inode,stat.size,stat.modified].join(':');
const rootIdentity = stat => stat && [stat.device,stat.inode].join(':');
const fault = code => Object.assign(new Error(`USB package move: ${code}`),{moveCode:code,publicMessage:`USB package move: ${code}`});

// Unknown filenames are allowed through the picker, but the actual PKG header
// must identify PS4 before any file is moved. Known PS5 packages are not offered.
export const isPs4Package = file => !file.isDirectory && file.platform !== 'ps5' && /\.f?pkg$/i.test(file.name);
export const usbRoots = roots => roots.filter(root => USB.test(root));

export function createUsbPackageMover({fs,http,downloads,packages,queue,roots,dataDir,onBusy=()=>{},log=console.log}) {
  const journal = `${dataDir}/usb-package-move.json`;
  let active = null, last = null;
  const readJournal = () => {
    if (!fs.exists(journal)) return null;
    try { return JSON.parse(fs.readFile(journal)); }
    catch { throw fault('recovery'); }
  };
  const save = record => {
    fs.mkdir(dataDir,{recursive:true});
    fs.writeFile(journal+'.tmp',JSON.stringify(record),{sync:true});
    fs.rename(journal+'.tmp',journal);
  };
  const marker = root => {
    const path = `${root}/${MARKER}`;
    if (!fs.exists(path)) fs.writeFile(path,`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}\n`,{sync:true});
    const value = fs.readFile(path);
    if (!value) throw fault('storageChanged');
    return value;
  };
  const onDrive = record => {
    try { return roots().includes(record.root) && fs.readFile(`${record.root}/${MARKER}`) === record.drive; }
    catch { return false; }
  };
  const cleanup = async record => {
    if (!USB.test(record?.root) || !STAGE.test(record?.stage||'') || !onDrive(record)) throw fault('recovery');
    for (const suffix of SIDECARS) {
      const path = `${record.root}/${record.stage}${suffix}`;
      if (fs.exists(path)) await fs.removeAsync(path);
    }
    if (fs.exists(journal)) fs.remove(journal);
  };
  const recover = async () => {
    const record = readJournal();
    // Only the recorded, drive-bound staging file is cleaned. Published PKGs and
    // originals are never removed during recovery after a restart.
    if (record) await cleanup(record);
  };
  const checkOwners = path => {
    const jobs = queue?.snapshot() || [];
    if (jobs.some(job => owned(job).includes(path) && !COMPLETE.has(job.state))) throw fault('busyFile');
    return jobs.filter(job => owned(job).includes(path));
  };
  const status = job => job ? {id:job.id,path:job.path,root:job.root,destination:job.destination,
    state:active===job&&['completed','failed','cancelled'].includes(job.state)?'committing':job.state,
    written:job.written,total:job.total,error:job.error||'',keptSource:!!job.keptSource} : null;

  async function execute(job) {
    let served,task,record,off,published=false;
    try {
      await recover();
      if (job.cancelled) throw fault('cancelled');
      const match = ROOT.exec(job.path), connected = roots();
      if (!match || !connected.includes(match[1]) || !connected.includes(job.root)) throw fault('storageChanged');
      const source = fs.stat(job.path), target = fs.stat(job.root);
      if (!source?.isFile || !target?.isDirectory || !(source.size > 0)) throw fault('invalidFile');
      const sourceIdentity = identity(source);
      const sourceRootIdentity = rootIdentity(fs.stat(match[1]));
      const name = match[2].split('/').at(-1);
      job.destination = `${job.root}/${name}`;
      job.total = source.size;
      if (job.destination === job.path) throw fault('alreadyRoot');
      if (fs.exists(job.destination)) throw fault('exists');
      checkOwners(job.path);
      if (packages?.proxyFiles !== true || typeof packages.proxy !== 'function') throw fault('unsupported');
      served = packages.proxy({path:job.path,total:source.size,file:name});
      const response = await http.request(served.localUrl,{headers:{Range:'bytes=0-255'},followRedirects:false,maxBytes:512});
      if (response.status !== 206 || !(await response.text()).startsWith('\x7fCNT')) throw fault('notPs4');
      if (job.cancelled) throw fault('cancelled');
      record = {root:job.root,drive:marker(job.root),stage:`.ps5-react-move-${job.id}.pkg`};
      const unchanged = () => {
        if (!onDrive(record) || identity(fs.stat(job.path)) !== sourceIdentity || rootIdentity(fs.stat(match[1])) !== sourceRootIdentity)
          throw fault('storageChanged');
        checkOwners(job.path);
      };
      const publish = from => {
        unchanged();
        if (job.cancelled) throw fault('cancelled');
        if (fs.exists(job.destination)) throw fault('exists');
        job.state='committing';
        fs.rename(from,job.destination);
        published = true;
      };
      // Same-volume moves do not need space for a second copy.
      if (source.device && source.device === target.device) {
        job.state='moving';
        publish(job.path);
      } else {
        if (fs.diskUsage(job.root).free < source.size + 1024*1024) throw fault('space');
        const staging = `${job.root}/${record.stage}`;
        if (SIDECARS.some(suffix => fs.exists(staging+suffix))) throw fault('exists');
        save(record);
        job.state='moving';
        task=downloads.enqueue({url:served.localUrl,destination:staging,storageRoot:job.root,
          connections:1,adaptive:false,expectedBytes:source.size,rejectHtml:true,recoverCompleted:true});
        job.task=task;
        off=task.subscribe(progress=>{job.written=Math.max(0,Math.min(source.size,progress.completedBytes??progress.written??0));});
        await task.done;
        job.state='verifying';
        if (fs.stat(staging)?.size !== source.size) throw fault('incomplete');
        publish(staging);
        // A complete, synced copy exists before the original is removed. If an
        // unlink is refused, retain both copies and say so rather than lose data.
        try { unchanged(); await fs.removeAsync(job.path); }
        catch { job.keptSource=true; }
      }
      job.written=source.size;
      if (!job.keptSource) {
        try { for (const owner of checkOwners(job.path)) await queue.remove(owner.id); }
        catch (error) { log(`[usb-move] history retained: ${error.message}`); }
        try { if(fs.exists(job.path+'.complete')) await fs.removeAsync(job.path+'.complete'); }
        catch { /* The package move succeeded; a stale receipt is harmless. */ }
      }
      job.state='completed';
      log(`[usb-move] ${job.keptSource?'copied':'moved'} ${job.path} -> ${job.destination}`);
    } catch (error) {
      if (published) { job.state='completed';try{job.keptSource=fs.exists(job.path);}catch{job.keptSource=true;} }
      else { job.state=job.cancelled?'cancelled':'failed';job.error=job.cancelled?'cancelled':error.moveCode||'failed'; }
      if (task && !published) { task.cancel();try{await task.done;}catch{} }
      log(`[usb-move] ${job.state}: ${error.moveCode||error.message}`);
    } finally {
      off?.();
      if (served) try { packages.proxyRemove(served.token); } catch {}
      if (record && fs.exists(journal)) try { await cleanup(record); } catch { log('[usb-move] staging retained for drive-bound recovery'); }
      active=null;onBusy(false);
    }
  }
  return {
    start({path,root}) {
      if (active) throw fault('busy');
      if (typeof path!=='string' || path.length>2048 || /[\x00-\x1f\\]/.test(path) || path.split('/').some(part=>part==='.'||part==='..') || !/\.f?pkg$/i.test(path)) throw fault('invalidFile');
      const match=ROOT.exec(path);
      if (!match || !(match[2].startsWith('downloads/') || USB.test(match[1])&&!match[2].includes('/'))) throw fault('invalidFile');
      if (!USB.test(root)) throw fault('storageChanged');
      const job={id:`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,path,root,state:'preparing',written:0,total:0};
      active=last=job;onBusy(true);
      void execute(job);
      return {id:job.id};
    },
    snapshot(id) { return !id || last?.id===id ? status(last) : null; },
    cancel(id) { if(active?.id===id && ['preparing','moving','verifying'].includes(active.state)){active.cancelled=true;active.task?.cancel();} },
    get awake(){return !!active;}
  };
}
