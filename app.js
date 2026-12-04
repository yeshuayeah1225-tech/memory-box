'use strict';
const $=id=>document.getElementById(id), API='https://yeshuayeah-memory-box.yeshuayeah1225.workers.dev/api/v1/', ART='https://yeshuayeah1225-tech.github.io/prayer-box/art/';
document.querySelectorAll('[data-art]').forEach(i=>i.src=ART+'character-'+i.dataset.art+'.webp');
const collectionPausedMessage='市集收到的照片和影片比較多，目前暫停收件。請保留原檔，晚點再試。';
function showError(message,retry=false){
  const dialog=$('errorCard');
  const paused=message===collectionPausedMessage;
  $('errorTitle').textContent=paused?'目前暫停收件':'哎呀，小怪物遇到一點小狀況！';
  $('errorTitle').style.color=paused?'#942e26':'';
  $('errorTitle').style.fontSize=paused?'1.25rem':'';
  $('error').textContent=message;
  $('retryLoad').hidden=!retry;
  if(message&&!dialog.open&&!$('success').open)dialog.showModal();
  if(!message&&dialog.open)dialog.close();
}
$('dismissError').onclick=()=>$('errorCard').close();
$('retryLoad').onclick=()=>{showError('');$('day').replaceChildren();load();};
let config,files=[],batch,entries=[],offsets=new Map(),previews=new Map(),widget,token='',busy=false,finished=false;
const types={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',heif:'image/heif',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
const mime=f=>f.type&&Object.values(types).includes(f.type)?f.type:(!f.type||f.type==='application/octet-stream'?types[f.name.split('.').pop().toLowerCase()]:'');const mb=n=>(n/1048576).toFixed(2)+' MiB';
async function request(path,options={}){
  const r=await fetch(API+path,{
    cache:'no-store',credentials:'omit',
    signal:AbortSignal.timeout(path==='uploads/chunk'?120000:25000),
    ...options
  });
  const d=await r.json();
  if(!r.ok)throw Error(d.error||r.status);
  return d;
}
function ready(){ $('go').disabled=busy||finished||!config?.event.uploadsEnabled||(!batch&&(!files.length||!token||!$('agree').checked)); }
function render(){for(const [file,url] of previews){
  if(!files.includes(file)){URL.revokeObjectURL(url);previews.delete(file);}
}$('items').replaceChildren();for(const f of files){const li=document.createElement('li'),t=mime(f);if(t?.startsWith('image/')&&!/hei[cf]/.test(t)){const img=document.createElement('img');img.alt='本機預覽';img.loading='lazy';img.decoding='async';if(!previews.has(f))previews.set(f,URL.createObjectURL(f));img.src=previews.get(f);li.append(img);}const s=document.createElement('span');const entry=entries.find(x=>x.original_name===f.name);s.textContent=f.name+' · '+mb(f.size)+(entry?' · '+Math.floor((offsets.get(entry.id)||0)/f.size*100)+'%':'');li.append(s);if(!batch&&!busy){const b=document.createElement('button');b.type='button';b.textContent='移除';b.onclick=()=>{if(busy||batch)return;files=files.filter(x=>x!==f);render();};li.append(b);}$('items').append(li);}const total=files.reduce((a,f)=>a+f.size,0),sent=[...offsets.values()].reduce((a,n)=>a+n,0);$('total').textContent=files.length+' 個檔案 · '+mb(total);$('progress').value=total?Math.floor(sent/total*100):0;$('amount').textContent=$('progress').value+'% · '+mb(sent)+' / '+mb(total)+'（伺服器確認）';ready();}
function validate(list){const l=config.limits;if(list.length>l.files)throw Error('一次最多 '+l.files+' 個檔案');if(new Set(list.map(f=>f.name)).size!==list.length)throw Error('檔名重複，請先移除其中一個');let total=0;for(const f of list){const t=mime(f);if(!t||!f.size||f.size>(t.startsWith('image/')?l.photoBytes:l.videoBytes))throw Error('格式或容量不符合限制：'+f.name);total+=f.size;}if(total>l.batchBytes)throw Error('整批容量超過限制');}
const fileInput=$('files');
fileInput.addEventListener('click',()=>{
  $('status').textContent='確認選取後，請等手機把檔案交給網站。';
});
fileInput.addEventListener('cancel',()=>{
  $('status').textContent=files.length?'已選 '+files.length+' 個檔案，尚未上傳。':'準備好分享了嗎？';
});
fileInput.onchange=()=>{
  const selected=Array.from(fileInput.files);
  fileInput.value='';
  if(busy||batch||!selected.length)return;
  const next=[...files], rejected=[];
  for(const file of selected){
    try{
      validate([...next,file]);
      next.push(file);
    }catch(error){
      rejected.push(file.name+'：'+error.message);
    }
  }
  const added=next.length-files.length;
  files=next;
  $('status').textContent='新增 '+added+' 個，目前共 '+files.length+' 個，尚未上傳。';
  showError(rejected.length
    ? '有 '+rejected.length+' 個檔案未加入，已保留可用的檔案。'+rejected.slice(0,2).join('；')
    :'');
  render();
};$('agree').onchange=ready;
function captcha(){if(!window.turnstile){$('status').textContent='人機驗證尚未載入';showError('請重新整理頁面，讓小怪物再試一次。');return;}widget=turnstile.render('#captcha',{sitekey:config.turnstileSiteKey,action:'memory_box_batch',size:'flexible',theme:'light',appearance:'interaction-only',callback:t=>{token=t;ready();},'expired-callback':()=>{token='';ready();},'error-callback':()=>{token='';ready();if(busy||batch||finished)return;showError('小怪物暫時無法確認你的身分，請稍後再試。');}});}
async function load(){
  if(location.hash==='#preview-capacity-full'){
    $('fields').disabled=true;
    $('go').disabled=true;
    $('status').textContent='暫停收件預覽 · 不會送出檔案';
    showError(collectionPausedMessage);
    return;
  }
try{config=await request('event');for(const d of config.event.days){const o=document.createElement('option');o.value=d;o.textContent=d;$('day').append(o);}const today=new Intl.DateTimeFormat('sv-SE',{timeZone:config.event.timezone}).format(new Date());if(config.event.days.includes(today))$('day').value=today;const l=config.limits;$('limits').textContent=`最多 ${l.files} 個檔案；照片 ${mb(l.photoBytes)}、影片 ${mb(l.videoBytes)}、整批 ${mb(l.batchBytes)}`;$('status').textContent=config.event.uploadsEnabled?'準備好分享了嗎？':'目前尚未開放上傳，期待市集與你相見！';$('fields').disabled=!config.event.uploadsEnabled;if(config.event.uploadsEnabled)captcha();}catch{$('status').textContent='暫時無法確認活動狀態';showError('小怪物暫時連不上市集，請稍後再試。',true);}ready();}
let waitingTimer, waitingSince=0, activeFile=0;
const waitingLines=['小怪物們正在努力搬運你的回憶！','一點一滴，把美好收藏起來 ♡','嘿咻、嘿咻！小怪物們還在努力中。','影片和照片有點重，謝謝你陪我們慢慢搬！','美好的瞬間值得等待，謝謝你的耐心 ♡'];
function updateWaiting(){
  const box=$('progressBox');
  const title=box.querySelector('strong');
  const elapsed=Math.floor((Date.now()-waitingSince)/1000);
  title.textContent=waitingLines[Math.min(waitingLines.length-1,Math.floor(elapsed/8))];
  const count=entries.filter(item=>offsets.get(item.id)===item.size_bytes).length;
  let note=box.querySelector('#waitingNote');
  if(!note){note=document.createElement('p');note.id='waitingNote';note.style.cssText='margin:4px 0;font-size:12px;line-height:1.5';title.after(note);}
  note.textContent=(activeFile?'正在處理第 '+activeFile+' / '+files.length+' 個檔案':'正在準備你的回憶')+' · 已完成 '+count+' / '+files.length+' 個';
}
function startWaiting(){clearInterval(waitingTimer);waitingSince=Date.now();activeFile=0;updateWaiting();waitingTimer=setInterval(updateWaiting,1000);}
function stopWaiting(){clearInterval(waitingTimer);}
function verifyEntries(list){
  if(!Array.isArray(list)||list.length!==files.length||new Set(list.map(item=>item.id)).size!==files.length||
    new Set(list.map(item=>item.original_name)).size!==files.length||
    list.some(item=>!files.some(f=>f.name===item.original_name&&f.size===item.size_bytes&&mime(f)===item.mime_type))){
    throw Error('FILE_MISMATCH');
  }
  return list;
}
function verifyOffset(response,size){
  if(response.done===true)return size;
  if(!Number.isSafeInteger(response.offset)||response.offset<0||response.offset>=size)throw Error('INVALID_OFFSET');
  return response.offset;
}
async function call(action,body=null,headers={}){return request('uploads/'+action,{method:'POST',headers:{'X-Batch-Id':batch.batch.id,'X-Batch-Token':batch.credential,...headers},body});}
$('form').onsubmit=async e=>{e.preventDefault();if(busy||finished||!config?.event.uploadsEnabled)return;busy=true;$('fields').disabled=true;render();$('progressBox').hidden=false;startWaiting();showError('');$('status').textContent='上傳中，建議停留在此頁，暫時不要切換 App、鎖定螢幕或重新整理。';try{if(!batch){validate(files);batch=await request('batches',{method:'POST',body:new URLSearchParams({day:$('day').value,files:JSON.stringify(files.map(f=>({name:f.name,type:mime(f),size:f.size}))),'cf-turnstile-response':token})});}if(!entries.length)entries=verifyEntries(batch.files??(await call('list')).files);for(const item of entries){activeFile=entries.indexOf(item)+1;updateWaiting();const f=files.find(x=>x.name===item.original_name&&x.size===item.size_bytes&&mime(x)===item.mime_type);if(!f)throw Error('FILE_MISMATCH');const h={'X-File-Id':item.id};let d=await call('init',null,h);if(!d.done){const sh={...h,'X-Upload-Session':d.session};if(d.offset!==0)d=await call('status',null,sh);offsets.set(item.id,verifyOffset(d,f.size));render();while(!d.done){const n=d.offset;d=await call('chunk',f.slice(n,Math.min(n+config.limits.chunkBytes,f.size)),{...sh,'X-Upload-Offset':String(n),'Content-Type':'application/octet-stream'});if(!d.done&&d.offset<=n)throw Error('NO_PROGRESS');offsets.set(item.id,verifyOffset(d,f.size));if(!d.done)render();}}offsets.set(item.id,f.size);render();}stopWaiting();finished=true;files=[];entries=[];batch=null;offsets.clear();$('agree').checked=false;$('progressBox').hidden=true;$('status').textContent='這批已上傳完成';render();showError('');$('success').showModal();}catch(e){stopWaiting();$('progressBox').hidden=true;$('status').textContent='上傳暫停';showError(e.message==='UPLOADS_CLOSED'?'市集目前未開放收件。請保留原檔，等重新開放後再試。':e.message==='QUOTA_LIMIT'?collectionPausedMessage:e.message==='UPLOAD_RATE_LIMITED'?'小怪物正在接收好多回憶，你選好的檔案還在，請稍等一下再試。':batch?'請保留此頁，回到前景並確認網路後，按「繼續上傳」。':'暫時無法開始上傳。你選好的檔案還在，請重新驗證後再試一次。');$('go').textContent=batch?'繼續上傳':'分享我的市集瞬間';if(!batch){$('fields').disabled=false;token='';if(widget!==undefined&&window.turnstile)turnstile.reset(widget);}}finally{stopWaiting();busy=false;if(!batch&&!finished)render();else ready();}};
$('again').onclick=()=>$('success').close();
$('success').addEventListener('close',()=>{
  finished=false;
  $('fields').disabled=false;
  $('go').textContent='分享我的市集瞬間';
  $('status').textContent='準備好分享了嗎？';
  token='';
  if(widget!==undefined&&window.turnstile)turnstile.reset(widget);
  ready();
});
for(const link of document.querySelectorAll('a[href]')){
  link.addEventListener('click',e=>{
    if(!(busy||batch)||link.target==='_blank'||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
    e.preventDefault();
    showError('這批還沒傳完。請先留在這頁，等完成後再返回市集。');
  });
}
window.addEventListener('beforeunload',e=>{if(busy||batch&&!finished){e.preventDefault();e.returnValue='';}});window.addEventListener('scroll',()=>{$('top').hidden=scrollY<600;},{passive:true});$('top').onclick=()=>window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});load();

