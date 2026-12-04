export function snapshotDelta(previous,next){
  const fields={};for(const key of Object.keys(next))if(key!=='jobs'&&JSON.stringify(previous?.[key])!==JSON.stringify(next[key]))fields[key]=next[key];
  const before=new Map((previous?.jobs||[]).map(job=>[job.id,job])),after=new Set(next.jobs.map(job=>job.id)),upsert=[];
  for(const job of next.jobs){const old=before.get(job.id),patch={id:job.id};for(const key of Object.keys(job))if(key!=='id'&&JSON.stringify(old?.[key])!==JSON.stringify(job[key]))patch[key]=job[key];if(!old||Object.keys(patch).length>1)upsert.push(patch);}
  return {fields,jobs:{upsert,remove:[...before.keys()].filter(id=>!after.has(id)),order:next.jobs.map(job=>job.id)}};
}
export function applySnapshotDelta(previous,patch){
  const jobs=new Map((previous?.jobs||[]).map(job=>[job.id,job]));
  for(const id of patch.jobs.remove)jobs.delete(id);
  for(const job of patch.jobs.upsert)jobs.set(job.id,{...jobs.get(job.id),...job});
  return {...previous,...patch.fields,jobs:patch.jobs.order.map(id=>jobs.get(id)).filter(Boolean)};
}
