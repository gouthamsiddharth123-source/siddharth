import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {AuthError,createAuthStore} from "../auth-store.js";
test("admin overview is protected by the server allowlist",async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createAuthStore({filePath:join(dir,"accounts.json"),adminUsernames:"RootPilot"});
 const admin=await store.register("RootPilot","a-long-admin-password-123");
 const player=await store.register("RegularPilot","a-long-player-password-123");
 const data=await store.getAdminOverview(admin.token);
 assert.equal(data.accounts.total,2);assert.equal(data.username,"RootPilot");
 await assert.rejects(store.getAdminOverview(player.token),(e)=>e instanceof AuthError&&e.code==="admin_required"&&e.status===403);
});
test("admin access stays disabled without an allowlist",async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-off-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createAuthStore({filePath:join(dir,"accounts.json"),adminUsernames:""});
 const account=await store.register("NoAdminPilot","a-long-no-admin-password-123");
 await assert.rejects(store.getAdminOverview(account.token),(e)=>e.code==="admin_required");
});

test("admin account listing is allowlist-protected and omits private credentials",async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-accounts-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createAuthStore({filePath:join(dir,"accounts.json"),adminUsernames:"RootPilot"});
 const admin=await store.register("RootPilot","a-long-admin-password-123");
 const player=await store.register("RegularPilot","a-long-player-password-123");
 const rows=await store.getAdminAccounts(admin.token);
 assert.equal(rows.length,2);
 assert.ok(rows.some((row)=>row.username==="RootPilot"));
 assert.ok(rows.every((row)=>!Object.hasOwn(row,"passwordHash")&&!Object.hasOwn(row,"salt")));
 await assert.rejects(store.getAdminAccounts(player.token),(e)=>e instanceof AuthError&&e.code==="admin_required"&&e.status===403);
});

test("admin suspension revokes sessions and restore permits a fresh login",async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-suspend-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createAuthStore({filePath:join(dir,"accounts.json"),adminUsernames:"RootPilot"});
 const admin=await store.register("RootPilot","a-long-admin-password-123");
 const player=await store.register("RegularPilot","a-long-player-password-123");
 const row=(await store.getAdminAccounts(admin.token)).find((item)=>item.username==="RegularPilot");
 await assert.rejects(store.setAdminAccountStatus(player.token,row.id,"suspend","not allowed"),(e)=>e.code==="admin_required");
 await assert.rejects(store.setAdminAccountStatus(admin.token,row.id,"suspend",""),(e)=>e.code==="suspension_reason_required");
 const result=await store.setAdminAccountStatus(admin.token,row.id,"suspend","Community rules review");
 assert.equal(result.suspended,true);assert.equal(result.sessionsRevoked,1);
 assert.equal(await store.getAccount(player.token),null);
 await assert.rejects(store.login("RegularPilot","a-long-player-password-123"),(e)=>e.code==="account_suspended"&&e.status===403);
 await assert.rejects(store.setAdminAccountStatus(admin.token,admin.id,"suspend","self"),(e)=>e.code==="protected_admin_account");
 await store.setAdminAccountStatus(admin.token,row.id,"restore");
 const restored=await store.login("RegularPilot","a-long-player-password-123");
 assert.equal(restored.username,"RegularPilot");
});

test("admin suspension and restoration create a protected persistent audit trail",async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-audit-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const filePath=join(dir,"accounts.json");
 const store=createAuthStore({filePath,adminUsernames:"RootPilot"});
 const admin=await store.register("RootPilot","a-long-admin-password-123");
 const player=await store.register("RegularPilot","a-long-player-password-123");
 const row=(await store.getAdminAccounts(admin.token)).find((item)=>item.username==="RegularPilot");
 await store.setAdminAccountStatus(admin.token,row.id,"suspend","Repeated community rule violations");
 await store.setAdminAccountStatus(admin.token,row.id,"restore");
 const entries=await store.getAdminAuditLog(admin.token);
 assert.equal(entries.length,2);
 assert.deepEqual(entries.map((entry)=>entry.action),["restore","suspend"]);
 assert.ok(entries.every((entry)=>entry.actor==="RootPilot"&&entry.target==="RegularPilot"));
 assert.equal(entries[1].reason,"Repeated community rule violations");
 assert.ok(entries.every((entry)=>!Object.hasOwn(entry,"passwordHash")&&!Object.hasOwn(entry,"salt")));
 await assert.rejects(store.getAdminAuditLog(player.token),(e)=>e instanceof AuthError&&e.code==="admin_required"&&e.status===403);
 const reloaded=createAuthStore({filePath,adminUsernames:"RootPilot"});
 const fresh=await reloaded.login("RootPilot","a-long-admin-password-123");
 assert.equal((await reloaded.getAdminAuditLog(fresh.token)).length,2);
});


test("admin account directory supports bounded server-side pagination and username search",async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-pages-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createAuthStore({filePath:join(dir,"accounts.json"),adminUsernames:"RootPilot"});
 const admin=await store.register("RootPilot","a-long-admin-password-123");
 for(let index=0;index<7;index++) await store.register("Pilot"+String(index).padStart(2,"0"),"a-long-player-password-123");
 const first=await store.getAdminAccounts(admin.token,{limit:3,offset:0});
 assert.equal(first.total,8);assert.equal(first.accounts.length,3);assert.equal(first.hasMore,true);
 const second=await store.getAdminAccounts(admin.token,{limit:3,offset:3});
 assert.equal(second.accounts.length,3);assert.notEqual(first.accounts[0].id,second.accounts[0].id);
 const filtered=await store.getAdminAccounts(admin.token,{limit:50,offset:0,query:"pilot0"});
 assert.equal(filtered.total,7);assert.ok(filtered.accounts.every((item)=>item.username.toLowerCase().includes("pilot0")));
 const bounded=await store.getAdminAccounts(admin.token,{limit:1000,offset:-5});
 assert.equal(bounded.limit,100);assert.equal(bounded.offset,0);
 await assert.rejects(store.getAdminAccounts("invalid-token",{limit:10}),(e)=>e instanceof AuthError&&e.code==="unauthorized");
});


test("admin audit API supports bounded pagination and category filters",async(t)=> {
 const dir=await mkdtemp(join(tmpdir(),"quanta-admin-audit-pages-"));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createAuthStore({filePath:join(dir,"accounts.json"),adminUsernames:"RootPilot"});
 const admin=await store.register("RootPilot","a-long-admin-password-123");
 const player=await store.register("RegularPilot","a-long-player-password-123");
 const target=(await store.getAdminAccounts(admin.token)).find((item)=>item.username==="RegularPilot");
 for(let i=0;i<3;i++){await store.setAdminAccountStatus(admin.token,target.id,"suspend","Review "+i);await store.setAdminAccountStatus(admin.token,target.id,"restore");}
 const page=await store.getAdminAuditLog(admin.token,{limit:2,offset:0});
 assert.equal(page.entries.length,2);assert.equal(page.total,6);assert.equal(page.hasMore,true);
 const filtered=await store.getAdminAuditLog(admin.token,{limit:10,offset:0,category:"account"});
 assert.equal(filtered.total,6);
 const bounded=await store.getAdminAuditLog(admin.token,{limit:500,offset:-4});
 assert.equal(bounded.limit,100);assert.equal(bounded.offset,0);
 await assert.rejects(store.getAdminAuditLog(player.token,{limit:10}),(e)=>e instanceof AuthError&&e.code==="admin_required");
});
