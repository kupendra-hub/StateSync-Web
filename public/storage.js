/* IndexedDB storage, scoped by account through the supplied keys. */
window.StateStore = (() => {
  let opening;
  function open() {
    if (!opening) opening = new Promise((resolve,reject) => {
      const request=indexedDB.open('statesync_day4',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('records');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
      request.onblocked=()=>reject(new Error('IndexedDB upgrade blocked'));
    });
    return opening;
  }
  async function operation(mode,run) {
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('records',mode);
      const request=run(tx.objectStore('records'));
      tx.oncomplete=()=>resolve(request.result);
      tx.onerror=()=>reject(tx.error || request.error);
      tx.onabort=()=>reject(tx.error || new Error('Storage aborted'));
    });
  }
  return {get:key=>operation('readonly',s=>s.get(key)),put:(key,value)=>operation('readwrite',s=>s.put(value,key)),remove:key=>operation('readwrite',s=>s.delete(key)),keys:()=>operation('readonly',s=>s.getAllKeys())};
})();
