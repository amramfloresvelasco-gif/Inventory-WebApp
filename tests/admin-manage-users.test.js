'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let actor='owner@example.invalid',locked=false,lockReady=true,writes=0;
const date=new Date('2026-12-03T00:00:00Z');
const users=[
 {Email:actor,Role:'Administrator',Status:'Active',UpdatedAt:date,UpdatedBy:actor},
 {Email:'counter@example.invalid',Role:'Counter',Status:'Active',AssignedTeam:'A',TeamLocked:true,UpdatedAt:date,UpdatedBy:actor},
];
const countUser=users[1],rawBefore={...countUser};
const keys=['Email','Role','Status','AssignedTeam','TeamLocked','UpdatedAt','UpdatedBy'];
const ctx=vm.createContext({
 PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})},
 Session:{getActiveUser:()=>({getEmail:()=>actor})},
 SpreadsheetApp:{flush(){assert(locked);}},
 LockService:{getScriptLock:()=>({tryLock:()=>lockReady&&!locked&&(locked=true),releaseLock(){assert(locked);locked=false;}})}
});
vm.runInContext(fs.readFileSync('src/Code.gs','utf8'),ctx);
Object.assign(ctx,{
 invRows_:n=>n==='AppUsers'?users:[],
 invSheet_(n){assert.equal(n,'AppUsers');return {getLastRow:()=>users.length+1,getRange:(row,col,numRows,numCols)=>({
  setValues(data){assert(locked);assert.deepEqual([col,numRows,numCols],[1,1,7]);
   writes++;const u=users[row-2]??(users[row-2]={});data[0].forEach((v,i)=>u[keys[i]]=v);}
 })};}
});
const list=()=>ctx.apiInventoryAdminOverview();
const revision=email=>list().users.find(u=>u.email===email).revision;
const save=(mode,email,role,status,rev)=>ctx.apiInventoryAdminUpsertUser({mode,email,role,status,revision:rev});
const old=revision(countUser.Email);
assert.equal(list().currentUserEmail,'owner@example.invalid');
actor=countUser.Email;
assert.throws(list,/Administrator permission/);
assert.throws(()=>save('create','new@example.invalid','Counter','Active'),/Administrator permission/);
assert.throws(()=>ctx.doGet({parameter:{view:'entry'}}),/Employee counting has not been released/,'Manage Users must not release employee Counts');
actor='owner@example.invalid';
lockReady=false;assert.throws(()=>save('create','new@example.invalid','Counter','Active'),/busy/);lockReady=true;
assert.throws(()=>save('update',actor,'Counter','Active',revision(actor)),/own administrator access/);
assert.throws(()=>save('update',actor,'Administrator','Inactive',revision(actor)),/own administrator access/);
assert.throws(()=>save('create',' COUNTER@example.invalid ','Administrator','Inactive'),/already listed/);
assert.throws(()=>save('update','new@example.invalid','Administrator','Active',old),/changed elsewhere/);
assert.throws(()=>save('update',countUser.Email,'Counter','Inactive'),/changed elsewhere/);
assert.throws(()=>save('create','=BAD@example.invalid','Counter','Active'),/valid Workspace email/);
assert.throws(()=>save('create','new@example.invalid','Manager','Active'),/Invalid role/);
assert.equal(writes,0);
assert.equal(save('create',' New@Example.Invalid ','Counter','Active').email,'new@example.invalid');
assert.equal(users[2].TeamLocked,false);
assert.equal(save('update',countUser.Email,'Administrator','Inactive',old).ok,true);
assert.equal(countUser.Status,'Inactive');assert.equal(countUser.Role,'Administrator');
assert.equal(countUser.AssignedTeam,rawBefore.AssignedTeam);assert.equal(countUser.TeamLocked,rawBefore.TeamLocked);
assert.equal(countUser.UpdatedBy,actor);
assert.throws(()=>save('update',countUser.Email,'Counter','Active',old),/changed elsewhere/);
const current=revision(countUser.Email);
assert.equal(save('update',countUser.Email,'Administrator','Inactive',current).unchanged,true);
assert.equal(writes,2);
actor=countUser.Email;assert.throws(()=>ctx.invUser_(),/not active/);actor='owner@example.invalid';
assert.equal(save('update',countUser.Email,'Counter','Active',current).ok,true);
assert.equal(writes,3);assert.equal(locked,false);
console.log('Manage Users: role gates, self protection, duplicate create, stale edit, and status changes passed');
