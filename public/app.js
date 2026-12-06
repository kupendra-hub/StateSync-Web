'use strict';
const $=id=>document.getElementById(id);
const token=sessionStorage.getItem('statesync_token');
let user;
try { user=JSON.parse(sessionStorage.getItem('statesync_user')||'null'); } catch(e) { user=null; }
let prefix, socket, active=null, session={workspace_id:null,current_page:'home'}, list=[], connected=false, busy=false, syncing=false, applying=false, timer, ignorePositionUntil=0, rerun=false;
const drafts=new Map(), snapshots=new Map(), conflicts=new Map(), writes=new Map();
let localFailure=false, authenticated=false;
const clone=v=>JSON.parse(JSON.stringify(v));
const parse=v=>typeof v==='string'?JSON.parse(v):v;
const key=(kind,id='')=>prefix+kind+(id===''?'':':'+id);
const draftKey=id=>'statesync_draft_'+user.id+'_'+id;
const lastKey=()=> 'statesync_last_'+user.id;
const stateOf=w=>({...parse(w.state_data),title:parse(w.state_data)?.title??w.title??''});
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));return value;}
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const idOf=id=>String(id);
const status=(message,type)=>{$('syncStatus').textContent=message;$('syncStatus').className=type;};
const message=text=>{$('saveStatus').textContent=text;};
function storageWrite(k,v,remove=false) {
  const prior=writes.get(k)||Promise.resolve();
  const task=prior.catch(()=>{}).then(()=>remove?StateStore.remove(k):StateStore.put(k,v));
  writes.set(k,task);
  task.catch(e=>{localFailure=true;console.error('IndexedDB:',e);updateStatus();});
  return task;
}
function localPut(k,v) { try {localStorage.setItem(k,JSON.stringify(v));return true;} catch(e){console.error(e);return false;} }
function localRemove(k) {try {localStorage.removeItem(k);}catch(e){console.error(e);localFailure=true;}}
function localGet(k) {try {return JSON.parse(localStorage.getItem(k)||'null');}catch(e){return null;}}
function saveDraft(id,d) {
  id=idOf(id); drafts.set(id,d);
  const fallback=localPut(draftKey(id),d);
  storageWrite(key('draft',id),clone(d)).then(()=>{if(!fallback&&idOf(active?.id)===id&&drafts.get(id)===d)message('Draft saved in IndexedDB; synchronization pending.');}).catch(()=>{if(!fallback) message('WARNING: Local draft could not be stored. Keep this page open.');});
  updateStatus();return fallback;
}
function clearDraft(id) {
  id=idOf(id); drafts.delete(id); conflicts.delete(id);
  const tombstone={cleared:true,changedAt:Date.now()};
  localPut(draftKey(id),tombstone);
  storageWrite(key('draft',id),null,true).then(()=>{if(localGet(draftKey(id))?.cleared&&!drafts.has(id))localRemove(draftKey(id));}).catch(()=>{}); updateStatus();
}
function cacheWorkspace(w) {
  const id=idOf(w.id); w={...w,version:Number(w.version),state_data:stateOf(w)};
  const old=snapshots.get(id); if(old&&old.version>w.version) return old;
  snapshots.set(id,w); storageWrite(key('workspace',id),clone(w)); return w;
}
function cacheSession(s) {session=s; localPut(key('session'),s); storageWrite(key('session'),clone(s));}
function cacheList(rows) {list=rows;storageWrite(key('list'),clone(rows));}
function updateStatus() {
  const online=connected&&navigator.onLine;
  $('networkStatus').textContent=online?'Online':'Disconnected';$('networkStatus').className=online?'online':'offline';
  $('queueCount').textContent='Pending drafts: '+drafts.size+(localFailure?' (storage warning)':'');
  if(conflicts.size) status('Conflict needs attention','pending');
  else if(syncing) status('Syncing...','syncing');
  else if(drafts.size) status('Pending changes','pending');
  else if(online) status('Synced','synced');
  else status('Offline / disconnected','disconnected');
  if(!online) $('deviceCount').textContent='Connected sessions: unavailable';
}
async function api(url,method='GET',body) {
  const controller=new AbortController(); const timeout=setTimeout(()=>controller.abort(),8000);
  try {
    const options={method,cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},signal:controller.signal};
    if(body!==undefined) options.body=JSON.stringify(body);
    const response=await fetch(url,options);
    let data; try{data=await response.json();}catch(e){data={message:'Unexpected server response ('+response.status+')'};}
    if(response.status===401){sessionStorage.removeItem('statesync_token');sessionStorage.removeItem('statesync_user');location.replace('/login.html');}
    if(!response.ok){const e=new Error(data.message||'Request failed');e.status=response.status;throw e;}
    return data;
  } finally {clearTimeout(timeout);}
}
async function hydrate() {
  try {
    const keys=await StateStore.keys();
    for(const k of keys){if(typeof k!=='string'||!k.startsWith(prefix))continue; const v=await StateStore.get(k); if(!v)continue;
      if(k.startsWith(key('draft')+':')) drafts.set(k.slice((key('draft')+':').length),v);
      else if(k.startsWith(key('workspace')+':')) snapshots.set(idOf(v.id),v);
      else if(k===key('list')) list=v;
      else if(k===key('session')) session=v;
    }
  } catch(e){localFailure=true;console.error(e);}
  try {
    const p='statesync_draft_'+user.id+'_';
    for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k||!k.startsWith(p))continue;const d=localGet(k);if(d){const id=k.slice(p.length);const old=drafts.get(id);if(!old||(d.changedAt||0)>=(old.changedAt||0)){if(d.cleared){drafts.delete(id);storageWrite(key('draft',id),null,true).catch(()=>{});}else if(d.state)drafts.set(id,d);}}}
  }catch(e){console.error(e);}
  const saved=localGet(key('session'));if(saved)session=saved;
  for(const [id,d] of drafts) storageWrite(key('draft',id),clone(d));
  updateStatus();
}
function capture() {
  const content=$('workspaceContent');
  return {title:$('workspaceTitle').value,content:content.value,selectedComponent:$('selectedComponent').value,workflowStage:$('workflowStage').value,calculation:{amount:$('amount').value,quantity:$('quantity').value},formData:{name:$('formName').value,email:$('formEmail').value,course:$('formCourse').value},uiState:{scrollY:window.scrollY,cursorStart:content.selectionStart,cursorEnd:content.selectionEnd,page:'editor'},updatedAt:new Date().toISOString()};
}
function comparable(s){const v=clone(s||{});delete v.updatedAt;return v;}
function calculate(){$('total').textContent=Number($('amount').value)*Number($('quantity').value);}
function apply(s,position=true){
  applying=true;ignorePositionUntil=Date.now()+600;const textarea=$('workspaceContent');const start=textarea.selectionStart,end=textarea.selectionEnd;
  $('workspaceTitle').value=s.title||'';$('workspaceContent').value=s.content||'';$('selectedComponent').value=s.selectedComponent||'Revenue Chart';$('workflowStage').value=s.workflowStage||'1';$('amount').value=s.calculation?.amount??'0';$('quantity').value=s.calculation?.quantity??'1';$('formName').value=s.formData?.name||'';$('formEmail').value=s.formData?.email||'';$('formCourse').value=s.formData?.course||'';calculate();
  if(position){$('workspaceContent').setSelectionRange(s.uiState?.cursorStart||0,s.uiState?.cursorEnd||0);requestAnimationFrame(()=>window.scrollTo(0,s.uiState?.scrollY||0));}else textarea.setSelectionRange(Math.min(start,textarea.value.length),Math.min(end,textarea.value.length));
  applying=false;
}
function markChanged(){
  if(!active||applying)return;
  const id=idOf(active.id), old=drafts.get(id), state=capture(), base=old?.baseState||stateOf(active);
  if(same(comparable(state),comparable(old?.state||stateOf(active))))return;
  const d={state,baseVersion:old?.baseVersion??active.version,baseState:old?old.baseState:clone(base),changedAt:Date.now(),editId:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
  const backedUp=saveDraft(id,d);message(backedUp?'Draft saved locally; synchronization pending.':'Saving draft to IndexedDB...');
  if(conflicts.has(id)) showConflict(id);schedule();
}
function schedule(){clearTimeout(timer);timer=setTimeout(()=>syncAll(),800);}
function showWorkspace(w){
  active=w;const id=idOf(w.id),d=drafts.get(id);
  $('editorHeading').textContent=({document:'Document Editor',dashboard:'Dashboard Designer',form:'Smart Form'})[w.type]||'Workspace';
  $('dashboardOptions').hidden=w.type!=='dashboard';$('formOptions').hidden=w.type!=='form';$('homeSection').hidden=true;$('editor').hidden=false;$('historyPanel').hidden=true;
  $('versionInfo').textContent='State Version: '+w.version;apply(d?.state||stateOf(w));message(d?'Local draft restored.':'Workspace restored.');showConflict(id);
}
async function rememberPage(id,page){
  const s={workspace_id:id===null?null:Number(id),current_page:page,pending:true};cacheSession(s);
  if(navigator.onLine&&authenticated) await pushSession();
}
async function pushSession(){
  if(!session.pending||!navigator.onLine||!authenticated)return;
  const s=session;
  try{await api('/api/session','PUT',{workspaceId:s.workspace_id,page:s.current_page});if(session===s)cacheSession({...s,pending:false});}catch(e){console.error('Session save:',e);}
}
async function openWorkspace(id){
  if(busy)return;busy=true;
  try{
    let w=snapshots.get(idOf(id));
    if(navigator.onLine&&authenticated){try{w=cacheWorkspace(await api('/api/workspaces/'+id));}catch(e){if(e.status===404){alert('Workspace no longer exists on server. Local draft is retained.');}if(!w)throw e;}}
    if(!w){alert('Open this workspace online once before using it offline.');return;}
    const d=drafts.get(idOf(id));if(d&&!d.baseState&&Number(d.baseVersion)===w.version)saveDraft(id,{...d,baseState:clone(stateOf(w))});
    if(d&&Number(d.baseVersion)!==w.version) conflicts.set(idOf(id),w);
    showWorkspace(w);try{localStorage.setItem(lastKey(),String(id));}catch(e){console.error(e);}await rememberPage(id,'editor');schedule();
  }catch(e){alert(e.message);}finally{busy=false;}
}
function renderList(){
  const el=$('workspaceList');el.replaceChildren();
  const rows=new Map(list.map(w=>[idOf(w.id),w]));for(const [id,w] of snapshots)if(!rows.has(id)&&drafts.has(id))rows.set(id,w);
  if(!rows.size){el.textContent='No saved workspaces available.';return;}
  for(const [id,w] of rows){const item=document.createElement('div');item.className='workspace-item';const info=document.createElement('div'),h=document.createElement('h3'),p=document.createElement('p');h.textContent=drafts.get(id)?.state?.title||w.title;p.textContent=w.type+' | Version '+w.version+(drafts.has(id)?' | Pending draft':'')+(conflicts.has(id)?' | Conflict':'')+(!snapshots.has(id)?' | Online access required':'');info.append(h,p);const actions=document.createElement('div');actions.className='action-group';const open=document.createElement('button');open.textContent='Open';open.onclick=()=>openWorkspace(id);const del=document.createElement('button');del.textContent='Delete';del.className='delete-btn';del.onclick=()=>deleteWorkspace(id);actions.append(open,del);item.append(info,actions);el.append(item);}
}
async function loadList(){
  if(navigator.onLine&&authenticated){try{cacheList(await api('/api/workspaces'));}catch(e){console.error(e);}}
  renderList();
}
async function createWorkspace(type){
  if(busy)return;if(!navigator.onLine||!authenticated){alert('Creating new workspaces requires a server connection. You can edit cached workspaces offline.');return;}
  const title=prompt('Enter workspace name:');if(!title?.trim())return;
  busy=true;let id;
  try{const w=await api('/api/workspaces','POST',{title:title.trim(),type});id=w.id;await loadList();}catch(e){alert(e.message);}finally{busy=false;}
  if(id)await openWorkspace(id);
}
async function goHome(){if(busy)return;const previous=active?.id??session.workspace_id;active=null;$('editor').hidden=true;$('homeSection').hidden=false;window.scrollTo(0,0);await rememberPage(previous,'home');await loadList();}
async function resume(){const id=session.workspace_id||localStorage.getItem(lastKey())||list[0]?.id;if(id)await openWorkspace(id);else alert('No previous workspace found.');}
async function deleteWorkspace(id){
  if(busy||syncing)return;if(!navigator.onLine||!authenticated){alert('Deleting requires a server connection.');return;}
  if(!confirm('Permanently delete this workspace and its local draft?'))return;
  try{await api('/api/workspaces/'+id,'DELETE');clearDraft(id);snapshots.delete(id);storageWrite(key('workspace',id),null,true);if(idOf(active?.id)===idOf(id))await goHome();await loadList();}catch(e){alert(e.message);}
}
function setConflict(id,server){conflicts.set(id,server);if(idOf(active?.id)===id){message('Conflict detected. Your local draft is retained.');showConflict(id);}updateStatus();}
async function syncAll(){
  if(syncing){rerun=true;return;}if(!navigator.onLine||!authenticated)return;
  syncing=true;updateStatus();
  try{
    for(const [id] of Array.from(drafts.entries())){
      const d=drafts.get(id);if(!d||conflicts.has(id))continue;
      try{
        const latest=cacheWorkspace(await api('/api/workspaces/'+id));
        if(drafts.get(id)!==d){rerun=true;continue;}
        if(latest.version!==Number(d.baseVersion)){
          if(same(comparable(stateOf(latest)),comparable({...d.state,title:d.state.title.trim()}))){clearDraft(id);if(idOf(active?.id)===id){active=latest;$('versionInfo').textContent='State Version: '+latest.version;message('Previous synchronization confirmed.');}continue;}
          setConflict(id,latest);continue;
        }
        if(!d.state.title?.trim()){if(idOf(active?.id)===id)message('Enter a title before syncing.');continue;}
        const sent={...d.state,title:d.state.title.trim()};
        const result=await api('/api/workspaces/'+id,'PUT',{title:sent.title,state:sent,version:latest.version});
        const saved=cacheWorkspace({...latest,title:sent.title,state_data:sent,version:Number(result.version)});
        const current=drafts.get(id);
        if(current===d)clearDraft(id);
        else if(current){saveDraft(id,{...current,baseVersion:saved.version,baseState:clone(sent)});rerun=true;}
        if(idOf(active?.id)===id){active=saved;$('versionInfo').textContent='State Version: '+saved.version;if(!drafts.has(id)){$('workspaceTitle').value=sent.title;message('Automatically synchronized at '+new Date().toLocaleTimeString());showConflict(id);}}
      }catch(e){
        if(e.status===409){try{setConflict(id,cacheWorkspace(await api('/api/workspaces/'+id)));}catch(err){console.error(err);}}
        else if(e.status===404){setConflict(id,null);}
        else{console.error('Sync:',e);if(idOf(active?.id)===id)message('Synchronization pending: '+e.message);}
      }
    }
    await pushSession();
    if(!active)await loadList();
  }finally{syncing=false;updateStatus();if(rerun){rerun=false;schedule();}}
}
const fields=[['title'],['content'],['selectedComponent'],['workflowStage'],['calculation','amount'],['calculation','quantity'],['formData','name'],['formData','email'],['formData','course']];
function getField(obj,path){return path.reduce((v,k)=>v?.[k],obj);}
function setField(obj,path,value){let target=obj;for(const k of path.slice(0,-1)){target[k]??={};target=target[k];}const k=path[path.length-1];if(value===undefined)delete target[k];else target[k]=value;}
function mergeStates(base,mine,server,choices={}){
  const result=clone(server),overlaps=[];
  for(const path of fields){const k=path.join('.'),b=getField(base,path),m=getField(mine,path),s=getField(server,path);const mc=!same(m,b),sc=!same(s,b);if(mc&&sc&&!same(m,s)){if(!choices[k])overlaps.push(k);else setField(result,path,choices[k]==='mine'?m:s);}else if(mc)setField(result,path,m);}
  result.uiState=clone(mine.uiState||server.uiState||{});result.updatedAt=new Date().toISOString();return{result,overlaps};
}
function preview(s){return JSON.stringify(s,null,2);}
function showConflict(id){
  const panel=$('conflictPanel');const d=drafts.get(id);const has=conflicts.has(id)&&!!d;panel.hidden=!has;if(!has)return;
  const server=conflicts.get(id);$('localPreview').textContent=preview(d.state);$('serverPreview').textContent=server?preview(stateOf(server)):'Workspace deleted on server.';
  $('conflictMessage').textContent=!server?'The server workspace was deleted. Copy your draft before removing it.':!d.baseState?'Older draft has no common base. Choose a complete version.':'Both devices changed this workspace. Merge combines independent fields and asks about overlapping fields.';
  $('keepMine').disabled=!server;$('keepServer').disabled=!server;$('mergeBtn').disabled=!server||!d.baseState;
}
async function resolveConflict(mode){
  if(!active||syncing||busy)return;const id=idOf(active.id),d=drafts.get(id);if(!d||!conflicts.has(id))return;
  if(!navigator.onLine||!authenticated){alert('Reconnect before resolving a conflict.');return;}
  busy=true;
  try{
    const server=cacheWorkspace(await api('/api/workspaces/'+id));
    const displayed=conflicts.get(id);if(!displayed||server.version!==displayed.version||drafts.get(id)!==d){setConflict(id,server);alert('Version changed. Review the latest conflict before choosing.');return;}
    let result;
    if(mode==='server'){if(!confirm('Discard your unsynchronized draft and keep the server version?'))return;clearDraft(id);showWorkspace(server);message('Server version restored.');return;}
    if(mode==='mine'){if(!confirm('Keep your entire local version, replacing the current server fields?'))return;result=clone(d.state);}
    else{
      if(!d.baseState)return;const first=mergeStates(d.baseState,d.state,stateOf(server)),choices={};
      for(const field of first.overlaps){const path=field.split('.');const choice=prompt('Conflict in '+field+'\nMine: '+JSON.stringify(getField(d.state,path))+'\nServer: '+JSON.stringify(getField(stateOf(server),path))+'\nType MINE or SERVER (Cancel keeps draft).');if(!choice||!['mine','server'].includes(choice.toLowerCase().trim()))return;choices[field]=choice.toLowerCase().trim();}
      result=mergeStates(d.baseState,d.state,stateOf(server),choices).result;
    }
    conflicts.delete(id);saveDraft(id,{state:result,baseVersion:server.version,baseState:clone(stateOf(server)),changedAt:Date.now(),editId:Math.random().toString(36)});showWorkspace(server);message('Resolution queued.');schedule();
  }catch(e){alert(e.message);}finally{busy=false;updateStatus();}
}
async function refreshActive(){
  if(!active||busy||syncing||!authenticated||!navigator.onLine)return;
  const id=idOf(active.id);try{const w=cacheWorkspace(await api('/api/workspaces/'+id));if(idOf(active?.id)!==id)return;const d=drafts.get(id);if(d){if(w.version!==Number(d.baseVersion))setConflict(id,w);return;}if(w.version>active.version){active=w;apply(stateOf(w),false);$('versionInfo').textContent='State Version: '+w.version;message('Updated from another device.');}}catch(e){if(e.status===404&&drafts.has(id))setConflict(id,null);else console.error(e);}
}
async function showHistory(){
  if(!active)return;const id=idOf(active.id);$('historyPanel').hidden=false;const el=$('historyList');el.textContent='Loading history...';
  try{const rows=await api('/api/workspaces/'+id+'/history');if(idOf(active?.id)!==id)return;el.replaceChildren();if(!rows.length)el.textContent='No history recorded yet.';for(const row of rows){const div=document.createElement('div');div.className='history-item';const label=document.createElement('span');label.textContent='Version '+row.version+' | '+new Date(row.created_at).toLocaleString();const button=document.createElement('button');button.textContent='Restore as new version';button.onclick=()=>restoreHistory(id,row);div.append(label,button);el.append(div);}}catch(e){el.textContent='History unavailable: '+e.message;}
}
async function restoreHistory(id,row){
  if(!active||idOf(active.id)!==id||busy||syncing)return;if(drafts.has(id)){alert('Resolve or synchronize your pending draft first.');return;}if(!confirm('Restore version '+row.version+' as a new saved version?'))return;
  busy=true;try{const w=cacheWorkspace(await api('/api/workspaces/'+id));if(drafts.has(id)||idOf(active?.id)!==id)return;const state=clone(parse(row.state_data));saveDraft(id,{state,baseState:clone(stateOf(w)),baseVersion:w.version,changedAt:Date.now(),editId:Math.random().toString(36)});showWorkspace(w);schedule();}catch(e){alert(e.message);}finally{busy=false;}
}
async function authenticate(){
  try{const response=await api('/api/auth/me');const profile=response.user||response; if(profile.id!==undefined&&String(profile.id)!==String(user.id))throw new Error('Account mismatch');authenticated=true;$('userName').textContent='Welcome, '+(profile.name||user.name||'User');return true;}catch(e){authenticated=false;$('userName').textContent='Offline: '+(user.name||'User');console.error(e);if(e.status&&e.status!==503)throw e;return false;}
}
function connectSocket(){
  if(typeof io!=='function'){console.error('Socket.IO script unavailable');return;}
  socket=io({auth:{token}});socket.on('connect',async()=>{connected=true;updateStatus();try{if(!authenticated)await authenticate();if(authenticated){await syncAll();await refreshActive();}}catch(e){console.error(e);}});
  socket.on('disconnect',()=>{connected=false;updateStatus();});socket.on('connect_error',e=>{connected=false;updateStatus();console.error(e.message);});socket.on('device-count',n=>{$('deviceCount').textContent='Connected sessions: '+n;});
  socket.on('workspace-updated',data=>{if(idOf(active?.id)===idOf(data.id))refreshActive();else if(!active)loadList();});socket.on('workspace-list-changed',()=>loadList());socket.on('workspace-deleted',data=>{const id=idOf(data.id);if(drafts.has(id))setConflict(id,null);else{snapshots.delete(id);storageWrite(key('workspace',id),null,true);if(idOf(active?.id)===id){active=null;$('editor').hidden=true;$('homeSection').hidden=false;}}loadList();});
}
async function registerWorker(){
  if(!('serviceWorker' in navigator)){ $('offlineReady').textContent='Offline reopening needs localhost or HTTPS';return;}
  try{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;$('offlineReady').textContent=navigator.serviceWorker.controller?'Offline shell ready':'Offline shell installed; refresh once';navigator.serviceWorker.addEventListener('controllerchange',()=>{$('offlineReady').textContent='Offline shell ready';});}catch(e){$('offlineReady').textContent='Offline setup failed: '+e.message;console.error(e);}
}
async function initialize(){
  if(!token||!user?.id){location.replace('/login.html');return;}prefix='statesync4:'+user.id+':';
  $('userName').textContent='Loading '+(user.name||'account')+'...';
  await hydrate();
  document.querySelectorAll('[data-type]').forEach(b=>b.onclick=()=>createWorkspace(b.dataset.type));$('homeBtn').onclick=goHome;$('homeEditorBtn').onclick=goHome;$('resumeBtn').onclick=resume;$('saveBtn').onclick=syncAll;$('historyBtn').onclick=showHistory;$('closeHistory').onclick=()=>{$('historyPanel').hidden=true;};$('keepMine').onclick=()=>resolveConflict('mine');$('keepServer').onclick=()=>resolveConflict('server');$('mergeBtn').onclick=()=>resolveConflict('merge');
  $('logoutBtn').onclick=async()=>{if(syncing||busy)return;if(!confirm('Log out? Pending drafts remain on this device.'))return;await Promise.allSettled([...writes.values()]);socket?.disconnect();sessionStorage.removeItem('statesync_token');sessionStorage.removeItem('statesync_user');location.replace('/login.html');};
  document.querySelectorAll('#editor input,#editor textarea,#editor select').forEach(el=>el.addEventListener('input',()=>{calculate();markChanged();}));
  for(const event of ['click','keyup'])$('workspaceContent').addEventListener(event,()=>{if(Date.now()>ignorePositionUntil)markChanged();});
  window.addEventListener('scroll',()=>{if(Date.now()>ignorePositionUntil&&!busy)markChanged();});
  window.addEventListener('offline',()=>{connected=false;updateStatus();});window.addEventListener('online',async()=>{connected=Boolean(socket?.connected);updateStatus();try{await authenticate();await syncAll();await refreshActive();}catch(e){console.error(e);}});
  window.addEventListener('pagehide',()=>{if(active&&drafts.has(idOf(active.id)))localPut(draftKey(active.id),drafts.get(idOf(active.id)));});
  let online=false;try{if(navigator.onLine)online=await authenticate();else $('userName').textContent='Offline: '+(user.name||'User');}catch(e){$('workspaceList').textContent=e.message;return;}
  if(online){await loadList();try{if(session.pending)await pushSession();else{const s=await api('/api/session');if(s)cacheSession({...s,pending:false});}}catch(e){console.error(e);}}
  else renderList();
  if(session.current_page==='editor'&&session.workspace_id)await openWorkspace(session.workspace_id);
  connectSocket();registerWorker();
  setInterval(async()=>{if(!navigator.onLine||syncing)return;try{if(!authenticated)await authenticate();if(authenticated){if(drafts.size||session.pending)await syncAll();await refreshActive();}}catch(e){console.error(e);}},10000);
  updateStatus();console.log('StateSync Day 4 initialized');
}
initialize().catch(e=>{console.error(e);$('userName').textContent='Initialization failed';$('workspaceList').textContent=e.message;});
