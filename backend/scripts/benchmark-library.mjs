import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

// Run against an explicitly supplied test replica set, always in a new database.
const uri = process.env.TEST_MONGODB_URI;
assert(uri, 'Set TEST_MONGODB_URI to a disposable MongoDB replica set');
const dbName = 'demoroom_bench_' + randomUUID();
process.env.JWT_SECRET = randomUUID();
const { default: app } = await import('../dist/app.js');
const { AuthService } = await import('../dist/services/auth.js');
const { BandModel } = await import('../dist/models/bandModel.js');
const { DemoModel } = await import('../dist/models/demoModel.js');
const { DemoVersionModel } = await import('../dist/models/demoVersionModel.js');
const { Release } = await import('../dist/models/release.js');
const count = Number(process.argv[2] ?? 2000);
const depth = Number(process.argv[3] ?? 10);
const rounds = Number(process.argv[4] ?? 20);
assert([count,depth,rounds].every(Number.isSafeInteger) && count >= 100 && depth >= 2 && rounds >= 3);
const id = () => new mongoose.Types.ObjectId();
const userId = id(), bandId = id();
const email = 'bench@example.test';
const token = new AuthService().createToken({ sub: String(userId), email });
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
let server;
await mongoose.connect(uri, { dbName });
try {
  assert.equal(mongoose.connection.name, dbName);
  await Promise.all([BandModel.init(),DemoModel.init(),DemoVersionModel.createIndexes(),Release.init()]);
  await BandModel.create({_id:bandId,name:'Benchmark',ownerId:userId,memberIds:[userId]});
  const demos = [], tracks = [];
  let versions = [];
  for (let i=0; i<count; i++) {
    const demoId=id(), title='Generated demo '+i;
    let currentVersionId;
    for (let v=1; v<=depth; v++) {
      currentVersionId=id();
      versions.push({_id:currentVersionId,demoId,versionNumber:v,durationSeconds:120,
        changeNote:'Synthetic mix',audioPath:'recordings/unused.mp3'});
      if (v===1 && i<12) tracks.push({title,demoId:String(demoId),versionId:String(currentVersionId)});
    }
    demos.push({_id:demoId,title,description:'Generated metadata only. '.repeat(5),bandId,userId,
      currentVersionId,createdAt:new Date(),updatedAt:new Date()});
    if (versions.length>=1000 || i===count-1) {
      await DemoVersionModel.collection.insertMany(versions);
      versions=[];
    }
  }
  await DemoModel.collection.insertMany(demos);
  await Release.create({bandId,creatorId:userId,type:'Album',title:'Synthetic album',artist:'Test',tracks});
  server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const releases='bands/'+bandId+'/releases';
  const cases=[
    ['Full library','demos',v=>assert.equal(v.length,count)],
    ['First page','demos?pageSize=100&workspace='+bandId,v=>assert.equal(v.items.length,100)],
    ['Followed demos','demos/sync-status',v=>assert.equal(v.length,10),{ids:demos.slice(0,10).map(d=>d._id)}],
    ['Full catalogue',releases,v=>assert.equal(v.demos.reduce((n,d)=>n+d.versions.length,0),count*depth)],
    ['Selected mixes',releases+'?mixes=selected',v=>assert.equal(v.demos.reduce((n,d)=>n+d.versions.length,0),count+12)],
    ['One demo history','demos/'+demos[0]._id+'/versions',v=>assert.equal(v.length,depth)]
  ];
  const stats=cases.map(([name])=>({name,times:[],bytes:0}));
  for(let round=-1;round<rounds;round++) {
    for(let i=0;i<cases.length;i++) {
      const [name,path,check,body]=cases[i];
      const start=performance.now();
      const response=await fetch(base+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)});
      const bytes=await response.arrayBuffer();
      const elapsed=performance.now()-start;
      assert.equal(response.status,200,name);
      check(JSON.parse(Buffer.from(bytes).toString()));
      if(round>=0) stats[i].times.push(elapsed);
      stats[i].bytes=bytes.byteLength;
    }
  }
  console.log(JSON.stringify({count,depth,rounds,node:process.version,mongo:(await mongoose.connection.db.admin().serverInfo()).version,
    results:stats.map(({name,times,bytes})=>{
      times.sort((a,b)=>a-b);
      const percentile=p=>Number(times[Math.ceil(p*times.length)-1].toFixed(2));
      return {name,bytes,p50_ms:percentile(.5),p95_ms:percentile(.95)};
    })},null,2));
} finally {
  server?.close();
  try {
    if (mongoose.connection.name===dbName) await mongoose.connection.dropDatabase();
  } finally { await mongoose.disconnect(); }
}
