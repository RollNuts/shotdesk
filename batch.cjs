#!/usr/bin/env node
'use strict';
// Node 22. Only local files inside the user's specified project are read.
const fs=require('node:fs'), path=require('node:path');
const K=require('./shotdesk.js');
function readFile(file,limit) {
  const info=fs.lstatSync(file);
  K.check(info.isFile()&&!info.isSymbolicLink()&&info.size<=limit,'ファイルの種類か容量を確認してください。');
  return fs.readFileSync(file);
}
function fromJson(file) {
  return JSON.parse(readFile(file,8*1024*1024).toString('utf8').replace(/^\uFEFF/,''));
}
const serialize = x => JSON.stringify(x,null,2)+'\n';
function subfile(home,dir,file) {
  const folder=path.join(home,dir);
  const info=fs.lstatSync(folder);
  K.check(info.isDirectory()&&!info.isSymbolicLink(),'画像フォルダを確認してください。');
  return path.join(folder,K.filename(file));
}
function html(project=null,pictures=[]) {
  const asset=p=>fs.readFileSync(path.join(__dirname,p),'utf8').trimEnd();
  const sources = [asset('shotdesk.js'),asset('editor.js')];
  K.check(sources.every(v=>!/<\/script/i.test(v)),'スクリプトの終端を確認してください。');
  const shell=asset('page.html')
    .replace('/*STYLE*/',()=>asset('style.css'))
    .replace('/*CORE*/',()=>sources[0])
    .replace('/*EDITOR*/',()=>sources[1]);
  return K.portable(shell,project,pictures);
}
async function main(argv) {
  if (argv[0]==='--help'||!argv.length) {
    console.log('node batch.cjs check <project.json> [--since index.json]\n'+
      'node batch.cjs build <project.json> <new-folder> [--since index.json]\n'+
      'node batch.cjs bundle <project.json> <new.html>\n'+
      'node batch.cjs add <project.json> <cuts.tsv> <new.json>\nnode batch.cjs blank <new.html>');
    return;
  }
  const record={}, args=argv.slice(), mode=args.shift(), input=args.shift();
  K.check(input&&['check','build','blank','bundle','add'].includes(mode),'--help でコマンドを確認してください。');
  const write=(file,data)=>fs.writeFileSync(file,data,{flag:'wx',mode:0o600});
  if(mode==='blank'){
    K.check(!args.length&&/\.html$/i.test(input),'新しいHTMLファイルを指定してください。');
    write(input,html());
    console.log('汎用HTMLを保存しました。元絵は含みません。');
    return;
  }
  if(mode==='add') {
    K.check(args.length===2&&/\.json$/i.test(args[1]),'追加用のTSVと新しいJSONの名前を指定してください。');
    const p=K.project(fromJson(input));
    const updated=K.appendTSV(p,readFile(args[0],8*1024*1024).toString('utf8'));
    write(args[1],serialize(updated));
    console.log(JSON.stringify({added:updated.cuts.length-p.cuts.length,generated:0,requests:0}));
    return;
  }
  const dest=mode==='check'?null:args.shift();
  K.check(mode==='check'||(dest&&!fs.existsSync(dest)),'保存先は新しい名前を指定してください。');
  let previous;
  if(args.length) {
    K.check(mode!=='bundle'&&args.length===2&&args[0]==='--since','--since index.json を指定してください。');
    previous=fromJson(args[1]);
    K.delta([],previous);
  }
  const p=K.project(fromJson(input)), home=path.dirname(path.resolve(input)), refs=[],images=[];
  for(const expected of p.refs){
    const bytes=readFile(subfile(home,'refs',expected.file),K.maxBytes);
    const actual=await K.image(expected.file,bytes);
    K.check(K.match(expected,actual),'原画が指定版と一致しません。自動で差し替えません。');
    refs.push(actual);
    if(mode==='bundle')images.push(bytes.toString('base64'));
  }
  if (mode==='bundle'){
    K.check(/\.html$/i.test(dest),'保存先に .html を付けてください。');
    write(dest,html(p,images));
    console.log('本人用HTMLを保存しました。原画2枚を含みます。開始画は開くたびに再照合してください。');
    return;
  }
  const states=[],ready=[],verified=new Map();
  for(const c of p.cuts){
    let frame=null;
    if(c.approval){
      try {
        const fn=c.approval.file.file;
        if(!verified.has(fn)) verified.set(fn,await K.image(fn,readFile(subfile(home,'first',fn),K.maxBytes)));
        frame=verified.get(fn);
      } catch (err) {
        if(err.code!=='ENOENT') throw err;
      }
    }
    const s=await K.evaluate(p,c,refs,frame);
    if(s.video) ready.push(c.id);
    states.push(s);
  }
  const {changed,removed,snapshot,counts}=K.delta(states,previous);
  Object.assign(record,{cuts:p.cuts.length,changed:changed.length,removed:removed.length,
    videoTexts:ready.length,counts,generated:0,requests:0});
  if(mode==='build'){
    // Complete all input checks before creating output. Never update an existing directory.
    const root=path.resolve(dest),parent=path.dirname(root),tmp=fs.mkdtempSync(path.join(parent,'.shotdesk-'));
    const wanted=new Set(changed);
    try {
      for(let i=0;i<p.cuts.length;i++){
        const c=p.cuts[i];
        if(wanted.has(c.id)) write(path.join(tmp,c.id+'.md'),K.report(p,c,states[i]));
      }
      write(path.join(tmp,'index.json'),serialize(snapshot));
      write(path.join(tmp,'changes.json'),serialize({...record,changedIDs:changed,removedIDs:removed}));
      K.check(!fs.existsSync(root),'保存先がすでに存在します。');
      fs.renameSync(tmp,root);
    } catch(err) {
      fs.rmSync(tmp,{recursive:true,force:true});
      throw err;
    }
  }
  console.log(JSON.stringify(record));
}
if(require.main===module) main(process.argv.slice(2)).catch(err=>{
  console.error('Shotdesk　'+(err.code?'入出力を確認してください（'+err.code+'）':err instanceof SyntaxError?'JSONを確認してください。':err.message));
  process.exitCode=1;
});
module.exports={main,html};
