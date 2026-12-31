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
