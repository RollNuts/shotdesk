#!/usr/bin/env node
'use strict';
// Use the first cut and two actual references from a local project. No real approvals are reused.
// Measure only the command in a child process. Write benchmark data to a fresh temporary directory.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process'),assert=require('node:assert/strict');
const K=require('./shotdesk.js');
if(require.main!==module) {
  process.once('exit',()=>console.error('MAX_RSS_KIB '+process.resourceUsage().maxRSS));
} else {
  try{benchmark();}catch(e){
    console.error('計測を中止しました。'+(e.code||'入力を確認してください。'));
    process.exitCode=1;
  }
}
function benchmark() {
  const input=process.argv[2],count=Number(process.argv[3]||1000);
  if(!input||input==='--help'||!Number.isInteger(count)||count<2||count>2500) {
    console.log('node bench.cjs <project.json> [2-2500]');
    if(input!=='--help')process.exitCode=1;
    return;
  }
  const home=path.dirname(path.resolve(input));
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'shotdesk-bench-'));
  try{
    function file(f,limit) {
      const info=fs.lstatSync(f);assert.ok(info.isFile()&&info.size<=limit);
      return fs.readFileSync(f);
    }
    const p=K.project(JSON.parse(file(input,8*1024*1024).toString('utf8').replace(/^\uFEFF/,'')));
    const sample=K.cut(p.cuts[0]);
    fs.mkdirSync(path.join(root,'refs'));
    assert.ok(fs.lstatSync(path.join(home,'refs')).isDirectory());
    for(const r of p.refs)fs.writeFileSync(path.join(root,'refs',r.file),
      file(path.join(home,'refs',r.file),K.maxBytes),{flag:'wx',mode:0o600});
    p.cuts=Array.from({length:count},(_,i)=>({...sample,archived:false,id:'L'+String(i+1).padStart(4,'0')}));
    const project=path.join(root,'project.json');
    function save() {
      const body=JSON.stringify(p,null,2);
      assert.ok(Buffer.byteLength(body)<=8*1024*1024);
      fs.writeFileSync(project,body,{mode:0o600});
    }
    function run(name,expected,since) {
      const dest=path.join(root,name);
      const args=['--require',__filename,path.join(__dirname,'batch.cjs'),'build',project,dest];
      if(since)args.push('--since',path.join(root,since,'index.json'));
      const start=performance.now(),r=spawnSync(process.execPath,args,{encoding:'utf8'});
      const elapsedMs=Math.round(performance.now()-start);
      assert.equal(r.status,0);
      const peakKiB=Number(r.stderr.match(/MAX_RSS_KIB (\d+)/)[1]),stats=JSON.parse(r.stdout);
      assert.deepEqual([stats.generated,stats.requests,stats.videoTexts],[0,0,0]);
      const files=fs.readdirSync(dest).filter(f=>f.endsWith('.md'));
      assert.equal(stats.changed,expected);assert.equal(files.length,expected);
      let markdownBytes=0;
      for(const f of files)markdownBytes+=fs.statSync(path.join(dest,f)).size;
      console.log(JSON.stringify({name,count,files:files.length,markdownBytes,elapsedMs,peakKiB,summaryBytes:Buffer.byteLength(r.stdout)}));
      return files;
    }
    save();run('baseline',count);run('same',0,'baseline');
    const i=Math.floor(count/2);
    p.cuts[i].look=(p.cuts[i].look==='変更'?'再照合':'変更');
    save();assert.deepEqual(run('one',1,'baseline'),[p.cuts[i].id+'.md']);
    p.rules=p.rules==='確認'?'確認2':'確認';save();run('common',count,'one');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
}
