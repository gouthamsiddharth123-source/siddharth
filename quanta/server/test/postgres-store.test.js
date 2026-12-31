import test from "node:test";
import assert from "node:assert/strict";
import { createAuthStore } from "../auth-store.js";

function memoryPostgres(){
 let row=null,created=false;
 return {get created(){return created;},async query(sql,values=[]){
  if(sql.startsWith("CREATE TABLE")){created=true;return {rows:[]};}
  if(sql.startsWith("SELECT data"))return {rows:row?[{data:row}]:[]};
  if(sql.startsWith("INSERT INTO quanta_state (id, version, data, updated_at)")){row=JSON.parse(values[0]);return {rows:[]};}
  if(sql.startsWith("INSERT INTO quanta_state (id, version, data)")){if(!row)row=JSON.parse(values[0]);return {rows:[]};}
  throw new Error("Unexpected SQL in test: "+sql);
 }};
}
test("PostgreSQL-backed account store initializes, persists and reloads state",async()=>{
 const pool=memoryPostgres();
 const first=createAuthStore({databasePool:pool,adminUsernames:"CloudAdmin"});
 const account=await first.register("CloudAdmin","a-long-postgres-password-123");
 assert.equal(pool.created,true);
 assert.equal((await first.getAdminOverview(account.token)).accounts.total,1);
 const second=createAuthStore({databasePool:pool});
 const login=await second.login("CloudAdmin","a-long-postgres-password-123");
 assert.equal(login.username,"CloudAdmin");
 assert.equal((await second.getProfile(login.token)).username,"CloudAdmin");
});
