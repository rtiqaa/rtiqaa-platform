import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import express from 'express';
import { personalLearningRouter } from '../server/platform/routes/personalLearningRoutes.ts';
import type { PlatformRequest } from '../server/platform/auth.ts';
import { personalLearningRepository } from '../server/platform/learning/personalLearningRepository.ts';
import type { User } from '../server/platform/types.ts';
let server: Server;
let base: string;
let context = 'PERSONAL';
let authenticated = true;
const originalGet = personalLearningRepository.get;
const originalSubmit = personalLearningRepository.submit;
before(async () => {
 const app = express(); app.use(express.json());
 app.use((req: PlatformRequest,_res,next)=> {
  if(authenticated) req.user={id:'actor'} as User;
  req.activeContext={type:context} as PlatformRequest['activeContext']; next();
 });
 app.use(personalLearningRouter);
 server=await new Promise<Server>(resolve=>{const listening=app.listen(0,'127.0.0.1',()=>resolve(listening));});
 base=`http://127.0.0.1:${(server.address() as {port:number}).port}/v`;
});
after(async()=>{personalLearningRepository.get=originalGet; personalLearningRepository.submit=originalSubmit; await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));});
test('router uses authenticated actor, PERSONAL context, strict payload and safe errors',async()=>{
 personalLearningRepository.get=async(accountId)=>{assert.equal(accountId,'actor');return {activity:null,progress:null};};
 let response=await fetch(base); assert.equal(response.status,200); assert.equal(response.headers.get('cache-control'),'no-store');
 context='ORGANIZATION'; response=await fetch(base); assert.equal(response.status,403);
 context='PERSONAL'; authenticated=false; response=await fetch(base); assert.equal(response.status,401);
 authenticated=true;
 response=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventId:'e',answerId:'a',actor:'forged'})}); assert.equal(response.status,400);
 personalLearningRepository.submit=async()=>{throw new Error('secret database error');};
 response=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventId:'e',answerId:'a'})});
 assert.equal(response.status,500); assert.deepEqual(await response.json(),{success:false,error:'SERVER_ERROR'});
});
