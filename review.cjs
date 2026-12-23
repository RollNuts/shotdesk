#!/usr/bin/env node
'use strict';
// A constant-frame-rate image sequence is enough. No renderer, video codec, AI service or external package.
const fs=require('node:fs'),path=require('node:path');
const K=require('./shotdesk.js');
const {check}=K;
function read(file,limit) {
  const s=fs.lstatSync(file);
  check(s.isFile()&&s.size<=limit,'入力ファイルの種類・容量を確認してください。');
  return fs.readFileSync(file);
}
function dir(d){check(fs.lstatSync(d).isDirectory(),'実在するフォルダを指定してください。');}
function frames(names,count) {
  const files=names.filter(s=>/^\d{1,10}\.(png|jpe?g)$/i.test(s));
  check(files.length===count,'連番の画像数が秒数とfpsに合いません。');
  const rows=new Map();
  for(const name of files){
    const i=Number(name.split('.')[0]);
    check(i<count&&!rows.has(i),'0から始まる連番の重複・欠番を確認してください。');
    rows.set(i,name);
  }
  return rows;
}
function plan(c,fps,before) {
  check(Number.isInteger(fps)&&fps>=1&&fps<=240,'固定fpsを1〜240の整数で指定してください。');
  const count=Math.ceil(c.seconds*fps-1e-9);
  const rows=new Map();
  function add(index,kind,time,description){
    const n=Math.min(index,count-1);
    check(n>=0,'先頭コマより前は指定できません。');
    if(!rows.has(n))rows.set(n,{index:n,seconds:Number((n/fps).toFixed(6)),events:[]});
    rows.get(n).events.push({kind,time,description});
  }
  add(0,'first',0,c.first);
  const stamps=new Set();
  for(const line of c.beats.split('\n')){
    const sep=line.indexOf(' '),s=Number(line.slice(0,sep));
    stamps.add(s);add(Math.round(s*fps),'beat',s,line.slice(sep+1));
  }
  if(before!==undefined){
    check(stamps.has(before)&&before<c.seconds,'直前も見る時刻は尺の末尾を除く秒表から指定してください。');
    add(Math.ceil(before*fps-1e-9)-1,'before',before,'直前の状態を比較');
  }
  if(!stamps.has(c.seconds))add(count-1,'last',c.seconds,'末尾の姿と画面の状態を確認');
  return {count,items:Array.from(rows.values()).sort((a,b)=>a.index-b.index)};
}
const esc=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
const picture=(meta,bytes,alt)=>'<img alt="'+esc(alt)+'" width="'+meta.w+'" height="'+meta.h+
  '" loading="lazy" src="data:image/'+(/\.png$/i.test(meta.file)?'png':'jpeg')+';base64,'+bytes.toString('base64')+'">';
function start(p,c,fps,info) {
  return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>'+esc(c.name)+'　検品票</title><style>'+
    '*{box-sizing:border-box}body{background:#0d1928;color:#f2f8fe;margin:auto;padding:24px clamp(14px,4vw,48px);max-width:1380px;font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}'+
    'h1{font-size:clamp(27px,4vw,42px);margin:5px 0 10px;letter-spacing:.025em}p{margin:.4em 0}small,summary{color:#a0e4de;font-weight:600}summary{cursor:pointer}'+
    '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:20px}article,details{background:#142639;border:1px solid #2b4561;border-radius:9px;overflow:hidden}'+
    'article{break-inside:avoid}header,footer,details{margin:0 0 22px}details,.cap{padding:12px 16px}footer{color:#b8cddd;padding-top:16px;font-size:13px}'+
    'img{width:100%;height:auto;display:block}.refs{display:grid;grid-template-columns:1fr 3fr;gap:8px;margin:12px 0}b{color:#fff}em{font-style:normal;color:#eac18a}'+
    '@media print{body{background:white;color:black;padding:0}header{margin-bottom:10px}.grid{display:block}article{margin-bottom:5mm}article,details{background:white}small,b,em,summary,footer{color:#123}}'+
    '</style></head><body><header><small>'+esc(p.title)+'　/　'+esc(c.id)+'　/　目視検品</small><h1>'+esc(c.name)+'</h1>'+
    '<p>'+c.seconds+' 秒　・　'+fps+' fps　・　'+info.count+' コマ中 '+info.items.length+' コマ</p>'+
    '<p>'+esc(c.look)+'</p><p>'+esc(c.shotCamera||p.camera)+'</p>'+
    (c.target?'<p><em>比較専用　'+esc(c.target)+'</em></p>':'')+
    '</header><details><summary>本人用の元絵と照合箇所</summary><p>'+esc(p.identity)+'</p><div class="refs">';
}
function caption(it) {
  return '<div class="cap"><small>実時刻　'+it.seconds.toFixed(4)+' s　／　#'+String(it.index).padStart(4,'0')+'</small>'+
    it.events.map(e=>'<p><b>'+(e.kind==='before'?e.time+'秒の直前':e.kind==='last'?'末尾':e.time+'秒')+'　</b>'+esc(e.description)+'</p>').join('')+'</div>';
}
async function review(project,id,input,fps,output,before) {
  const p=K.project(JSON.parse(read(project,8*1024*1024).toString('utf8').replace(/^\uFEFF/,'')));
  const c=p.cuts.find(item=>item.id===K.id(id));
  check(c,'指定したカットがありません。');
  const info=plan(c,fps,before),src=path.join(path.dirname(path.resolve(project)),'refs');
  const dest=path.resolve(output);
  dir(input);dir(src);
  const seq=frames(fs.readdirSync(input),info.count);
  check(!fs.existsSync(dest),'新しい出力先を指定してください。');
  const tmp=fs.mkdtempSync(path.join(path.dirname(dest),'.review-'));
  let selectedBytes=0;
  try{
    const target=path.join(tmp,'review.html');
    const write=s=>fs.appendFileSync(target,s,{mode:0o600});
    write(start(p,c,fps,info));
    for(const r of p.refs) {
      const data=read(path.join(src,r.file),K.maxBytes),actual=await K.image(r.file,data);
      check(K.match(r,actual),'元絵の版が違います。');
      write(picture(r,data,K.tag(r)));
    }
    write('</div><p>'+esc(p.refs.map(K.tag).join(' ／ '))+'</p></details><main class="grid">');
    let width,height;
    for(const row of info.items) {
      const f=seq.get(row.index),bytes=read(path.join(input,f),K.maxBytes);
      const meta=await K.image(f,bytes);
      if(!width){width=meta.w;height=meta.h;}
      check(meta.w===width&&meta.h===height,'抽出したコマの寸法が異なります。');
      selectedBytes+=bytes.length;
      row.image=meta;
      write('<article>'+picture(meta,bytes,f)+caption(row)+'</article>');
    }
    write('</main><footer>本人用　・　説明は秒表の指定です。自動合否判定は行いません。'+
      '時刻の近いコマを選び、終端は最後のコマを表示します。抜粋外の動作と音は元の映像で確認してください。</footer></body></html>\n');
    const summary={id:c.id,fps,frames:info.count,selected:info.items.length,selectedBytes,requests:0};
    fs.writeFileSync(path.join(tmp,'review.json'),JSON.stringify({...summary,refs:p.refs,items:info.items},null,2)+'\n',{flag:'wx',mode:0o600});
    check(!fs.existsSync(dest),'保存先がすでに存在します。');fs.renameSync(tmp,dest);
    return summary;
  }catch(e){fs.rmSync(tmp,{recursive:true,force:true});throw e;}
}
async function main(args){
  if(args.length===0||args[0]==='--help'){
    console.log('node review.cjs <project.json> <ID> <frames-folder> <fps> <new-folder> [--before 0.40]');return;
  }
  check(args.length===5||(args.length===7&&args[5]==='--before'&&/^\d{1,2}(?:\.\d{1,3})?$/.test(args[6])),
    '--help で指定を確認してください。');
  console.log(JSON.stringify(await review(args[0],args[1],args[2],Number(args[3]),args[4],args.length>5?Number(args[6]):undefined)));
}
if(require.main===module) main(process.argv.slice(2)).catch(e=>{
  console.error('Shotdesk　'+(e.code?'ファイルを確認してください（'+e.code+'）':e instanceof SyntaxError?'JSONを確認してください。':e.message));
  process.exitCode=1;
});
module.exports={plan,frames,review};
