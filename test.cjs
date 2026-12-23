'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {spawnSync}=require('node:child_process'), {crc32,deflateSync}=require('node:zlib');
const K=require('./shotdesk.js'), {html}=require('./batch.cjs');
function png(n) {
  const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
  const chunk=(name,data)=>{
    const body=Buffer.concat([Buffer.from(name),data]);
    return Buffer.concat([word(data.length),body,word(crc32(body))]);
  };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([word(1),word(1),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(Buffer.from([0,n,60,80]))),chunk('IEND',Buffer.alloc(0))]);
}
async function fixture() {
  const p={format:K.format,title:'One step',identity:'短い髪、青いコート',camera:'16対9、固定',rules:'一人の全身',refs:[],cuts:[]};
  for(let i=0;i<2;i++)p.refs.push(await K.image(['正面.png','向き.png'][i],png(i)));
  const frame=await K.image('start.png',png(2));
  return {p:K.appendTSV(p,K.sample),frame};
}
function workspace(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'shotdesk-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
function cli(cwd,...args) {
  return spawnSync(process.execPath,[path.join(__dirname,'batch.cjs'),...args],{cwd,encoding:'utf8'});
}
test('原画を毎回指定し、途中の見せ場と開始画を分ける',async()=>{
  const {p,frame}=await fixture(), c=p.cuts[0];
  const first=await K.evaluate(p,c,p.refs);
  assert.equal(first.status,'draft');assert.equal(first.video,'');
  for (const r of p.refs)assert.ok(first.still.includes(K.tag(r)));
  assert.ok(!first.still.includes(c.target));
  assert.equal((await K.evaluate(p,c,p.refs,frame)).status,'review');
  c.approval=await K.approve(p,c,frame);
  const ready=await K.evaluate(p,c,p.refs,frame);
  assert.equal(ready.status,'ready');assert.ok(ready.video.includes(K.tag(frame)));
  assert.ok(ready.video.includes('0.00秒')&&!ready.video.includes(c.target));
  for(const r of p.refs)assert.ok(ready.video.includes(K.tag(r)));
  assert.ok(K.report(p,c,ready).includes(c.target));
});
test('未照合・原画の逆順・開始画の再利用では依頼文を止める',async()=>{
  const {p,frame}=await fixture(),c=p.cuts[0];
  await assert.rejects(K.approve(p,c,p.refs[0]));
  c.approval=await K.approve(p,c,frame);
  for (const refs of [[],[p.refs[1],p.refs[0]],[p.refs[0]]]) {
    const s=await K.evaluate(p,c,refs,frame);assert.equal(s.status,'missing');
    assert.equal(s.video+s.still,'');
  }
  for(const image of [null,await K.image(frame.file,png(3)),{...frame,file:'other.png'}]){
    assert.equal((await K.evaluate(p,c,p.refs,image)).status,'stale');
  }
});
test('内容、カメラ、原画、秒表の変更で以前の承認は無効',async()=>{
  const {p,frame}=await fixture(),c=p.cuts[0];c.approval=await K.approve(p,c,frame);
  for(const [field,value] of [['id','C11'],['first','変更'],['look','別の向き'],['seconds',4],['beats','0.5 変更'],['target','変更']]){
    assert.equal((await K.evaluate(p,{...c,[field]:value},p.refs,frame)).video,'');
  }
  for(const field of ['identity','camera','rules','title']){
    assert.equal((await K.evaluate({...p,[field]:'変更'},c,p.refs,frame)).status,'stale');
  }
  const refs=[await K.image(p.refs[0].file,png(8)),p.refs[1]];
  assert.equal((await K.evaluate({...p,refs},c,refs,frame)).status,'stale');
});
test('保管カットは記録のみ、複製に承認を持ち越さない',async()=>{
  const {p,frame}=await fixture(),c=p.cuts[0];
  const archive={...c,archived:true};
  const s=await K.evaluate(p,archive,p.refs,frame);
  assert.equal(s.status,'archive');assert.equal(s.still+s.video,'');
  await assert.rejects(K.approve(p,archive,frame));
  c.approval=await K.approve(p,c,frame);
  assert.equal(K.cut(c).approval,undefined);
  assert.throws(()=>K.project({...p,cuts:[{...c,archived:true}]}));
});
test('秒表の重複・逆行・尺超過と ID の衝突を拒否する',async()=>{
  const {p}=await fixture(),c=p.cuts[0];
  for(const seconds of [0,-1,31,NaN,Infinity,'3'])assert.throws(()=>K.cut({...c,seconds}));
  for(const beats of ['','0 主役','3.5 x','0.2 x\n0.2 y','2 x\n1 y','2e0 x','1.2'])assert.throws(()=>K.cut({...c,beats}));
  assert.throws(()=>K.project({...p,cuts:[c,{...c,id:c.id.toLowerCase()}]}));
  assert.throws(()=>K.project({...p,refs:[p.refs[0],p.refs[0]]}));
  assert.throws(()=>K.project({...p,format:'unknown'}));
});
test('パスの混入、予約名、画像の拡張子と寸法の不一致を拒否',async()=>{
  for(const x of ['../file','A/b','a\\b','__proto__','CON','COM1','Nul','Q:0','J 1'])assert.throws(()=>K.id(x));
  for(const f of ['../x.jpg','C:\\x.png','NUL.png','x.jpg.html',' .jpeg','foo\n.jpg','aux.any.png'])assert.throws(()=>K.filename(f));
  await assert.rejects(K.image('wrong.jpg',png(4)));
  await assert.rejects(K.image('x.png',Buffer.alloc(12)));
  const big=png(4);big.writeUInt32BE(65536,16);
  await assert.rejects(K.image('x.png',big));
  assert.equal(K.filename('資料 01.jpg'),'資料 01.jpg');
});
test('一括表への追記は全行検査し、元の配列を保持する',async()=>{
  const {p}=await fixture();
  assert.throws(()=>K.appendTSV(p,K.sample));
  assert.throws(()=>K.appendTSV(p,'id\tname\nX\ty'));
  const lines=K.sample.replace('C010','C020');
  const merged=K.appendTSV(p,lines);
  assert.equal(merged.cuts.length,2);assert.equal(merged.cuts[1].beats.split('\n').length,3);
  assert.equal(merged.cuts[1].archived,false);
  assert.throws(()=>K.appendTSV(p,lines+'broken\n'));assert.equal(p.cuts.length,1);
});
test('同じ内容の再実行、追加、削除を区別する',async()=>{
  const {p}=await fixture(),a=await K.evaluate(p,p.cuts[0],p.refs);
  const b=await K.evaluate(p,{...p.cuts[0],id:'C020'},p.refs);
  const {snapshot}=K.delta([a,b]);
  assert.deepEqual(K.delta([b,a],snapshot).changed,[]);
  assert.deepEqual(K.delta([b],snapshot).removed,[a.id]);
  assert.deepEqual(K.delta([b],K.delta([a]).snapshot).changed,[b.id]);
  assert.throws(()=>K.delta([],{format:K.format,rows:[a,a]}));
});
test('本人用HTMLのデータは実行されず、空のHTMLと分離',async()=>{
  const {p}=await fixture();p.title='</script><img src=x onerror="alert(1)">';
  const user=html(p,['A','B']), clean=html();
  assert.ok(!user.includes(p.title));
  assert.ok(!clean.includes(p.refs[0].sha));
  assert.equal(JSON.parse(user.match(/id="seed"[^>]*>(.*?)<\/script>/s)[1]).project.title,p.title);
  for(const view of [user,clean]){
    assert.ok(view.includes("connect-src 'none'"));
    assert.doesNotMatch(view,/\b(?:src|href)=["']https?:|\bfetch\s*\(|\beval\s*\(|\.innerHTML\b/);
    assert.equal((view.match(/<script(?:\s|>)/g)||[]).length,3);
  }
});
test('別フォルダへ移動しても処理でき、既存ファイルは上書きしない',async t=>{
  const base=workspace(t),original=path.join(base,'original'),moved=path.join(base,'別の PC');
  fs.mkdirSync(original);for (const d of ['refs','first'])fs.mkdirSync(path.join(original,d));
  const {p,frame}=await fixture();p.cuts[0].approval=await K.approve(p,p.cuts[0],frame);
  for(const [i,r] of p.refs.entries())fs.writeFileSync(path.join(original,'refs',r.file),png(i));
  fs.writeFileSync(path.join(original,'first',frame.file),png(2));
  fs.writeFileSync(path.join(original,'project.json'),JSON.stringify(p));
  fs.renameSync(original,moved);
  const build=(dest,...rest)=>cli(moved,'build','project.json',dest,...rest);
  const first=build('one');
  assert.equal(first.status,0,first.stderr);assert.equal(JSON.parse(first.stdout).videoTexts,1);
  const body=fs.readFileSync(path.join(moved,'one','C010.md'),'utf8');
  assert.ok(!body.includes(base)&&body.includes('## 動画用'));
  assert.notEqual(build('one').status,0);
  const two=build('two','--since','one/index.json');
  assert.equal(JSON.parse(two.stdout).changed,0);
  assert.ok(!fs.existsSync(path.join(moved,'two','C010.md')));
  fs.writeFileSync(path.join(moved,'first',frame.file),png(4));
  assert.equal(JSON.parse(build('three').stdout).counts.stale,1);
  fs.unlinkSync(path.join(moved,'first',frame.file));
  assert.equal(JSON.parse(build('four').stdout).videoTexts,0);
  fs.writeFileSync(path.join(moved,'refs',p.refs[0].file),png(5));
  assert.notEqual(build('five').status,0);assert.ok(!fs.existsSync(path.join(moved,'five')));
});

// Exercise the handlers in the packaged file with no browser, network or external dependency.
// The fake elements below capture text and downloads. They do not render or decode images.
async function editor(view) {
  const downloads=[],objects=new Map(),forms=new Map();let seq=0;
  function element(){
    return {value:'',checked:false,disabled:false,hidden:false,dataset:{},children:[],classList:{toggle(){}},
      setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},remove(){},select(){},focus(){},
      replaceChildren(){this.children=[];},append(...nodes){this.children.push(...nodes);},
      click(){if(this.download)downloads.push({name:this.download,blob:objects.get(this.href)});}
    };
  }
  for(const [,id] of view.matchAll(/\bid="([^"]+)"/g)) {
    assert.ok(!forms.has(id),'重複ID '+id);forms.set(id,element());
  }
  const $=id=>{assert.ok(forms.has(id),id);return forms.get(id);};
  $('seed').textContent=view.match(/id="seed"[^>]*>(.*?)<\/script>/s)[1];
  const ctx={document:{getElementById:$,createElement:element,createDocumentFragment:element,body:element()},
    window:{addEventListener(){}},atob,Uint8Array,DataView,TextEncoder,crypto:require('node:crypto').webcrypto,Blob,File,
    Image:class {naturalWidth=1;naturalHeight=1;async decode(){}},
    FileReader:class {async readAsDataURL(file){
      this.result='data:'+file.type+';base64,'+Buffer.from(await file.arrayBuffer()).toString('base64');this.onload();
    }},
    URL:{createObjectURL(v){const id='blob:'+(++seq);objects.set(id,v);return id;},revokeObjectURL(id){objects.delete(id);}},
    setTimeout(){},confirm:()=>true,navigator:{clipboard:{async writeText(){}}}};
  const scripts=Array.from(view.matchAll(/<script>(.*?)<\/script>/gs),m=>m[1]);
  assert.equal(scripts.length,2);
  await require('node:vm').runInNewContext(scripts.join('\n'),ctx,{timeout:1000});
  const select=async(id,file)=>$(id).onchange({target:{files:[file],value:'local'}});
  const fill=(id,value)=>{$(id).value=value;$(id).oninput();};
  const mark=()=>{for(const id of ['looksOk','startOk','roleOk']){$(id).checked=true;$(id).onchange();}};
  const status=async expected=>{
    for(let i=0;i<300&&$('badge').dataset.state!==expected;i++)await new Promise(r=>setImmediate(r));
    assert.equal($('badge').dataset.state,expected,$('help').textContent);
  };
  return {$,downloads,select,fill,mark,status};
}
const picture=(i,name)=>new File([png(i)],name,{type:'image/png'});
const embedded=()=>[png(0).toString('base64'),png(1).toString('base64')];
test('本人版と受取側の元絵を区別し、受取側の指定変更も再確認する',async()=>{
  const {p,frame}=await fixture();
  p.handoff={keeper:'担当者',tags:['1234567889ab','ba9876554321']};
  const c=p.cuts[0];c.approval=await K.approve(p,c,frame);
  const s=await K.evaluate(p,c,p.refs,frame);
  assert.equal(s.status,'ready');
  for(let i=0;i<2;i++){
    assert.ok(s.still.includes(p.handoff.tags[i])&&s.video.includes(p.handoff.tags[i]));
    assert.ok(!s.video.includes(K.tag(p.refs[i]))&&K.report(p,c,s).includes(K.tag(p.refs[i])));
  }
  p.handoff.tags[0]='aabbccddff99';
  assert.equal((await K.evaluate(p,c,p.refs,frame)).status,'stale');
  p.handoff.tags.reverse();
  assert.equal((await K.evaluate(p,c,p.refs,frame)).video,'');
  p.handoff.tags=['short','bad'];assert.throws(()=>K.project(p));
});
test('画面の操作　原画を復帰して複製、3点を検品、編集で失効、記録は保持',async()=>{
  const {p}=await fixture();p.cuts[0].archived=true;
  const {$,select,mark,status,fill}=await editor(html(p,embedded()));
  await status('archive');
  assert.ok($('video').disabled&&$('still').disabled&&$('removeCut').disabled&&$('identity').readOnly);
  await select('frontFile',picture(6,p.refs[0].file));
  assert.ok($('transfer').disabled&&!$('restore').hidden);
  await $('restore').onclick();
  assert.ok(!$('transfer').disabled&&$('restore').hidden);
  await $('copyCut').onclick();await status('draft');
  assert.ok(!$('still').disabled&&$('video').disabled&&!$('removeCut').disabled);
  assert.notEqual($('id').value,p.cuts[0].id);
  await select('frameFile',picture(2,'start.png'));await status('review');
  assert.ok($('approve').disabled&&$('video').disabled);
  mark();assert.ok(!$('approve').disabled);
  await $('approve').onclick();await status('ready');
  assert.ok(!$('video').disabled&&$('result').value.includes('start.png'));
  fill('first','新しい構図');assert.ok($('video').disabled);await status('stale');
  assert.ok(!$('looksOk').checked);
  $('removeCut').onclick();await status('archive');assert.equal($('count').textContent,'1 件');
});
test('画面の操作　別PC向けHTMLは保存を重ねても肥大化せず、開始画だけを再確認',async()=>{
  const {p,frame}=await fixture(),c=p.cuts[0];c.approval=await K.approve(p,c,frame);
  p.rules='</script><script>bad()</script> $& $1';
  // Approval was granted with different settings. Re-approve this fixture with the new ones.
  c.approval=await K.approve(p,c,frame);
  const original=html(p,embedded());
  const first=await editor(original);await first.status('stale');
  await first.select('frameFile',picture(2,'start.png'));await first.status('ready');
  await first.$('transfer').onclick();
  const saved=await first.downloads.at(-1).blob.text();
  assert.ok(!saved.includes(p.rules));assert.equal(saved,original);
  const next=await editor(saved);await next.status('stale');
  assert.ok(next.$('video').disabled&&!next.$('transfer').disabled);
  await next.select('frameFile',picture(2,'start.png'));await next.status('ready');
  assert.ok(!next.$('video').disabled);
  await next.$('transfer').onclick();
  assert.equal(await next.downloads.at(-1).blob.text(),saved);
});
test('画面の操作　空の状態から表を入力、重複を拒否、差分だけを書き出す',async()=>{
  const {$,select,fill,downloads,status}=await editor(html());
  const {p}=await fixture();
  for(const k of ['title','identity','camera','rules'])fill(k,p[k]);
  await select('frontFile',picture(0,p.refs[0].file));
  await select('sheetFile',picture(1,p.refs[1].file));await $('pin').onclick();
  const table=new File([K.sample],'cuts.tsv');
  await select('tableFile',table);await status('draft');
  await select('tableFile',table);assert.ok($('notice').textContent.includes('重複'));
  assert.equal($('count').textContent,'1 件');
  await $('snapshot').onclick();
  const prev=new File([downloads.at(-1).blob],'index.json');
  await select('compare',prev);assert.equal(downloads.length,1);
  await select('tableFile',new File([K.sample.replace('C010','C011')],'new.tsv'));
  await select('compare',prev);
  const diff=await downloads.at(-1).blob.text();
  assert.ok(diff.includes('C011')&&!diff.includes('C010')&&!diff.includes('## 動画用'));
  await $('saveProject').onclick();
  const project=JSON.parse(await downloads.at(-1).blob.text());
  assert.equal(K.project(project).cuts.length,2);
  assert.ok(!JSON.stringify(project).includes(embedded()[0]));
});

test('一度に画面に並べる件数を50件に制限し、別のページも検索できる',async()=>{
  const {p}=await fixture(),c=p.cuts[0];
  p.cuts=Array.from({length:1000},(_,i)=>({...c,id:'S'+String(i+1).padStart(4,'0')}));
  const {$,fill,status}=await editor(html(p,embedded()));
  await status('draft');
  const buttons=()=>$('list').children[0].children;
  assert.equal(buttons().length,50);assert.equal($('pageNum').textContent,'1 / 20');
  $('nextPage').onclick();assert.equal(buttons()[0].children[0].textContent,'S0051');
  $('prevPage').onclick();assert.equal(buttons()[0].children[0].textContent,'S0001');
  fill('search','s0999');assert.equal(buttons().length,1);buttons()[0].onclick();
  await status('draft');assert.equal($('id').value,'S0999');
  fill('id','s0001');assert.ok($('video').disabled&&$('still').disabled);
  assert.match($('help').textContent,/重複/);
});
test('個別の画角と共通の画角を区別し、元絵の日本語ファイル名を統一',async()=>{
  const {p,frame}=await fixture();const c=p.cuts[0];
  const first=await K.evaluate(p,c,p.refs);
  assert.ok(first.still.includes(c.shotCamera)&&!first.still.includes(p.camera));
  c.approval=await K.approve(p,c,frame);
  const common=await K.evaluate(p,{...c,shotCamera:''},p.refs,frame);
  assert.equal(common.status,'stale');assert.ok(common.still.includes(p.camera));
  assert.equal((await K.image('がぞう.png'.normalize('NFD'),png(0))).file,'がぞう.png');
  const legacy=K.sample.replace('\t個別画角','').replace('\t全身が入る斜め前、固定','').replace('C010','C012');
  assert.equal(K.appendTSV(p,legacy).cuts[1].shotCamera,undefined);
});
test('コマンドの追加と梱包。空の版、本人版、比較一覧を混ぜない',async t=>{
  const {p}=await fixture(),base=workspace(t),put=(f,data)=>fs.writeFileSync(path.join(base,f),data);
  fs.mkdirSync(path.join(base,'refs'));p.refs.forEach((r,i)=>put('refs/'+r.file,png(i)));
  put('p.json',JSON.stringify(p));put('c.tsv',K.sample.replace('C010','C020'));
  const run=(...args)=>{const r=cli(base,...args);assert.equal(r.status,0,r.stderr);return r.stdout;};
  run('blank','empty.html');
  assert.equal(fs.readFileSync(path.join(base,'empty.html'),'utf8'),html());
  assert.equal(JSON.parse(run('add','p.json','c.tsv','new.json')).added,1);
  assert.equal(JSON.parse(run('check','new.json')).cuts,2);
  run('build','p.json','a');
  const d=JSON.parse(run('build','new.json','b','--since','a/index.json'));
  assert.equal(d.changed,1);assert.equal(d.videoTexts,0);assert.equal(d.generated+d.requests,0);
  assert.deepEqual(fs.readdirSync(path.join(base,'b')).sort(),['C020.md','changes.json','index.json']);
  run('bundle','new.json','owner.html');
  const owner=fs.readFileSync(path.join(base,'owner.html'),'utf8');
  const desk=await editor(owner);await desk.status('draft');
  assert.equal(desk.$('count').textContent,'2 件');
  for(const args of [['blank','empty.html'],['bundle','p.json','owner.html'],['add','p.json','c.tsv','new.json']])
    assert.notEqual(cli(base,...args).status,0);
});

const {plan,frames,review}=require('./review.cjs');
test('秒表と実コマの対応　直前、端数、終端、重なった指定を扱う',async()=>{
  const {p}=await fixture(),c={...p.cuts[0],seconds:5,beats:'0.40 動き出す\n1.12 止まる\n5.00 終了'};
  const info=plan(c,60,0.40);
  assert.equal(info.count,300);
  assert.deepEqual(info.items.map(f=>f.index),[0,23,24,67,299]);
  assert.equal(info.items[3].seconds,1.116667);
  assert.deepEqual(plan({...c,beats:'0.1 A\n0.102 B'},10).items.map(f=>f.index),[0,1,49]);
  assert.throws(()=>plan(c,0));assert.throws(()=>plan(c,29.97));
  assert.throws(()=>plan(c,60,0.25));assert.throws(()=>plan(c,60,5));
  assert.throws(()=>frames(['1.png','2.png'],2));
  assert.throws(()=>frames(['0.png','00.png'],2));
  assert.throws(()=>frames(['0.png','2.png'],3));
});
test('連番の抜粋　選んだ画像だけを読み、元のファイルと版を保持する',async t=>{
  const {p}=await fixture(),root=workspace(t),src=path.join(root,'seq'),project=path.join(root,'project.json');
  const put=(f,data)=>fs.writeFileSync(path.join(root,f),data);
  fs.mkdirSync(src);fs.mkdirSync(path.join(root,'refs'));
  p.refs.forEach((r,i)=>put('refs/'+r.file,png(i)));
  p.cuts[0].archived=true;p.cuts[0].name='<img src=other>';
  put('project.json',JSON.stringify(p));
  for(let i=0;i<30;i++)put('seq/'+i+'.png',png(i+8));
  put('seq/3.png','not requested');
  const run=name=>review(project,'C010',src,10,path.join(root,name),0.60);
  const summary=await run('out');
  assert.equal(summary.selected,5);
  assert.equal(summary.frames,30);
  const data=JSON.parse(fs.readFileSync(path.join(root,'out','review.json'),'utf8'));
  assert.deepEqual(data.items.map(it=>it.index),[0,5,6,12,29]);
  const view=fs.readFileSync(path.join(root,'out','review.html'),'utf8');
  assert.ok(!view.includes(p.cuts[0].name)&&!view.includes(root)&&!view.includes('<script'));
  const images=[...view.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map(m=>Buffer.from(m[1],'base64'));
  assert.deepEqual(images,[0,1,8,13,14,20,37].map(png));
  await assert.rejects(run('out'));
  put('seq/6.png','bad');await assert.rejects(run('bad'));
  assert.ok(!fs.existsSync(path.join(root,'bad')));
  put('seq/6.png',png(14));put('refs/'+p.refs[1].file,png(9));
  await assert.rejects(run('wrong'));assert.ok(!fs.existsSync(path.join(root,'wrong')));
});
