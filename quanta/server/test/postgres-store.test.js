import test from "node:test";
import assert from "node:assert/strict";
import { createAuthStore } from "../auth-store.js";

function memoryPostgres(){
 let row=null,created=false;const rooms=new Map();
 return {get created(){return created;},async query(sql,values=[]){
  if(sql.startsWith("CREATE TABLE")){created=true;return {rows:[]};}
  if(sql.startsWith("SELECT data"))return {rows:row?[{data:row}]:[]};
  if(sql.startsWith("SELECT room_name, data"))return {rows:[...rooms].sort(([a],[b])=>a.localeCompare(b)).map(([room_name,data])=>({room_name,data}))};
  if(sql.startsWith("INSERT INTO quanta_room_state")){rooms.set(values[0],JSON.parse(values[1]));return {rows:[]};}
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


test("PostgreSQL room snapshots persist independently and reload in stable room order",async()=>{
 const pool=memoryPostgres();
 const first=createAuthStore({databasePool:pool});
 await first.ready();
 assert.deepEqual(await first.loadRoomSnapshots(),[]);
 await first.saveRoomSnapshot("world-room-2",{objectives:["world0:crystal:2"],buildBlocks:[]});
 await first.saveRoomSnapshot("world-room-1",{objectives:[],buildBlocks:[{id:"block_00000001",x:0,y:0.45,z:0,shape:0,colour:0}]});
 await first.saveRoomSnapshot("world-room-2",{objectives:["world0:crystal:2","world0:crystal:3"],buildBlocks:[]});
 const second=createAuthStore({databasePool:pool});
 assert.deepEqual(await second.loadRoomSnapshots(),[
  ["world-room-1",{objectives:[],buildBlocks:[{id:"block_00000001",x:0,y:0.45,z:0,shape:0,colour:0}]}],
  ["world-room-2",{objectives:["world0:crystal:2","world0:crystal:3"],buildBlocks:[]}]
 ]);
});

test("PostgreSQL room snapshot writes reject invalid room identifiers and payloads",async()=>{
 const store=createAuthStore({databasePool:memoryPostgres()});
 await assert.rejects(store.saveRoomSnapshot("../escape",{objectives:[],buildBlocks:[]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:"not-an-array",buildBlocks:[]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:Array(129).fill("objective"),buildBlocks:[]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:[],buildBlocks:Array(49).fill({id:"block"})}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:["../unsafe"],buildBlocks:[]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:["world0:crystal:99"],buildBlocks:[]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:["world0:crystal:1","world0:crystal:1"],buildBlocks:[]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:[],buildBlocks:[{id:"block_00000001",x:100,y:1,z:0,shape:0,colour:0}]}),/invalid_room_snapshot/);
 await assert.rejects(store.saveRoomSnapshot("valid-room",{objectives:[],buildBlocks:[{id:"block_00000001",x:0,y:1,z:0,shape:0,colour:0},{id:"block_00000001",x:1,y:1,z:1,shape:1,colour:1}]}),/invalid_room_snapshot/);
});

test("file-backed account stores report no PostgreSQL room snapshot adapter",async()=>{
 const store=createAuthStore();
 assert.equal(await store.loadRoomSnapshots(),null);
 assert.equal(await store.saveRoomSnapshot("file-room",{objectives:[],buildBlocks:[]}),false);
});
