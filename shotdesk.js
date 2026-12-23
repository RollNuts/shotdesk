/* Shotdesk — shared by the offline editor and the batch command. No I/O. */
'use strict';
const Shotdesk = (() => {
  const format = 'shotdesk/1', maxBytes = 12 * 1024 * 1024, maxCuts = 2500;
  const utf8 = new TextEncoder();
  const promptVersion=1;
  // Embed only user data and the immutable source template. Never serialize a live DOM.
  function portable(shell,project,pictures) {
    const slot='<!--'+'SEED-->';
    check(typeof shell==='string' && shell.split(slot).length===2,'配布用HTMLを作り直してください。');
    const seed=JSON.stringify({shell,project,pictures})
      .replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
    return shell.replace(slot,()=>seed)+'\n';
  }
  const hash = async payload => {
    if (!globalThis.crypto?.subtle) throw new Error('この環境では画像を照合できません。Web Crypto 対応の環境を使用してください。');
    const data = typeof payload === 'string' ? utf8.encode(payload) : payload;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,'0')).join('');
  };
  function check(ok, msg) { if (!ok) throw new Error(msg); }
  function line(s, label, max = 220) {
    check(typeof s === 'string' && s.trim() && s.length <= max &&
      !/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(s), label + ' を1行で入力してください（最大' + max + '字）');
    return s.trim();
  }
  function id(s) {
    check(typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(s) &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s), 'カットIDには半角英数と - _ を使用してください。予約名は使えません。');
    return s;
  }
  function filename(s) {
    check(typeof s === 'string' && s === s.trim() && s.length <= 140 &&
      /^[^ .][^<>:"/\\|?*\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]*\.(jpe?g|png)$/i.test(s) &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(s), '画像はパスを含まない JPEG・PNG のファイル名で指定してください。');
    return s.normalize('NFC');
  }
  function dimensions(bytes) {
    const u = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = bytes.length;
    if (n >= 33 && u.getUint32(0) === 0x89504e47 && u.getUint32(4) === 0x0d0a1a0a &&
        u.getUint32(8) === 13 && u.getUint32(12) === 0x49484452 &&
        u.getUint32(n-8) === 0x49454e44) {
      return [u.getUint32(16),u.getUint32(20),'image/png'];
    }
    if (n >= 4 && u.getUint16(0) === 0xffd8 && u.getUint16(n-2) === 0xffd9) {
      let i = 2;
      while (i + 4 <= n && bytes[i] === 255) {
        while (i < n && bytes[i] === 255) i++;
        if (i + 3 > n) break;
        const marker = bytes[i++], len = u.getUint16(i);
        if (len < 2 || i + len > n || marker === 218) break;
        if ([192,193,194].includes(marker) && len >= 8) return [u.getUint16(i+5),u.getUint16(i+3),'image/jpeg'];
        i += len;
      }
    }
    throw new Error('JPEG・PNGの寸法を読めません。元の画像を確認してください。');
  }
  function bounds(w,h) {
    check([w,h].every(x => Number.isInteger(x) && x >= 1 && x <= 12000) &&
      w*h <= 24000000, '画像は長辺12,000px、2,400万画素までです。');
  }
  async function image(file,bytes) {
    file=filename(file);
    check(bytes instanceof Uint8Array && bytes.length <= maxBytes, '画像は1枚12 MiBまでです。');
    const [w,h,mime] = dimensions(bytes);
    bounds(w,h);
    check((mime === 'image/png') === /\.png$/i.test(file), '画像の種類と拡張子が異なります。');
    return {file, w, h, sha:await hash(bytes)};
  }
  const isSha = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
  function photo(f) {
    check(f && isSha(f.sha), '元絵と開始画には照合用のSHA-256が必要です。');
    bounds(f.w,f.h);
    return {file:filename(f.file), w:f.w, h:f.h, sha:f.sha};
  }
  const match = (x,y) => Boolean(x && y && x.file===y.file && x.w===y.w && x.h===y.h && x.sha===y.sha);
  function refs(list) {
    check(Array.isArray(list) && list.length === 2, '正面と角度資料の2枚が必要です。');
    const r=list.map(photo);
    check(r[0].file.normalize().toLowerCase() !== r[1].file.normalize().toLowerCase() &&
      r[0].sha !== r[1].sha, '正面と角度資料に異なる2枚を指定してください。');
    return r;
  }
  function cut(raw) {
    check(raw && typeof raw==='object','カットの内容を確認してください。');
    const key=id(raw.id), name=line(raw.name, key+' の題名',80), seconds=raw.seconds;
    check(Number.isFinite(seconds) && seconds > 0 && seconds <= 30, key+' は0秒超、30秒以内で指定してください。');
    const shotCamera=raw.shotCamera==null||raw.shotCamera===''?'':line(raw.shotCamera,key+' の画角',500);
    const first=line(raw.first,key+' の開始画',900);
    const look=line(raw.look,key+' の照合箇所',400);
    const target=raw.target==null||raw.target===''?'':line(raw.target,key+' の比較箇所',600);
    check(typeof raw.beats === 'string' && raw.beats.length <= 6000, key+' の秒表は6,000字までです。');
    let last=0;
    const beats=raw.beats.trim().split(/\r?\n/).map(row=>{
      const m=line(row,key+' の秒表',650).match(/^(\d{1,2}(?:\.\d{1,3})?)\s+(.+)$/);
      check(m && +m[1]>last && +m[1]<=seconds, key+' の秒表は開始後から尺内までの昇順で「0.40 動き」の形式にします。');
      last=+m[1];
      return m[1]+' '+m[2].trim();
    }).join('\n');
    check(typeof raw.archived==='boolean',key+' の記録状態が不明です。');
    return {id:key,name,seconds,first,look,target,beats,...(shotCamera?{shotCamera}:{}),archived:raw.archived};
  }
  function profile(p) {
    check(p && p.format===format,'Shotdesk 1 のプロジェクトを選んでください。');
    let handoff;
    if(p.handoff!=null) {
      const {keeper,tags}=p.handoff;
      check(Array.isArray(tags)&&tags.length===2&&tags.every(v=>typeof v==='string'&&/^[0-9a-f]{12}$/.test(v))&&
        tags[0]!==tags[1],'渡し先の元絵2枚について、版を12桁ずつ指定してください。');
      handoff={keeper:line(keeper,'保管先',32),tags:tags.slice()};
    }
    return {format,...(handoff?{handoff}:{}), title:line(p.title,'作品名',90), identity:line(p.identity,'姿と衣装',1000),
      camera:line(p.camera,'画角',500), rules:line(p.rules,'共通の注意点',600),refs:refs(p.refs)};
  }
  function project(p) {
    const base=profile(p), keys=new Set();
    check(Array.isArray(p.cuts) && p.cuts.length>0 && p.cuts.length<=maxCuts,'1〜2,500カットを指定してください。');
    const cuts=p.cuts.map(c=>{
      const item=cut(c), k=item.id.toLowerCase();
      check(!keys.has(k), 'カットIDが重複しています。'+item.id); keys.add(k);
      if(c.approval) {
        check(!item.archived && isSha(c.approval.forShot),item.id+' の承認記録が不正です。');
        item.approval={file:photo(c.approval.file),forShot:c.approval.forShot};
      }
      return item;
    });
    return {...base,cuts};
  }
  async function signature(p,c,frame) {
    return hash(JSON.stringify([promptVersion,profile(p),cut(c),photo(frame)]));
  }
  async function approve(p,c,frame) {
    check(!c.archived,'記録済みのカットは再発注できません。');
    check(p.refs.every(r=>r.sha!==frame.sha),'原画と開始画を分けてください。');
    return {file:photo(frame),forShot:await signature(p,c,frame)};
  }
  const tag = r => r.file+' ['+r.sha.slice(0,12)+']';
  function brief(p,c) {
    const h=p.handoff;
    const label=i=>h?p.refs[i].file+' ['+h.tags[i]+']':tag(p.refs[i]);
    return [p.title+' ／ '+c.id+'　'+c.name+'　'+c.seconds+'秒',
      ...(h?['元絵は'+h.keeper+'の保管版。2枚の版が違う場合は作業を止めて記録。']:[]),
      '正面原画　'+label(0),'角度資料　'+label(1),
      '同一人物　'+p.identity,'照合箇所　'+c.look,'カメラ　'+(c.shotCamera||p.camera),
      '0.00秒　'+c.first,'共通指定　'+p.rules].join('\n');
  }
  function still(p,c) {
    return [brief(p,c),'','上記2枚を参照し、0.00秒の開始画を1枚。角度資料は同じ人物の別方向。画面には一人だけ描き、参照図や説明を並べない。'].join('\n');
  }
  function motion(p,c,frame) {
    return [brief(p,c),'','動画の開始フレームに使う画像は '+tag(frame)+' 1枚。原画2枚は静止画の参照と検品に使う。','人物と衣装を終わりまで維持し、同じカメラで一続きに動かす。',c.beats].join('\n');
  }
  function statusLabel(status) {
    return ({archive:'記録のみ',missing:'元絵を確認',draft:'開始画待ち',review:'検品待ち',stale:'再照合',ready:'文面作成可'})[status];
  }
  // An approval follows the exact cut, reference metadata and first frame together.
  async function evaluate(p,c,actualRefs,frame=null) {
    const verified=p.refs.every((r,i)=>match(r,actualRefs?.[i]));
    const a=c.approval;
    let status=c.archived?'archive':!verified?'missing':!frame?(a?'stale':'draft'):'review';
    if (!c.archived && verified && a && frame) {
      status=match(a.file,frame) && !p.refs.some(r=>r.sha===frame.sha) &&
        a.forShot===await signature(p,c,frame)?'ready':'stale';
    }
    const key=await hash(JSON.stringify([promptVersion,profile(p),cut(c),status,frame?photo(frame):null]));
    return {id:c.id,key,status,frame,still:verified&&!c.archived?still(p,c):'',
      video:status==='ready'?motion(p,c,frame):''};
  }
  function block(text) {
    const width=Math.max(3,...Array.from(text.matchAll(/~+/g),m=>m[0].length+1));
    const fence='~'.repeat(width);
    return fence+'text\n'+text+'\n'+fence;
  }
  function report(p,c,state) {
    const out=['# '+c.id+'　'+statusLabel(state.status),'ローカル下書き。送信・生成なし。'];
    if (p.handoff) out.push('## 端末側の照合記録',block(p.refs.map(tag).join('\n')),
      '文面には渡し先の保管版を指定。渡し先のファイルの同一性はこの端末では確認できません。');
    if (state.still) out.push('## 開始画用',block(state.still));
    else out.push('## 照合用の記録',block(brief(p,c)));
    if (state.video) out.push('## 動画用',block(state.video));
    else out.push('## 動きのメモ',block(c.beats),'動画依頼文は出力していません。');
    if (c.target) out.push('## 比較専用の見せ場',block(c.target),'この絵を開始フレームに使わない。');
    out.push('## 検品','- [ ] 正面と角度資料の版、向き、衣装\n- [ ] 0.00秒の初期状態と画角\n- [ ] 冒頭・向きが変わる瞬間・末尾で同じ人物\n- [ ] 動きの順序。最初にずれた秒と判定外の箇所を記録');
    return out.join('\n\n')+'\n';
  }
  const columns='カットID\t題名\t秒数\t開始画\t照合箇所\t秒表\t比較専用';
  const sample = '\uFEFF'+columns+'\t個別画角\r\nC010\t振り向き\t3\t左を見て立つ\t目と髪の輪郭\t0.60 一歩踏み出す|1.20 ゆっくり振り向く|3.00 静止\t1.20 横顔\t全身が入る斜め前、固定\r\n';
  function appendTSV(p,raw) {
    const rows=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n');
    const header=rows.shift(),withCamera=header===columns+'\t個別画角';
    check(withCamera||header===columns, 'ひな形と同じ見出しのUTF-8のTSVを指定してください。');
    const cuts=p.cuts.slice();
    for(let i=0;i<rows.length;i++){
      if(!rows[i].trim())continue;
      const cells=rows[i].split('\t');
      check(cells.length>=6&&cells.length<=(withCamera?8:7), 'TSVの'+(i+2)+'行目の列数を確認してください。');
      const [id,name,sec,first,look,beats,target='',shotCamera='']=cells;
      check(/^\d{1,2}(?:\.\d{1,3})?$/.test(sec), 'TSVの'+(i+2)+'行目の秒数を確認してください。');
      cuts.push({id,name,seconds:Number(sec),first,look,beats:beats.split('|').join('\n'),target,shotCamera,archived:false});
      check(cuts.length<=maxCuts, '2,500件までに分けてください。');
    }
    check(cuts.length>p.cuts.length,'TSVに新しいカットがありません。');
    const updated=project({...p,cuts});
    check(utf8.encode(JSON.stringify(updated,null,2)+'\n').length<=8*1024*1024,'合計8 MiBまでに分けてください。');
    return updated;
  }
  function delta(states,previous={format,rows:[]}) {
    check(previous?.format===format&&Array.isArray(previous.rows)&&previous.rows.length<=maxCuts,'比較用の一覧を確認してください。');
    const prev=new Map();
    for(const r of previous.rows) {
      check(r && isSha(r.key) && !prev.has(id(r.id)),'比較用の一覧に不正な行があります。');
      prev.set(id(r.id),r.key);
    }
    const rows=[],changed=[],counts={};
    for(const s of states){
      if(prev.get(s.id)!==s.key) changed.push(s.id);
      prev.delete(s.id);
      rows.push({id:s.id,key:s.key,status:s.status});
      counts[s.status]=(counts[s.status]||0)+1;
    }
    return {snapshot:{format,rows},changed,removed:[...prev.keys()],counts};
  }
  return {format,maxBytes,maxCuts,portable,check,hash,id,filename,image,match,profile,cut,project,approve,
    evaluate,statusLabel,report,delta,tag,appendTSV,sample,refs};
})();
if (typeof module==='object' && module.exports) module.exports=Shotdesk;
