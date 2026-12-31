import { sortCommunityWorlds } from "./community-worlds-sort.js";
export function createCommunityWorlds({requestApi,getApiBase,onOpen=()=>{},onPreview=()=>{}}={}){
 const nav=document.querySelector('.nav');
 const button=document.createElement('button');button.type='button';button.id='communityTab';button.textContent='COMMUNITY';button.setAttribute('aria-label','Browse community worlds');
 if(nav)nav.insertBefore(button,document.querySelector('#creatorStudioTab')||document.querySelector('#plusTab')||null);
 const style=document.createElement('style');
 style.textContent=[
 '.qc-panel{position:fixed;z-index:78;inset:0;display:none;overflow:auto;color:#edf7ff;background:radial-gradient(ellipse at 50% 0%,#253e66,#06111f 68%);font-family:Inter,ui-sans-serif,system-ui,sans-serif}',
 '.qc-panel.qc-open{display:block}.qc-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;background:#071522e8;border-bottom:1px solid #ffffff20;backdrop-filter:blur(14px)}',
 '.qc-title{font-size:23px;font-weight:950;letter-spacing:-.04em}.qc-sub{color:#91b6cb;font-size:10px;letter-spacing:.16em;margin-top:3px}.qc-content{width:min(1100px,calc(100% - 28px));margin:25px auto 45px}',
 '.qc-tools{display:grid;grid-template-columns:minmax(180px,1fr) minmax(220px,1fr) auto;gap:9px;align-items:end;padding:14px;border:1px solid #ffffff20;border-radius:16px;background:#0b1b2bdc}',
 '.qc-field{display:flex;flex-direction:column;gap:5px}.qc-field label{color:#9db8ca;font-size:10px;font-weight:800;letter-spacing:.09em} .qc-field input,.qc-field select{width:100%;min-width:0;padding:11px;border:1px solid #ffffff2b;border-radius:10px;background:#061321;color:white}',
 '.qc-panel button{border:1px solid #ffffff28;background:#10263c;color:#edf7ff;border-radius:10px;padding:10px 14px;cursor:pointer;font:inherit}.qc-panel button:hover{border-color:#7bdfff}.qc-catalog{display:grid;grid-template-columns:repeat(auto-fill,minmax(245px,1fr));gap:12px;margin-top:17px}',
 '.qc-card{padding:17px;border:1px solid #ffffff24;border-radius:16px;background:linear-gradient(145deg,#132a41,#081727);min-height:180px;display:flex;flex-direction:column;gap:9px}.qc-cover{width:100%;aspect-ratio:16/9;object-fit:cover;border:1px solid #ffffff25;border-radius:11px;background:#071522}.qc-card h3{font-size:18px;margin:0}.qc-card p{margin:0;color:#aec4d4;font-size:12px;line-height:1.5;flex:1}.qc-meta{font-size:10px;color:#80d7f1;letter-spacing:.07em}.qc-empty{margin-top:16px;padding:25px;border:1px dashed #ffffff3b;border-radius:15px;color:#a9c2d2;text-align:center;line-height:1.6}.qc-status{font-size:11px;color:#a5bdce;line-height:1.6;margin-top:11px}.qc-report-form{display:grid;gap:7px;padding:10px;border:1px solid #ffbf7966;border-radius:10px;background:#211b20}.qc-report-form[hidden]{display:none}.qc-report-form select,.qc-report-form textarea{box-sizing:border-box;width:100%;padding:9px;border:1px solid #ffffff33;border-radius:8px;background:#071725;color:#edf7ff;font:inherit}.qc-report-status{font-size:10px;color:#ffd9a8;line-height:1.4}',
 '@media(max-width:700px){.qc-head{padding:12px}.qc-title{font-size:18px}.qc-content{width:calc(100% - 18px);margin-top:14px}.qc-tools{grid-template-columns:1fr}.qc-tools button{width:100%}.qc-catalog{grid-template-columns:1fr}}'
 ].join('');
 document.head.appendChild(style);
 const panel=document.createElement('section');panel.className='qc-panel';panel.setAttribute('aria-label','QUANTA community worlds');
 panel.innerHTML='<div class="qc-head"><div><div class="qc-title">COMMUNITY WORLDS</div><div class="qc-sub">DISCOVER CREATOR-MADE 3D SCENES</div></div><button type="button" data-close>CLOSE ✕</button></div><div class="qc-content"><div class="qc-tools"><div class="qc-field"><label for="qcSearch">SEARCH WORLDS</label><input id="qcSearch" type="search" maxlength="60" placeholder="Search a world or creator"><label for="qcGenre">GENRE</label><select id="qcGenre"><option value="">ALL GENRES</option><option>Adventure</option><option>Obby</option><option>Racing</option><option>Sandbox</option><option>Social</option><option>Puzzle</option><option>Other</option></select><label for="qcSort">SORT BY</label><select id="qcSort"><option value="newest">NEWEST PUBLISHED</option><option value="updated">RECENTLY UPDATED</option><option value="name">NAME · A TO Z</option><option value="objects">MOST OBJECTS</option></select></div><div class="qc-field"><label for="qcServer">ACCOUNT SERVER ORIGIN</label><input id="qcServer" type="url" placeholder="https://your-quanta-server.example"></div><button type="button" data-refresh>REFRESH CATALOG</button><button type="button" data-saved aria-pressed="false">SAVED ONLY: OFF</button></div><div class="qc-status" id="qcStatus" role="status" aria-live="polite" aria-atomic="true">Browse the public catalog. Sign-in is not required.</div><div class="qc-catalog" id="qcCatalog"></div><div class="qc-empty" id="qcEmpty" hidden>Nothing to show yet. Refresh the catalog or try a different search.</div><div class="qc-status">World previews open in Creator Studio. The catalog stores safe 3D scene objects; it does not run creator-uploaded scripts or publish standalone game logic.</div><div class="qc-status">Reports are stored privately on the account server for moderation review. Sign in through Avatar Studio before reporting. Submitting a report does not automatically remove a world.</div></div>';
 document.body.append(panel);
 const $=s=>panel.querySelector(s),search=$('#qcSearch'),genreSelect=$('#qcGenre'),sortSelect=$('#qcSort'),server=$('#qcServer'),catalog=$('#qcCatalog'),empty=$('#qcEmpty'),status=$('#qcStatus'),savedButton=$('[data-saved]');
 const SAVED_KEY='quanta_saved_community_worlds_v1';const MAX_SAVED_WORLDS=500;let savedOnly=false;function readSaved(){try{const value=JSON.parse(localStorage.getItem(SAVED_KEY)||'[]');return new Set(Array.isArray(value)?value.filter(id=>typeof id==='string'&&id.length>0&&id.length<=128).slice(0,MAX_SAVED_WORLDS):[])}catch{return new Set()}}let savedIds=readSaved();
 server.value=localStorage.getItem('quanta_account_api_v1')||'http://localhost:8787';
 let worlds=[];
 function render(){
  const q=search.value.trim().toLowerCase();
  const filtered=sortCommunityWorlds(worlds.filter(w=>(w.name+' '+w.ownerName+' '+w.description).toLowerCase().includes(q)&&(!genreSelect.value||(w.genre||'Other')===genreSelect.value)&&(!savedOnly||savedIds.has(w.id))),sortSelect.value);
  catalog.replaceChildren();empty.hidden=filtered.length>0;empty.textContent=worlds.length===0?"No public worlds are available yet. Refresh the catalog to try again.":"No worlds match these filters. Try another search, genre, or turn off Saved Only.";
  filtered.forEach(world=>{
   const card=document.createElement('article');card.className='qc-card';
   const title=document.createElement('h3');title.textContent=world.name;
   const meta=document.createElement('div');meta.className='qc-meta';meta.textContent='BY '+world.ownerName.toUpperCase()+' · '+(world.genre||'OTHER').toUpperCase()+' · '+world.objectCount+' OBJECTS';
   const desc=document.createElement('p');desc.textContent=world.description||'No description provided.';
   const open=document.createElement('button');open.type='button';open.textContent='PREVIEW IN CREATOR STUDIO';open.addEventListener('click',async()=>{
    try{status.textContent='Loading '+world.name+'…';const base=server.value.trim();localStorage.setItem('quanta_account_api_v1',base);const detail=await requestApi('/api/worlds/'+encodeURIComponent(world.id),{method:'GET',base});panel.classList.remove('qc-open');await onPreview(detail.world)}
    catch(error){status.textContent=error.message||'Could not load this world.'}
   });
   const thumbnail=world.thumbnail;
   if(typeof thumbnail==='string'&&thumbnail.length<=5000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(thumbnail)){const image=document.createElement('img');image.className='qc-cover';image.loading='lazy';image.alt=world.name+' scene preview';image.src=thumbnail;card.append(image)}
   const save=document.createElement('button');save.type='button';save.textContent=savedIds.has(world.id)?'★ SAVED':'☆ SAVE WORLD';save.setAttribute('aria-pressed',String(savedIds.has(world.id)));
   save.addEventListener('click',()=>{const nextSavedIds=new Set(savedIds);if(nextSavedIds.has(world.id))nextSavedIds.delete(world.id);else{if(nextSavedIds.size>=MAX_SAVED_WORLDS){status.textContent='Bookmark limit reached (500). Remove a saved world before adding another.';return}nextSavedIds.add(world.id)}try{localStorage.setItem(SAVED_KEY,JSON.stringify([...nextSavedIds]));savedIds=nextSavedIds}catch{status.textContent='Could not save this bookmark. Browser storage may be full.';return}save.textContent=savedIds.has(world.id)?'★ SAVED':'☆ SAVE WORLD';save.setAttribute('aria-pressed',String(savedIds.has(world.id)));if(savedOnly)render()});
   const reportButton=document.createElement('button');reportButton.type='button';reportButton.textContent='REPORT WORLD';reportButton.setAttribute('aria-expanded','false');
   const reportForm=document.createElement('div');reportForm.className='qc-report-form';reportForm.hidden=true;reportForm.setAttribute('aria-label','Report '+world.name);
   const reason=document.createElement('select');reason.setAttribute('aria-label','Report reason');reason.required=true;
   [['','CHOOSE A REASON'],['inappropriate','Inappropriate content'],['harassment','Harassment or hateful content'],['misleading','Misleading description'],['broken','Broken or does not load'],['other','Other']].forEach(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;reason.append(option)});
   const note=document.createElement('textarea');note.rows=3;note.maxLength=240;note.placeholder='Additional details (optional · 240 characters max)';note.setAttribute('aria-label','Optional report details');
   const submitReport=document.createElement('button');submitReport.type='button';submitReport.textContent='SUBMIT REPORT';
   const reportStatus=document.createElement('div');reportStatus.className='qc-report-status';reportStatus.setAttribute('role','status');
   reportButton.addEventListener('click',()=>{reportForm.hidden=!reportForm.hidden;reportButton.setAttribute('aria-expanded',String(!reportForm.hidden));if(!reportForm.hidden)reason.focus()});
   submitReport.addEventListener('click',async()=>{
    if(!reason.value){reportStatus.textContent='Choose a reason before submitting.';reason.focus();return}
    submitReport.disabled=true;reportStatus.textContent='Sending report securely…';
    try{
     const base=server.value.trim();localStorage.setItem('quanta_account_api_v1',base);
     await requestApi('/api/worlds/'+encodeURIComponent(world.id)+'/report',{method:'POST',base,body:{reason:reason.value,note:note.value}});
     reportStatus.textContent='Report received by the QUANTA server. Thank you.';
     submitReport.textContent='REPORT SENT';reportButton.textContent='REPORT SENT';reportButton.disabled=true;
    }catch(error){
     const message=String(error.message||'Could not submit this report.');
     reportStatus.textContent=/unauthorized|sign in/i.test(message)?'Sign in through Avatar Studio before submitting a report.':message;
     submitReport.disabled=false;
    }
   });
   reportForm.append(reason,note,submitReport,reportStatus);
   card.append(title,meta,desc,save,open,reportButton,reportForm);catalog.append(card);
  });
 }
 let catalogRequestId=0;
 async function refresh(){
  const requestId=++catalogRequestId;
  status.setAttribute('aria-busy','true');status.textContent='Loading public worlds…';
  try{const base=server.value.trim();localStorage.setItem('quanta_account_api_v1',base);const result=await requestApi('/api/worlds',{method:'GET',base});if(requestId!==catalogRequestId)return;worlds=Array.isArray(result.worlds)?result.worlds:[];render();status.setAttribute('aria-busy','false');status.textContent=worlds.length+' public world'+(worlds.length===1?'':'s')+' found.'}
  catch(error){if(requestId!==catalogRequestId)return;worlds=[];render();status.setAttribute('aria-busy','false');status.textContent='Could not reach the public catalog: '+(error.message||'check the server origin and CORS settings.')}
 }
 function open(){onOpen();panel.classList.add('qc-open');refresh()}
 function close(){panel.classList.remove('qc-open')}
 button.addEventListener('click',open);
 panel.querySelector('[data-close]').addEventListener('click',close);
 panel.querySelector('[data-refresh]').addEventListener('click',refresh);
 savedButton.addEventListener('click',()=>{savedOnly=!savedOnly;savedButton.textContent='SAVED ONLY: '+(savedOnly?'ON':'OFF');savedButton.setAttribute('aria-pressed',String(savedOnly));render()});
 search.addEventListener('input',render);genreSelect.addEventListener('change',render);sortSelect.addEventListener('change',render);
 window.addEventListener('keydown',e=>{if(e.key==='Escape'&&panel.classList.contains('qc-open'))close()});
 return{open,close,refresh,dispose(){close();style.remove();panel.remove();button.remove()}};
}
