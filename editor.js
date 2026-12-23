'use strict';
(() => {
  const K=Shotdesk, $=id=>document.getElementById(id);
  const fields=['title','identity','camera','rules'], perCut=['id','name','seconds','shotCamera','first','look','target','beats'];
  const marks=['looksOk','startOk','roleOk'], tabs=['still','video','record'];
  const opening=JSON.parse($('seed').textContent);
  $('seed').remove();
  const defaults=()=>({format:K.format,title:'',identity:'',camera:'',rules:'',refs:[],
    cuts:[{id:'C001',name:'',seconds:5,first:'',look:'',target:'',beats:'',archived:false}]});
  let model=defaults(),active=0,mode='still',current=null,rev=0,dirty=false;
  const originals=[null,null], loaded=[null,null], urls=[null,null,null];
  const slotNames=['front','sheet','frame'], ticket=[0,0,0];
  let frame=null;
  // Keep only digests for offscreen starts. A newly opened project must verify files again.
  const checked=new Map();
  const shot=()=>model.cuts[active];
  const seen=c=>c.approval&&checked.get(c.approval.forShot)||null;
  const localCopy=()=>K.project(model);
  function note(message,problem=false) {
    $('notice').textContent=message;
    $('notice').classList.toggle('problem',problem);
  }
  function error(e) { note(e.message||'操作を確認してください。',true); }
  function safely(fn) {return async event=>{try {await fn(event);} catch(e){error(e);}};}
  function download(name,data,type) {
    const url=URL.createObjectURL(new Blob([data],{type}));
    const a=document.createElement('a');a.href=url;a.download=name;
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  const save=(name,value)=>download(name,JSON.stringify(value,null,2)+'\n','application/json');
  const md=(name,text)=>download(name,text,'text/markdown;charset=utf-8');
  function validRefs(){return model.refs.length===2 && model.refs.every((r,i)=>K.match(r,loaded[i]));}
  function showPhoto(i,item) {
    if (urls[i]) URL.revokeObjectURL(urls[i]);
    const img=$(slotNames[i]);
    urls[i]=item?URL.createObjectURL(item):null;
    img.hidden=!item;
    if (item) img.src=urls[i]; else img.removeAttribute('src');
  }
  function describeRefs() {
    $('refText').textContent=['正面','角度'].map((name,i)=>{
      const r=loaded[i], target=model.refs[i];
      const seen=r?K.tag(r)+'  '+r.w+'×'+r.h:'未選択';
      const need=target&&!K.match(target,r)?'　指定 '+K.tag(target):'';
      return name+'　'+seen+need;
    }).join('\n');
    const h=model.handoff;
    $('handoff').hidden=!h;
    $('handoff').textContent=h?'依頼文の元絵　'+h.keeper+'保管版　正面 '+h.tags[0]+' ／ 角度 '+h.tags[1]+'。先方で要照合。':'';
    $('restore').hidden=validRefs()||!opening.project||!opening.project.refs.every((r,i)=>K.match(r,model.refs[i]));
    $('transfer').disabled=!validRefs();
    $('pin').disabled=validRefs()||!loaded.every(Boolean)||model.cuts.some(c=>c.archived);
  }
  function clearChecks() { for(const k of marks) $(k).checked=false; $('approve').disabled=true; }
  function forgetFrame() {
    ticket[2]++; frame=null; showPhoto(2,null); clearChecks();
    $('frameFile').value='';
  }
  let page=0;
  function rail(focus=true) {
    $('count').textContent=model.cuts.length+' 件';
    const term=$('search').value.toLowerCase().trim(), list=$('list');
    list.replaceChildren();
    const frag=document.createDocumentFragment();
    const matches=[],size=50;
    model.cuts.forEach((c,i)=>{
      if (!term||(c.id+' '+c.name).toLowerCase().includes(term))matches.push(i);
    });
    const last=Math.max(0,Math.ceil(matches.length/size)-1);
    if(focus)page=Math.max(0,Math.floor(matches.indexOf(active)/size));
    page=Math.max(0,Math.min(page,last));
    $('pages').hidden=!last;
    $('pageNum').textContent=(page+1)+' / '+(last+1);
    $('prevPage').disabled=!page;$('nextPage').disabled=page===last;
    if(!matches.length) {const n=document.createElement('small');n.textContent='該当なし';frag.append(n);}
    for(const i of matches.slice(page*size,(page+1)*size)){
      const c=model.cuts[i];
      const b=document.createElement('button'),n=document.createElement('small'),t=document.createElement('strong');
      n.textContent=c.id+(c.archived?'　記録':'');t.textContent=c.name||'新しいカット';
      b.setAttribute('aria-current',String(i===active));
      b.append(n,t);
      b.onclick=()=>{if(active!==i) select(i);};
      frag.append(b);
    }
    list.append(frag);
  }
  function renderText() {
    const status=current?.status, locked=status==='archive', ready=status==='ready';
    $('badge').textContent=status?K.statusLabel(status):'下書き';
    $('badge').dataset.state=status||'pending';
    $('removeCut').disabled=shot().archived||model.cuts.length<2;
    $('frameFile').disabled=shot().archived;
    $('gates').disabled=!frame||!['stale','review'].includes(status);
    $('approve').disabled=$('gates').disabled||!marks.every(k=>$(k).checked);
    $('video').disabled=!ready;
    $('still').disabled=!current?.still;
    $('record').disabled=!current;
    $('saveCut').disabled=!current;
    if (mode==='video'&&!ready)mode='record';
    if (mode==='still'&&current&&!current.still)mode='record';
    for(const key of tabs)$(key).setAttribute('aria-pressed',String(key===mode));
    $('result').value=current?(mode==='record'?K.report(model,shot(),current):current[mode]):'';
    $('copyText').disabled=!$('result').value;
    $('frameNote').textContent=frame?K.tag(frame):shot().archived?'完了した記録です。元のカットは保持します。':
      ready?'照合済み　'+K.tag(seen(shot()))+'　再表示には同じ画像を選択。':
      shot().approval?'再確認する開始画　'+K.tag(shot().approval.file):'検品済みの一枚だけを動画の先頭に使います。';
    $('help').textContent=locked?'新しい案は「複製して作成」で別のカットにします。':
      ready?'承認はこの原画、文面、開始画の組み合わせに限ります。送信は行いません。':
      status==='stale'?'前の承認を使えません。開始画と指定を再照合してください。':
      status==='missing'?'原画2枚を選び、版を照合してください。':
      '元絵と秒表を確認してから、開始画を選んでください。';
  }
  async function refresh() {
    const step=++rev;
    $('heading').textContent=shot().name||'新しいカット';
    $('work').textContent=(model.title||'作品名未設定')+'　/　'+shot().id+'　/　'+(shot().seconds||'–')+' s';
    current=null;describeRefs();renderText();
    try {
      const profile=K.profile(model), c=K.cut(shot());
      K.check(!model.cuts.some((v,i)=>i!==active&&v.id.toLowerCase()===c.id.toLowerCase()),'カットIDが重複しています。選び直してください。');
      if(shot().approval)c.approval=shot().approval;
      const r=await K.evaluate(profile,c,loaded,frame||seen(c));
      if (step!==rev) return;
      if(r.status==='ready'&&frame)checked.set(c.approval.forShot,frame);
      current=r;
      if (!r.still)mode='record';
      renderText();
      if(dirty)note('編集中です。「作業を保存」でプロジェクトのJSONをダウンロードできます。');
    } catch(e) {
      if (step===rev) { $('badge').dataset.state='incomplete';$('help').textContent=e.message; }
    }
  }
  function select(i) {
    active=i;forgetFrame();
    const fixed=model.cuts.some(c=>c.archived);
    for(const k of fields){$(k).value=model[k];$(k).readOnly=fixed;}
    for(const k of perCut){$(k).value=String(shot()[k]??'');$(k).readOnly=shot().archived;}
    mode=shot().archived?'record':'still';rail();refresh();
  }
  function setModel(p) {
    ticket[0]++;ticket[1]++;
    checked.clear();model=p;dirty=false;$('search').value='';
    $('common').open=!p.title;
    $('diffNote').textContent='比較すると、変更したカットだけをまとめて書き出せます。';
    select(0);
  }
  function okToOpen(){return !dirty||confirm('未保存の変更があります。保存せずに開きますか？');}
  function updateField(k,common){
    if($(k).readOnly)return;
    (common?model:shot())[k]=k==='seconds'?Number($(k).value):$(k).value;
    dirty=true;clearChecks();
    if (k==='id'||k==='name')rail();
    refresh();
  }
  for(const k of fields)$(k).oninput=()=>updateField(k,true);
  for(const k of perCut)$(k).oninput=()=>updateField(k,false);
  for(const k of marks)$(k).onchange=renderText;
  for(const k of tabs)$(k).onclick=()=>{mode=k;renderText();};
  $('search').oninput=()=>{page=0;rail(false);};
  $('prevPage').onclick=()=>{page--;rail(false);};
  $('nextPage').onclick=()=>{page++;rail(false);};
  $('copyCut').onclick=safely(()=>{
    K.check(model.cuts.length<K.maxCuts,'別のプロジェクトに分けてください。');
    const c=K.cut(shot());let i=model.cuts.length+1;
    const ids=new Set(model.cuts.map(v=>v.id.toLowerCase()));
    do { c.id='C'+String(i++).padStart(3,'0'); } while(ids.has(c.id.toLowerCase()));
    c.name=c.name.slice(0,74)+' 新案';c.archived=false;
    model.cuts.push(c);dirty=true;$('search').value='';select(model.cuts.length-1);$('name').focus();
  });
  $('removeCut').onclick=()=>{
    if(shot().archived||model.cuts.length<2||!confirm('選択したカットを作業中の一覧から削除しますか？'))return;
    if(shot().approval)checked.delete(shot().approval.forShot);
    model.cuts.splice(active,1);dirty=true;$('search').value='';select(Math.max(active-1,0));
  };
  $('clear').onclick=()=>{
    if(!okToOpen())return;
    for(let i=0;i<2;i++){originals[i]=null;loaded[i]=null;showPhoto(i,null);}
    setModel(defaults());note('新しい作品です。正面と角度資料を選んで「この2枚を登録」を押してください。');
  };
  $('pin').onclick=safely(()=>{
    K.check(!model.cuts.some(c=>c.archived),'記録を保持します。別の作品は「新規」を選んでください。');
    const refs=K.refs(loaded);
    if(model.refs.length&&!confirm('元絵の版を変更します。すべての開始画を再照合してください。'))return;
    checked.clear();model.refs=refs;delete model.handoff;
    for(const c of model.cuts)delete c.approval;
    dirty=true;forgetFrame();mode='still';refresh();
  });
  async function installPhoto(i,file) {
    const seq=++ticket[i];
    K.check(file.size<=K.maxBytes,'画像は1枚12 MiBまでです。');
    const bytes=new Uint8Array(await file.arrayBuffer()), r=await K.image(file.name,bytes);
    const url=URL.createObjectURL(file);
    try{
      const probe=new Image();probe.src=url;await probe.decode();
      K.check(probe.naturalWidth===r.w&&probe.naturalHeight===r.h,'画像の向きと寸法を確認してください。');
    } finally {URL.revokeObjectURL(url);}
    if(seq!==ticket[i])return;
    if(i<2){originals[i]=file;loaded[i]=r;}else frame=r;
    showPhoto(i,file);clearChecks();await refresh();
    if(i<2&&model.refs[i]&&!K.match(model.refs[i],r))note('指定版と異なります。原画は自動で差し替えません。',true);
  }
  slotNames.forEach((name,i)=>{
    $(name+'File').onchange=safely(async e=>{
      const file=e.target.files[0];e.target.value='';if(!file)return;
      if(i===2){if(shot().approval)checked.delete(shot().approval.forShot);forgetFrame();}
      else {originals[i]=null;loaded[i]=null;showPhoto(i,null);}
      clearChecks();refresh();
      await installPhoto(i,file);
    });
  });
  $('approve').onclick=safely(async()=>{
    const step=rev;
    K.check(marks.every(k=>$(k).checked)&&validRefs()&&frame,'開始画を検品してください。');
    const a=await K.approve(model,shot(),frame);
    if(rev!==step||!marks.every(k=>$(k).checked))return;
    shot().approval=a; dirty=true; mode='video';await refresh();
    note('開始画を承認しました。「作業を保存」で承認記録を残せます。自動送信はありません。');
  });
  $('example').onclick=()=>download('cuts.tsv',K.sample,'text/tab-separated-values;charset=utf-8');
  $('tableFile').onchange=safely(async e=>{
    const f=e.target.files[0];e.target.value='';if(!f)return;
    K.check(f.size<=8*1024*1024,'表は8 MiB以内に分けてください。');
    const text=await f.text(),replaceBlank=model.cuts.length===1&&!shot().name&&!shot().first&&!shot().shotCamera&&!shot().beats&&!shot().look&&!shot().target;
    const p=replaceBlank?{...K.profile(model),cuts:[]}:localCopy(),start=p.cuts.length;
    const updated=K.appendTSV(p,text);
    model=updated;dirty=true;$('search').value='';select(start);
    note((updated.cuts.length-start)+'件を追加しました。下書きは送信されません。');
  });
  async function readJson(e){
    const f=e.target.files[0];e.target.value='';
    if(!f)return null;
    K.check(f.size<=8*1024*1024,'JSONは8 MiBまでです。');
    return JSON.parse((await f.text()).replace(/^\uFEFF/,''));
  }
  $('loadProject').onchange=safely(async e=>{
    const raw=await readJson(e);if(!raw||!okToOpen())return;
    const p=K.project(raw);setModel(p);
    note(validRefs()?'プロジェクトを開きました。保存済みの承認は開始画を再選択すると照合できます。':'指定の原画2枚を選択してください。');
  });
  $('saveProject').onclick=safely(()=>{
    const p=localCopy();
    const text=JSON.stringify(p,null,2)+'\n';
    K.check(new Blob([text]).size<=8*1024*1024,'8 MiB以内になるように作品を分けてください。');
    save('project.json',p);dirty=false;
    note('JSONをダウンロードしました。画像は組み込まれません。開始画は first フォルダに保管してください。');
  });
  function base64(file) {
    return new Promise((resolve,reject)=>{
      const r=new FileReader();
      r.onload=()=>resolve(r.result.slice(r.result.indexOf(',')+1));
      r.onerror=()=>reject(new Error('元絵を読み出せませんでした。'));
      r.readAsDataURL(file);
    });
  }
  $('transfer').onclick=safely(async()=>{
    const step=rev,p=localCopy(),pictures=[];
    K.check(validRefs(),'指定の原画2枚を確認してください。');
    K.check(new Blob([JSON.stringify(p,null,2)+'\n']).size<=8*1024*1024,'8 MiB以内になるように作品を分けてください。');
    for(const f of originals)pictures.push(await base64(f));
    K.check(step===rev,'編集中の変更を反映してやり直してください。');
    download('Shotdesk-private.html',K.portable(opening.shell,p,pictures),'text/html;charset=utf-8');
    dirty=false;
    note('本人用HTMLを保存しました。画像が入っています。開始画だけは別に移し、選び直してください。');
  });
  $('copyText').onclick=safely(async()=>{
    const message=$('result').value;
    try {await navigator.clipboard.writeText(message);note('文章をコピーしました。');}
    catch { $('result').focus();$('result').select();note('文面を選択しました。キーボードのコピー操作を使ってください。'); }
  });
  $('saveCut').onclick=safely(()=>{
    if(!current)return;
    const c=localCopy().cuts[active];md(c.id+'.md',K.report(model,c,current));
  });
  async function batch(which,previous) {
    const step=rev,p=localCopy(),rows=[],body=[];
    K.check(validRefs(),'元絵を照合してください。');
    for(const c of p.cuts) {
      rows.push(await K.evaluate(p,c,loaded,c.id===shot().id&&frame?frame:seen(c)));
    }
    if(step!==rev)throw new Error('編集中の変更を反映してやり直してください。');
    const delta=K.delta(rows,previous);
    if(which==='snapshot'){save('index.json',delta.snapshot);note('比較用の一覧を保存しました。');return;}
    const ids=new Set(delta.changed);
    for (let i=0;i<rows.length;i++) if(ids.has(rows[i].id))body.push(K.report(p,p.cuts[i],rows[i]));
    $('diffNote').textContent='書き出し '+ids.size+'件 / 削除 '+delta.removed.length+'件。開始画を照合していないカットは検品用です。';
    if(body.length||delta.removed.length)md(previous?'changes.md':'shots.md',
      (delta.removed.length?'削除したカット　'+delta.removed.join('、')+'\n\n':'')+body.join('\n---\n\n'));
    else note('前回からの変更はありません。');
  }
  $('compare').onchange=safely(async e=>{const prev=await readJson(e);if(prev)await batch('compare',prev);});
  $('snapshot').onclick=safely(()=>batch('snapshot'));
  $('exportAll').onclick=safely(()=>batch('all'));
  window.addEventListener('beforeunload', e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  async function restore() {
    const p=model;
    if(!opening.project||!opening.project.refs.every((r,i)=>K.match(r,p.refs[i])))return;
    for(let i=0;i<2;i++){
      if(p!==model)return;
      const r=p.refs[i],raw=atob(opening.pictures[i]);
      const data=new Uint8Array(raw.length);
      for(let j=0;j<raw.length;j++)data[j]=raw.charCodeAt(j);
      const file=new File([data],r.file,{type:/\.png$/i.test(r.file)?'image/png':'image/jpeg'});
      await installPhoto(i,file);
    }
    if(validRefs()) note('原画2枚を照合しました。画像入りのHTMLは本人用です。通信・投稿・自動生成はありません。');
  }
  $('restore').onclick=safely(restore);
  async function open() {
    setModel(opening.project?K.project(opening.project):defaults());
    if(!opening.project) {note('正面と角度資料を選んで登録し、共通設定を記入してください。すべて端末内で処理します。');return;}
    await restore();
  }
  return open().catch(error);
})();
