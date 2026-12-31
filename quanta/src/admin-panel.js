const CSS=`.qadmin-launch{position:fixed;z-index:80;right:18px;top:82px;padding:10px 15px;border:1px solid #74dfff77;border-radius:12px;background:#102a40;color:#dff8ff;font-weight:900}.qadmin-overlay{display:none;position:fixed;z-index:90;inset:0;overflow:auto;background:#06101bf5;color:#edf5ff;padding:clamp(18px,4vw,48px);font:14px Inter,system-ui,sans-serif}.qadmin-overlay.open{display:block}.qadmin-wrap{max-width:1080px;margin:auto}.qadmin-top{display:flex;justify-content:space-between;align-items:center;gap:12px}.qadmin-title{font-size:clamp(28px,5vw,48px);font-weight:950}.qadmin-muted{color:#9fb4c8}.qadmin-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:22px 0}.qadmin-card,.qadmin-report{background:#102237;border:1px solid #ffffff1c;border-radius:15px;padding:16px}.qadmin-card b{display:block;font-size:28px;margin-top:8px}.qadmin-list{display:grid;gap:10px}.qadmin-actions{display:flex;gap:8px;flex-wrap:wrap}.qadmin-overlay button{border:1px solid #ffffff2b;border-radius:10px;background:#1a3853;color:#eaf8ff;padding:9px 12px;cursor:pointer}.qadmin-error{color:#ffb3b3}.qadmin-tag{font-size:11px;color:#86dfff;font-weight:800}`;
export function createAdminPanel({getSession,getApiBase,requestApi}){
 let button=null,overlay,content,started=false,lastToken=null;
 const el=(tag,cls="",value="")=>{const n=document.createElement(tag);n.className=cls;n.textContent=value;return n};
 const api=(path,options={})=>requestApi(path,{...options,base:getApiBase(),token:getSession()?.token});
 function close(){overlay?.classList.remove("open")}
 async function refresh(){
  const session=getSession();
  if(!session?.token){button?.remove();button=null;lastToken=null;close();return}
  if(lastToken===session.token)return;lastToken=session.token;
  try{await api("/api/admin/overview");if(!button){button=el("button","qadmin-launch","ADMIN");button.type="button";button.onclick=open;document.body.append(button)}}catch{button?.remove();button=null;close()}
 }
 function metric(label,value){const c=el("article","qadmin-card");c.append(el("span","qadmin-muted",label),el("b","",String(value??0)));return c}
 async function open(){
  overlay.classList.add("open");content.replaceChildren(el("p","qadmin-muted","Loading admin overview…"));
  try{
   const data=await api("/api/admin/overview"),o=data.overview,r=data.runtime;content.replaceChildren();
   const grid=el("div","qadmin-grid");
   [["ACCOUNTS",o.accounts.total],["NEW · 7 DAYS",o.accounts.createdLast7Days],["PUBLISHED WORLDS",o.worlds.total],["VISIBLE WORLDS",o.worlds.visible],["OPEN REPORTS",o.reports.open],["ONLINE PLAYERS",r.onlinePlayers],["ACTIVE ROOMS",r.activeRooms],["UPTIME · SEC",r.uptimeSeconds],["STORAGE",String(r.storage?.storage||"unknown").toUpperCase()],["DATABASE",r.storage?.ready?"READY":"UNAVAILABLE"]].forEach(x=>grid.append(metric(...x)));
   content.append(grid,el("p","qadmin-muted","Admin: "+o.username+" · Node "+r.nodeVersion+" · "+new Date(o.generatedAt).toLocaleString()),el("h2","","Platform accounts"));
   const accountSection=el("div","qadmin-list");accountSection.id="qadmin-accounts";content.append(accountSection);await loadAccounts();
   content.append(el("h2","","Admin activity log"));
   const auditList=el("div","qadmin-list");auditList.id="qadmin-audit";content.append(auditList);await loadAudit();
   content.append(el("h2","","Community moderation"));
   const list=el("div","qadmin-list");list.id="qadmin-reports";content.append(list);await loadReports();
  }catch(e){content.replaceChildren(el("p","qadmin-error",e.message||"Admin access unavailable."))}
 }
 async function loadAccounts(){
  const list=content.querySelector("#qadmin-accounts");if(!list)return;
  list.replaceChildren(el("p","qadmin-muted","Loading accounts…"));
  const search=el("input");search.type="search";search.placeholder="Search accounts by username…";
  search.setAttribute("aria-label","Search platform accounts");
  search.style.cssText="width:100%;box-sizing:border-box;padding:12px;border:1px solid #ffffff2b;border-radius:10px;background:#091a2b;color:#edf5ff;font:inherit;margin-bottom:10px";
  const results=el("div","qadmin-list"),pager=el("div","qadmin-actions");
  const previous=el("button","","PREVIOUS"),next=el("button","","NEXT"),pageLabel=el("span","qadmin-muted","Page 1");
  previous.type=next.type="button";previous.disabled=true;
  list.replaceChildren(search,results,pager);pager.append(previous,pageLabel,next);
  let offset=0,requestNumber=0;
  async function loadPage(){
   const current=++requestNumber;results.replaceChildren(el("p","qadmin-muted","Loading accounts…"));
   const query=search.value.trim();
   try{
    const data=await api("/api/admin/accounts?limit=50&offset="+offset+"&q="+encodeURIComponent(query));
    if(current!==requestNumber)return;
    results.replaceChildren();
    if(!data.accounts.length){results.append(el("p","qadmin-muted",query?"No accounts match this search.":"No accounts yet."))}
    for(const account of data.accounts){
     const card=el("article","qadmin-report");
     card.append(el("strong","",account.username),el("p","qadmin-muted","Created: "+(account.createdAt?new Date(account.createdAt).toLocaleString():"Unknown")+" · Profile: "+(account.hasProfile?"Saved":"Not set")));
     if(account.suspendedAt)card.append(el("p","qadmin-error","Suspended: "+account.suspensionReason));
     if(!account.isAdmin){
      const action=el("button","",account.suspendedAt?"RESTORE ACCOUNT":"SUSPEND ACCOUNT");
      action.onclick=async()=>{let reason="";if(!account.suspendedAt){reason=prompt("Reason for suspension (required):")||"";if(!reason.trim())return}
       action.disabled=true;try{await api("/api/admin/accounts/status",{method:"PUT",body:{accountId:account.id,action:account.suspendedAt?"restore":"suspend",reason}});await loadPage();await loadAudit()}
       catch(e){action.disabled=false;alert(e.message||"Account action failed.")}
      };card.append(action);
     }else card.append(el("span","qadmin-tag","PROTECTED ADMIN"));
     results.append(card);
    }
    previous.disabled=offset===0;
    next.disabled=!data.hasMore;
    pageLabel.textContent=data.total?("Showing "+(offset+1)+"–"+Math.min(offset+data.accounts.length,data.total)+" of "+data.total):"0 accounts";
   }catch(e){if(current===requestNumber)results.replaceChildren(el("p","qadmin-error",e.message||"Could not load accounts."))}
  }
  previous.onclick=()=>{offset=Math.max(0,offset-50);loadPage()};
  next.onclick=()=>{offset+=50;loadPage()};
  let searchDelay;
  search.addEventListener("input",()=>{clearTimeout(searchDelay);searchDelay=setTimeout(()=>{offset=0;loadPage()},180)});
  await loadPage();
 }
 async function loadAudit(){
  const list=content.querySelector("#qadmin-audit");if(!list)return;list.replaceChildren(el("p","qadmin-muted","Loading admin activity…"));
  try{
   const data=await api("/api/admin/audit?limit=50&offset=0");list.replaceChildren();
   if(!data.entries.length){list.append(el("p","qadmin-muted","No account moderation actions recorded."));return}
   for(const entry of data.entries){
    const card=el("article","qadmin-report");
    card.append(el("span","qadmin-tag",String(entry.action).toUpperCase()),el("strong","",entry.target),el("p","qadmin-muted",(entry.category==="community"?"Community moderation":"Account security")+" · By "+entry.actor+" · "+new Date(entry.createdAt).toLocaleString()));
    if(entry.reason)card.append(el("p","","Reason: "+entry.reason));
    list.append(card);
   }
   if(data.hasMore||data.offset>0){
    const controls=el("div","qadmin-actions"),previous=el("button","","PREVIOUS"),next=el("button","","NEXT");
    previous.disabled=data.offset===0;next.disabled=!data.hasMore;
    previous.onclick=()=>loadAuditPage(Math.max(0,data.offset-50));
    next.onclick=()=>loadAuditPage(data.offset+50);
    controls.append(previous,el("span","qadmin-muted","Showing "+(data.offset+1)+"–"+Math.min(data.offset+data.entries.length,data.total)+" of "+data.total),next);list.append(controls);
   }else list.append(el("p","qadmin-muted","Showing "+data.entries.length+" recent entries."));
  }catch(e){list.replaceChildren(el("p","qadmin-error",e.message||"Could not load admin activity."))}
 }
 async function loadAuditPage(offset){
  const list=content.querySelector("#qadmin-audit");if(!list)return;
  list.replaceChildren(el("p","qadmin-muted","Loading admin activity…"));
  try{
   const data=await api("/api/admin/audit?limit=50&offset="+offset);list.replaceChildren();
   for(const entry of data.entries){
    const card=el("article","qadmin-report");
    card.append(el("span","qadmin-tag",String(entry.action).toUpperCase()),el("strong","",entry.target),el("p","qadmin-muted",(entry.category==="community"?"Community moderation":"Account security")+" · By "+entry.actor+" · "+new Date(entry.createdAt).toLocaleString()));
    if(entry.reason)card.append(el("p","","Reason: "+entry.reason));
    list.append(card);
   }
   const controls=el("div","qadmin-actions"),previous=el("button","","PREVIOUS"),next=el("button","","NEXT");
   previous.disabled=offset===0;next.disabled=!data.hasMore;
   previous.onclick=()=>loadAuditPage(Math.max(0,offset-50));next.onclick=()=>loadAuditPage(offset+50);
   controls.append(previous,el("span","qadmin-muted","Showing "+(offset+1)+"–"+Math.min(offset+data.entries.length,data.total)+" of "+data.total),next);list.append(controls);
  }catch(e){list.replaceChildren(el("p","qadmin-error",e.message||"Could not load admin activity."))}
 }
 async function loadReports(){
  const list=content.querySelector("#qadmin-reports");if(!list)return;list.replaceChildren(el("p","qadmin-muted","Loading reports…"));
  try{
   const data=await api("/api/moderation/reports");list.replaceChildren();
   if(!data.reports.length){list.append(el("p","qadmin-muted","No community reports."));return}
   for(const report of data.reports){
    const card=el("article","qadmin-report");card.append(el("span","qadmin-tag",String(report.status||"open").toUpperCase()),el("strong","",report.worldName),el("p","qadmin-muted","Reporter: "+report.reporterName+" · "+report.reason),el("p","",report.note||"No extra note."));
    const actions=el("div","qadmin-actions");
    for(const action of (report.worldHidden?["restore_world","dismiss","reopen"]:["hide_world","dismiss","reopen"])){
     const b=el("button","",action.replaceAll("_"," ").toUpperCase());b.onclick=async()=>{b.disabled=true;try{await api("/api/moderation/reports",{method:"PUT",body:{reportId:report.id,action}});await loadReports();await loadAudit()}catch(e){b.disabled=false;alert(e.message)}};actions.append(b)
    }card.append(actions);list.append(card)
   }
  }catch(e){list.replaceChildren(el("p","qadmin-error",e.message||"Add this account to QUANTA_MODERATOR_USERNAMES to review reports."))}
 }
 function start(){
  if(started)return;started=true;const style=el("style");style.textContent=CSS;document.head.append(style);
  overlay=el("section","qadmin-overlay");overlay.setAttribute("aria-label","QUANTA administration");
  const wrap=el("div","qadmin-wrap"),top=el("div","qadmin-top"),refreshButton=el("button","","REFRESH"),closeButton=el("button","","CLOSE");
  top.append(el("div","qadmin-title","QUANTA CONTROL"),refreshButton,closeButton);refreshButton.onclick=open;closeButton.onclick=close;
  content=el("div");wrap.append(top,content);overlay.append(wrap);document.body.append(overlay);
  refresh();setInterval(refresh,2500);
 }
 return {start,refresh,close};
}
