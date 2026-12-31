import test from "node:test";
import assert from "node:assert/strict";
import { createAuthStore } from "../auth-store.js";

function memoryPostgres(){
 let row=null,created=false,roomSchemaStatements=0;const rooms=new Map();
 return {get created(){return created;},get roomSchemaStatements(){return roomSchemaStatements;},async query(sql,values=[]){
  if(sql.startsWith("CREATE TABLE") || sql.startsWith("ALTER TABLE")){created=true;if(sql.includes("quanta_room_state"))roomSchemaStatements++;return {rows:[]};}
  if(sql.startsWith("SELECT data"))return {rows:row?[{data:row}]:[]};
  if(sql.startsWith("SELECT room_name, data")){const selected=sql.includes("WHERE room_name = $1")?(rooms.has(values[0])?[[values[0],rooms.get(values[0])]]:[]):[...rooms].sort(([a],[b])=>a.localeCompare(b));return {rows:selected.map(([room_name,entry])=>({room_name,data:entry.data,revision:entry.revision}))};}
  if(sql.startsWith("INSERT INTO quanta_room_state")){const [name,json,expected]=values;const previous=rooms.get(name);if(sql.includes("WHERE quanta_room_state.revision = $3") && (previous?.revision || 0)!==expected)return {rows:[]};const revision=(previous?.revision || 0)+1;rooms.set(name,{data:JSON.parse(json),revision});return {rows:[{revision}]};}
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
 assert.equal(await first.saveRoomSnapshot("world-room-2",{objectives:["world0:crystal:2"],buildBlocks:[]},0),1);
 assert.equal(await first.saveRoomSnapshot("world-room-1",{objectives:[],buildBlocks:[{id:"block_00000001",x:0,y:0.45,z:0,shape:0,colour:0}]},0),1);
 assert.equal(await first.saveRoomSnapshot("world-room-2",{objectives:["world0:crystal:2","world0:crystal:3"],buildBlocks:[]},1),2);
 const second=createAuthStore({databasePool:pool});
 assert.equal(pool.roomSchemaStatements,2,"room table migration should run once per store");
 assert.deepEqual(await second.loadRoomSnapshots(),[
  ["world-room-1",{objectives:[],buildBlocks:[{id:"block_00000001",x:0,y:0.45,z:0,shape:0,colour:0}]},1],
  ["world-room-2",{objectives:["world0:crystal:2","world0:crystal:3"],buildBlocks:[]},2]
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


test("PostgreSQL room revisions reject stale writers without overwriting newer state",async()=>{
 const pool=memoryPostgres();
 const first=createAuthStore({databasePool:pool});
 const second=createAuthStore({databasePool:pool});
 const initial={objectives:["world0:crystal:1"],buildBlocks:[]};
 assert.equal(await first.saveRoomSnapshot("shared-room",initial,0),1);
 assert.equal(await second.saveRoomSnapshot("shared-room",{objectives:["world0:crystal:2"],buildBlocks:[]},1),2);
 await assert.rejects(first.saveRoomSnapshot("shared-room",{objectives:["world0:crystal:3"],buildBlocks:[]},1),error=>error.code==="ROOM_REVISION_CONFLICT");
 assert.deepEqual(await first.loadRoomSnapshots(),[["shared-room",{objectives:["world0:crystal:2"],buildBlocks:[]},2]]);
 await assert.rejects(first.saveRoomSnapshot("shared-room",initial,-1),/invalid_room_revision/);
});

test("PostgreSQL merged room writes preserve independent concurrent changes",async()=> {
 const pool=memoryPostgres();
 const first=createAuthStore({databasePool:pool});
 const second=createAuthStore({databasePool:pool});
 const base={objectives:["world0:crystal:1"],buildBlocks:[]};
 await first.saveRoomSnapshot("merge-room",base,0);
 const left={objectives:["world0:crystal:1","world0:crystal:2"],buildBlocks:[]};
 const right={objectives:["world0:crystal:1","world0:crystal:3"],buildBlocks:[]};
 const savedLeft=await first.saveRoomSnapshotMerged("merge-room",base,left,1);
 const savedRight=await second.saveRoomSnapshotMerged("merge-room",base,right,1);
 assert.equal(savedLeft.revision,2);
 assert.equal(savedRight.revision,3);
 assert.deepEqual(new Set(savedRight.snapshot.objectives),new Set(["world0:crystal:1","world0:crystal:2","world0:crystal:3"]));
 assert.deepEqual(await second.loadRoomSnapshots(),[["merge-room",savedRight.snapshot,3]]);
});
