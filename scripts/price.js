/* П-1 · «Счёт / смета» (слово Михаила 25.12.2026).
   Прайс Vetmanager один на сеть. Хранится на устройстве только в зашифрованном виде (ключ из PIN, PBKDF2 → AES-GCM),
   в IndexedDB отдельно от остального приложения. Старый прайс заменяется новым. Без интернета 14 дней — удаляется.
   Без интернета экран открывается с экрана входа по личному номеру и PIN; открывается только прайс и счёт.
   Модуль изолирован: ошибки здесь не трогают отчёт, кассу и зарплаты. Выключатель — UI2.moduleBuilt.price_calc. */
const PRICE={key:null,number:null,name:'',items:null,hash:null,date:null,offline:false,q:'',group:'all',limit:30,open:null,
  bill:[],disc:0,busy:false,err:'',syncing:false,tries:0};
const PRICE_DB='ev_price_v1',PRICE_STORE='vault',PRICE_TTL=14*864e5,PRICE_ITER=210000,PRICE_MAX_PEOPLE=5,PRICE_MAX_TRIES=5,PRICE_BILL_KEY='ev_price_bill';
const priceOn=()=>!!(typeof UI2!=='undefined'&&UI2.moduleBuilt&&UI2.moduleBuilt.price_calc===true);
/* защищённое хранилище есть не во всех браузерах Android: без него экран работает только с интернетом */
const priceVaultOk=()=>{try{return !!(window.isSecureContext!==false&&window.crypto&&crypto.subtle&&window.indexedDB)}catch(e){return false}};
const priceEnabled=()=>priceOn()&&priceVaultOk();

/* ---------- хранилище ---------- */
function priceDb(){return new Promise((res,rej)=>{const r=indexedDB.open(PRICE_DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(PRICE_STORE,{keyPath:'number'});r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function priceTx(mode,fn){const db=await priceDb();try{return await new Promise((res,rej)=>{const t=db.transaction(PRICE_STORE,mode),s=t.objectStore(PRICE_STORE);let out;Promise.resolve(fn(s)).then(v=>{out=v});t.oncomplete=()=>res(out);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error)})}finally{db.close()}}
const priceReq=r=>new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
async function priceGet(number){try{return await priceTx('readonly',s=>priceReq(s.get(number)))}catch(e){return null}}
async function priceAll(){try{return (await priceTx('readonly',s=>priceReq(s.getAll())))||[]}catch(e){return[]}}
async function pricePut(rec){return priceTx('readwrite',s=>priceReq(s.put(rec)))}
async function priceWipe(number){try{await priceTx('readwrite',s=>priceReq(s.delete(number)))}catch(e){}}
/* Просроченные записи удаляются при каждом запуске модуля */
async function pricePurge(){const now=Date.now();for(const r of await priceAll())if(!(r.exp>now))await priceWipe(r.number)}

/* ---------- шифрование ---------- */
const priceB64=b=>{let s='';const u=new Uint8Array(b);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s)};
const priceUnB64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function priceDerive(pin,salt,iter){
  const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(pin)),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:iter,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function priceEnc(key,text){const iv=crypto.getRandomValues(new Uint8Array(12));const c=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(text));return{iv:priceB64(iv),c:priceB64(c)}}
async function priceDec(key,box){const p=await crypto.subtle.decrypt({name:'AES-GCM',iv:priceUnB64(box.iv)},key,priceUnB64(box.c));return new TextDecoder().decode(p)}

/* ---------- вход с интернетом: запомнить ключ и тихо обновить прайс ---------- */
async function priceOnLogin(number,pin,person){
  if(!priceEnabled())return;
  try{
    await pricePurge();
    let rec=await priceGet(number);
    const salt=rec?priceUnB64(rec.salt):crypto.getRandomValues(new Uint8Array(16)),iter=rec?rec.iter:PRICE_ITER;
    PRICE.key=await priceDerive(pin,salt,iter);PRICE.number=number;PRICE.name=(person&&person.name)||'';PRICE.items=null;PRICE.offline=false;
    if(rec){try{await priceDec(PRICE.key,rec.check)}catch(e){rec=null}} /* PIN сменили — старая запись не открывается, создаём заново */
    if(!rec){
      const all=await priceAll();
      if(all.length>=PRICE_MAX_PEOPLE){all.sort((a,b)=>a.exp-b.exp);for(const r of all.slice(0,all.length-PRICE_MAX_PEOPLE+1))await priceWipe(r.number)}
      rec={number,salt:priceB64(salt),iter,check:await priceEnc(PRICE.key,'ev-ok'),exp:Date.now()+PRICE_TTL,tries:0,name:PRICE.name,hash:null,date:null,box:null};
      await pricePut(rec);
    }
    setTimeout(()=>{priceSync().catch(()=>{})},8000); /* после входа, не мешая главному экрану */
  }catch(e){}
}
/* Уволен / нет доступа / PIN истёк: офлайн-запись этого номера стирается */
function priceOnLoginRefused(number,error){if(['no_access','expired','unknown','no_person'].includes(error))priceWipe(number)}
function priceOnLogout(){PRICE.key=null;PRICE.items=null;PRICE.number=null;PRICE.offline=false;PRICE.bill=[];PRICE.open=null}

async function priceSync(){
  if(!priceEnabled()||!PRICE.key||!PRICE.number||PRICE.syncing||!S.token)return;
  PRICE.syncing=true;
  try{
    const rec=await priceGet(PRICE.number);if(!rec)return;
    const r=await rpc('ev_price_list',{p_token:S.token,p_hash:rec.box?rec.hash:null},20000);
    if(!r||!r.ok){if(r&&r.error==='session')return;return}
    rec.exp=Date.now()+PRICE_TTL;rec.tries=0;
    if(!r.unchanged&&Array.isArray(r.items)){rec.box=await priceEnc(PRICE.key,JSON.stringify(r.items));rec.hash=r.hash;PRICE.items=null}
    rec.date=r.price_date||rec.date;
    await pricePut(rec);PRICE.hasOffline=!!rec.box||PRICE.hasOffline;
    if(S.view==='price'&&!PRICE.items)await priceLoadItems();
  }catch(e){}finally{PRICE.syncing=false}
}
async function priceLoadItems(){
  const rec=await priceGet(PRICE.number);
  if(!rec||!rec.box){PRICE.items=null;PRICE.date=null;return false}
  const arr=JSON.parse(await priceDec(PRICE.key,rec.box));
  PRICE.items=arr.map(x=>({id:x[0],t:x[1],g:x[2],u:x[3],p:Number(x[4])||0,k:x[5],c:x[6]||null,lc:String(x[1]).toLowerCase().replace(/ё/g,'е')}));
  PRICE.hash=rec.hash;PRICE.date=rec.date;
  if(S.view==='price')paint();
  return true;
}

/* ---------- открыть экран ---------- */
async function priceOnlineOnly(note){
  if(!S.token){PRICE.err='Войдите в приложение, чтобы загрузить прайс.';return}
  try{const r=await rpc('ev_price_list',{p_token:S.token,p_hash:null},20000);
    if(r&&r.ok&&Array.isArray(r.items)){PRICE.items=r.items.map(x=>({id:x[0],t:x[1],g:x[2],u:x[3],p:Number(x[4])||0,k:x[5],c:x[6]||null,lc:String(x[1]).toLowerCase().replace(/ё/g,'е')}));PRICE.date=r.price_date;PRICE.err=note||''}
    else PRICE.err=r&&r.error==='session'?'Сессия закончилась. Войдите заново.':'Прайс пока не загружен на сервере.';
  }catch(e){PRICE.err=e&&e.net?'Нет связи. Прайс не загружен.':'Прайс не загрузился.'}
}
async function priceOpen(){
  if(!priceOn())return;
  if(!priceVaultOk()){closeOv();S.view='price';PRICE.offline=false;PRICE.q='';PRICE.group='all';PRICE.limit=30;PRICE.open=null;PRICE.err='';if(!PRICE.number)PRICE.number=(S.person&&String(S.person.id||''))||'x';priceBillLoad();render();window.scrollTo(0,0);if(!PRICE.items)await priceOnlineOnly('На этом телефоне прайс без интернета недоступен (браузер не поддерживает защищённое хранилище). С интернетом всё работает.');if(S.view==='price')paint();return}
  closeOv();S.view='price';PRICE.q='';PRICE.group='all';PRICE.limit=30;PRICE.open=null;PRICE.err='';priceBillLoad();render();window.scrollTo(0,0);
  if(!PRICE.key){if(S.token&&!PRICE.items)await priceOnlineOnly('');else if(!PRICE.items)PRICE.err='Войдите в приложение, чтобы загрузить прайс.';paint();return}
  try{if(!PRICE.items)await priceLoadItems()}catch(e){PRICE.err='Прайс на устройстве не открылся.'}
  if(!PRICE.offline)priceSync().then(()=>{if(S.view==='price'&&!PRICE.items)priceLoadItems().catch(()=>{})});
  paint();
}

/* ---------- вход без интернета (с экрана входа) ---------- */
async function priceHasOffline(){if(!priceEnabled())return false;try{await pricePurge();return (await priceAll()).some(r=>r.box)}catch(e){return false}}
async function priceOfflineForm(){
  const recs=(await priceAll()).filter(r=>r.box);if(!recs.length){toast('На этом устройстве нет сохранённого прайса.',6000);return}
  overlay('<h2>Счёт / смета без интернета</h2><p class="hint">Откроется только прайс и счёт. Отчёты, касса и зарплата без интернета не открываются.</p>'+
    '<label class="f"><span>Личный номер</span><input id="prn" inputmode="numeric" maxlength="3" autocomplete="off" value="'+(recs.length===1?esc(recs[0].number):'')+'"></label>'+
    '<label class="f"><span>PIN</span><input id="prp" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>'+
    '<button type="button" class="btn" data-price-act="offline-go">Открыть</button><button type="button" class="btn sec" style="margin-top:8px" data-act="ovclose">Закрыть</button>');
}
async function priceOfflineGo(){
  if(PRICE.busy)return;
  const number=String($('#prn')?.value||'').trim(),pin=String($('#prp')?.value||'').trim();
  if(!/^\d{3}$/.test(number)){fieldError('#prn','Введите 3 цифры личного номера.');return}
  if(!/^\d{6}$/.test(pin)){fieldError('#prp','Введите 6 цифр PIN.');return}
  PRICE.busy=true;
  try{
    const rec=await priceGet(number);
    if(!rec||!rec.box||!(rec.exp>Date.now())){if(rec)await priceWipe(number);fieldError('#prn','Для этого номера прайса на устройстве нет.');return}
    const key=await priceDerive(pin,priceUnB64(rec.salt),rec.iter);
    try{await priceDec(key,rec.check)}catch(e){
      rec.tries=(rec.tries|0)+1;
      if(rec.tries>=PRICE_MAX_TRIES){await priceWipe(number);closeOv();toast('Много неверных PIN. Прайс на этом устройстве удалён. Войдите с интернетом.',8000);return}
      await pricePut(rec);fieldError('#prp','Неверный PIN. Осталось попыток: '+(PRICE_MAX_TRIES-rec.tries));return
    }
    if(rec.tries){rec.tries=0;await pricePut(rec)}
    PRICE.key=key;PRICE.number=number;PRICE.name=rec.name||'';PRICE.offline=true;PRICE.items=null;
    closeOv();await priceOpen();
  }catch(e){toast('Прайс не открылся.',6000)}finally{PRICE.busy=false}
}
function priceLeave(){if(PRICE.offline){priceOnLogout();S.view='login';render();window.scrollTo(0,0)}else{S.view='branch';render();window.scrollTo(0,0)}}

/* ---------- счёт ---------- */
function priceBillLoad(){try{const o=JSON.parse(localStorage.getItem(PRICE_BILL_KEY+':'+PRICE.number)||'{}');const b=Array.isArray(o)?o:o.bill;PRICE.bill=Array.isArray(b)?b.filter(x=>x&&x.id&&x.q>0):[];PRICE.disc=priceDiscOk(o.disc)}catch(e){PRICE.bill=[];PRICE.disc=0}}
function priceBillSave(){try{localStorage.setItem(PRICE_BILL_KEY+':'+PRICE.number,JSON.stringify({bill:PRICE.bill,disc:PRICE.disc}))}catch(e){}}
const PRICE_DISC_MAX=30;
function priceDiscOk(v){const n=Math.round(Number(String(v??0).replace(',','.'))*100)/100;return n>0&&n<=PRICE_DISC_MAX?n:0}
const priceR2=x=>Math.round(x*100)/100;
/* Цена строки: комплекс без убранных позиций = цена комплекса − цена убранных позиций (не ниже 0) */
function priceUnit(x){if(!x.c||!x.off||!x.off.length)return x.p;const cut=x.off.reduce((a,i)=>{const c=x.c[i];return a+(c&&c[3]!=null?Number(c[3])*Number(c[1]||1):0)},0);return Math.max(0,priceR2(x.p-cut))}
function priceSubtotal(bill){return priceR2((bill||PRICE.bill).reduce((a,x)=>a+priceR2(priceUnit(x)*x.q),0))}
function priceDiscSum(bill,disc){return priceR2(priceSubtotal(bill)*priceDiscOk(disc)/100)}
function priceBillTotal(bill,disc){const d=disc===undefined?PRICE.disc:disc;return priceR2(priceSubtotal(bill)-priceDiscSum(bill,d))}
function priceAdd(id){const it=(PRICE.items||[]).find(x=>x.id===id);if(!it)return;const cur=PRICE.bill.find(x=>x.id===id);if(cur)cur.q=priceR2(cur.q+1);else PRICE.bill.push({id:it.id,t:it.t,u:it.u,p:it.p,q:1,...(it.c&&it.c.length?{c:it.c,off:[]}:{})});priceBillSave();priceBillPaint();const st=$('#price-sticky');if(st){st.classList.remove('bump');void st.offsetWidth;st.classList.add('bump')}}
function priceQty(id,q){const cur=PRICE.bill.find(x=>x.id===id);if(!cur)return;q=priceR2(Number(String(q).replace(',','.')));if(!(q>0)){PRICE.bill=PRICE.bill.filter(x=>x.id!==id)}else cur.q=Math.min(q,9999);priceBillSave();priceBillPaint()}

/* ---------- поиск ---------- */
function priceFind(items,q,group,limit){
  const words=String(q||'').toLowerCase().replace(/ё/g,'е').split(/\s+/).filter(Boolean);
  const out=[];for(const it of items||[]){if(group!=='all'&&it.g!==group)continue;if(words.length&&!words.every(w=>it.lc.includes(w)))continue;out.push(it);if(out.length>=limit+1)break}
  return out;
}
function priceGroups(items){const m=new Map();for(const it of items||[])m.set(it.g,(m.get(it.g)||0)+1);return[...m.entries()].sort((a,b)=>b[1]-a[1]).map(x=>x[0])}

/* ---------- отрисовка ---------- */
function priceHtml(){
  let h='<section class="price-head"><button class="dose-back" data-price-act="back">‹ '+(PRICE.offline?'К входу':'Назад')+'</button><h1>Счёт / смета</h1>';
  h+='<p class="hint">'+(PRICE.date?'Прайс Vetmanager от '+esc(ruDate(String(PRICE.date).slice(0,10))):'Прайс ещё не загружен')+(PRICE.offline?' · без интернета':'')+'. Цены как в Ветменеджере.</p></section>';
  if(PRICE.err)h+='<div class="chk bad"><i>!</i><div>'+esc(PRICE.err)+'</div></div>';
  if(!PRICE.items){h+='<div class="card"><p class="hint">'+(PRICE.err?'Прайс недоступен.':PRICE.syncing||!PRICE.offline?'Загружаем прайс…':'Прайс на устройстве не найден.')+'</p></div>';return h+'<div id="price-bill"></div>'}
  h+='<div class="card"><label class="f"><span>Найти услугу, комплекс или товар</span><input id="price-q" data-price-input="q" value="'+esc(PRICE.q)+'" placeholder="например: стерилизация кошки" autocomplete="off"></label>';
  h+='<div class="tiles price-groups"><button type="button" class="tile'+(PRICE.group==='all'?' on':'')+'" data-price-act="group" data-value="all">Все</button>'+
    priceGroups(PRICE.items).slice(0,14).map(g=>'<button type="button" class="tile'+(PRICE.group===g?' on':'')+'" data-price-act="group" data-value="'+esc(g)+'">'+esc(g)+'</button>').join('')+'</div>';
  h+='<div id="price-list"></div><div id="price-sticky" class="price-sticky"></div></div><div id="price-bill"></div>';
  return h;
}
function priceListHtml(){
  const rows=priceFind(PRICE.items,PRICE.q,PRICE.group,PRICE.limit),more=rows.length>PRICE.limit;
  if(!rows.length)return'<p class="hint">Ничего не найдено. Попробуйте другое слово.</p>';
  return rows.slice(0,PRICE.limit).map(it=>'<div class="person price-row"><div class="price-main"><b>'+esc(it.t)+'</b><br><small>'+esc(it.k==='c'?'Комплекс':it.g)+' · '+esc(it.u)+'</small>'+
    (it.c&&it.c.length?'<br><button type="button" class="linkbtn" data-price-act="open" data-id="'+esc(it.id)+'">'+(PRICE.open===it.id?'Скрыть состав':'Состав ('+it.c.length+')')+'</button>'+
      (PRICE.open===it.id?'<ul class="price-comp">'+it.c.map(c=>'<li>'+esc(c[0])+' — '+esc(String(c[1]))+' '+esc(c[2]||'')+'</li>').join('')+'</ul>':''):'')+
    '</div><div class="price-side"><b>'+money(it.p)+'</b><button type="button" class="btn small" data-price-act="add" data-id="'+esc(it.id)+'">+ В счёт</button></div></div>').join('')+
    (more?'<button type="button" class="btn sec small" data-price-act="more">Показать ещё</button>':'');
}
function priceBillHtml(){
  if(!PRICE.bill.length)return'<div class="card"><h2>Счёт</h2><p class="hint">Добавьте позиции кнопкой «+ В счёт».</p></div>';
  return '<div class="card"><div class="price-billhead"><h2>Счёт · '+PRICE.bill.length+' поз.</h2><button type="button" class="btn sec small" data-price-act="tosearch">↑ К поиску</button></div>'+PRICE.bill.map(x=>{const u=priceUnit(x);
    return '<div class="srow price-line"><span>'+esc(x.t)+'<br><small>'+money(u)+' × </small>'+
    '<span class="price-qtyrow"><button type="button" class="btn sec small" data-price-act="minus" data-id="'+esc(x.id)+'">−</button><input class="price-qty" data-price-input="qty" data-id="'+esc(x.id)+'" inputmode="decimal" value="'+esc(String(x.q))+'">'+
    '<button type="button" class="btn sec small" data-price-act="plus" data-id="'+esc(x.id)+'">+</button></span>'+
    (x.c&&x.c.length?'<br><button type="button" class="linkbtn" data-price-act="bopen" data-id="'+esc(x.id)+'">'+(PRICE.bopen===x.id?'Скрыть состав':'Состав комплекса'+(x.off&&x.off.length?' (убрано '+x.off.length+')':''))+'</button>'+
      (PRICE.bopen===x.id?'<ul class="price-comp">'+x.c.map((c,i)=>{const off=(x.off||[]).includes(i);return '<li'+(off?' class="off"':'')+'>'+(off?'<s>':'')+esc(c[0])+' — '+esc(String(c[1]))+' '+esc(c[2]||'')+(off?'</s>':'')+
        ' <button type="button" class="linkbtn" data-price-act="cpos" data-id="'+esc(x.id)+'" data-i="'+i+'"'+(c[3]==null&&!off?' disabled title="Нет цены позиции"':'')+'>'+(off?'вернуть':'убрать')+'</button></li>'}).join('')+'</ul>':''):'')+
    '</span><b>'+money(priceR2(u*x.q))+'</b></div>'}).join('')+
    '<label class="f price-disc"><span>Скидка на весь счёт, % (до '+PRICE_DISC_MAX+')</span><input data-price-input="disc" inputmode="decimal" value="'+(PRICE.disc?esc(String(PRICE.disc)):'')+'" placeholder="0"></label>'+
    (PRICE.disc?'<div class="srow"><span>Без скидки</span><b>'+money(priceSubtotal())+'</b></div><div class="srow"><span>Скидка '+esc(String(PRICE.disc))+'%</span><b>−'+money(priceDiscSum(PRICE.bill,PRICE.disc))+'</b></div>':'')+
    '<div class="sum big price-total"><span>Итого</span><b>'+money(priceBillTotal())+'</b></div>'+
    '<button type="button" class="btn sec small" data-price-act="print">Печать</button> <button type="button" class="btn sec small" data-price-act="copy">Скопировать счёт</button> <button type="button" class="btn sec small" data-price-act="clear">Очистить счёт</button></div>';
}
function priceBillLines(){return PRICE.bill.map((x,i)=>{const u=priceUnit(x);return{n:i+1,t:x.t+(x.off&&x.off.length?' (без: '+x.off.map(j=>x.c[j]&&x.c[j][0]).filter(Boolean).join(', ')+')':''),q:x.q,u,s:priceR2(u*x.q)}})}
function priceBillText(){return priceBillLines().map(l=>l.n+'. '+l.t+' — '+l.q+' × '+money(l.u)+' = '+money(l.s)).join('\n')+(PRICE.disc?'\nБез скидки: '+money(priceSubtotal())+'\nСкидка '+PRICE.disc+'%: −'+money(priceDiscSum(PRICE.bill,PRICE.disc)):'')+'\nИтого: '+money(priceBillTotal())}
function pricePrint(){
  const rows=priceBillLines().map(l=>'<tr><td>'+l.n+'</td><td>'+esc(l.t)+'</td><td>'+esc(String(l.q))+'</td><td>'+money(l.u)+'</td><td>'+money(l.s)+'</td></tr>').join('');
  const html='<!doctype html><meta charset="utf-8"><title>Смета ЕВРОВЕТ</title><style>body{font:14px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:6px;text-align:left}td:nth-child(n+3),th:nth-child(n+3){text-align:right}.t{font-size:18px;font-weight:700;text-align:right;margin-top:12px}</style>'+
    '<h2>Смета · ЕВРОВЕТ</h2><p>'+esc(new Date().toLocaleDateString('ru-RU'))+(PRICE.date?' · прайс от '+esc(ruDate(String(PRICE.date).slice(0,10))):'')+'</p><table><tr><th>№</th><th>Позиция</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr>'+rows+'</table>'+
    (PRICE.disc?'<p style="text-align:right">Без скидки: '+money(priceSubtotal())+'<br>Скидка '+esc(String(PRICE.disc))+'%: −'+money(priceDiscSum(PRICE.bill,PRICE.disc))+'</p>':'')+'<div class="t">Итого: '+money(priceBillTotal())+'</div><p style="color:#777">Предварительная смета. Окончательная сумма — по счёту клиники.</p>';
  const w=window.open('','_blank');if(!w){toast('Разрешите всплывающие окна для печати.',5000);return}
  w.document.open();w.document.write(html);w.document.close();w.focus();setTimeout(()=>{try{w.print()}catch(e){}},300);
}
function priceScrollTo(el){if(!el)return;const y=el.getBoundingClientRect().top+window.scrollY-90;window.scrollTo(0,Math.max(0,y))}
function priceListPaint(){const e=$('#price-list');if(e)e.innerHTML=priceListHtml()}
function priceStickyPaint(){const e=$('#price-sticky');if(!e)return;if(!PRICE.bill.length){e.innerHTML='';e.hidden=true;return}e.hidden=false;
  e.innerHTML='<button type="button" class="price-stickybtn" data-price-act="tobill"><span>Счёт · '+PRICE.bill.length+' поз.</span><b>'+money(priceBillTotal())+'</b><span class="go">Открыть ›</span></button>'}
function priceBillPaint(){const e=$('#price-bill');if(e)e.innerHTML=priceBillHtml();priceStickyPaint()}
function pricePaint(){if(S.view!=='price')return;priceListPaint();priceBillPaint()}

document.addEventListener('input',e=>{
  const k=e.target&&e.target.dataset&&e.target.dataset.priceInput;if(!k||S.view!=='price')return;
  if(k==='q'){PRICE.q=e.target.value;PRICE.limit=30;priceListPaint()}
});
document.addEventListener('change',e=>{
  const k=e.target&&e.target.dataset&&e.target.dataset.priceInput;if(!k||S.view!=='price')return;
  if(k==='qty')priceQty(e.target.dataset.id,e.target.value);
  else if(k==='disc'){const v=String(e.target.value).trim(),d=priceDiscOk(v);if(v!==''&&v!=='0'&&!d){toast('Скидка — от 0 до '+PRICE_DISC_MAX+'%.',4000)}PRICE.disc=d;priceBillSave();priceBillPaint()}
});
document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('[data-price-act]');if(!b)return;
  const a=b.dataset.priceAct,id=b.dataset.id;
  try{
    if(a==='open')priceOpen();
    else if(a==='offline-open')priceOfflineForm();
    else if(a==='offline-go')priceOfflineGo();
    else if(a==='back')priceLeave();
    else if(a==='group'){PRICE.group=b.dataset.value;PRICE.limit=30;document.querySelectorAll('[data-price-act="group"]').forEach(x=>x.classList.toggle('on',x.dataset.value===PRICE.group));priceListPaint()}
    else if(a==='more'){PRICE.limit+=30;priceListPaint()}
    else if(a==='open'){PRICE.open=PRICE.open===id?null:id;priceListPaint()}
    else if(a==='add')priceAdd(id);
    else if(a==='plus'){const x=PRICE.bill.find(y=>y.id===id);if(x)priceQty(id,x.q+1)}
    else if(a==='minus'){const x=PRICE.bill.find(y=>y.id===id);if(x)priceQty(id,x.q-1)}
    else if(a==='clear'){if(confirm('Очистить счёт?')){PRICE.bill=[];PRICE.disc=0;priceBillSave();priceBillPaint()}}
    else if(a==='tobill')priceScrollTo($('#price-bill'));
    else if(a==='tosearch'){const q=$('#price-q');if(q){priceScrollTo(q);try{q.focus({preventScroll:true});q.select()}catch(e){}}}
    else if(a==='bopen'){PRICE.bopen=PRICE.bopen===id?null:id;priceBillPaint()}
    else if(a==='cpos'){const x=PRICE.bill.find(y=>y.id===id),i=Number(b.dataset.i);if(x&&x.c&&x.c[i]){x.off=x.off||[];x.off=x.off.includes(i)?x.off.filter(j=>j!==i):x.off.concat(i);priceBillSave();priceBillPaint()}}
    else if(a==='print')pricePrint();
    else if(a==='copy'){const t=priceBillText();(navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>toast('Счёт скопирован')).catch(()=>toast('Не удалось скопировать',4000))}
  }catch(err){toast('Ошибка в счёте. Остальное приложение работает.',5000)}
});

/* кнопка «без интернета» на экране входа — только если на устройстве есть прайс */
try{priceHasOffline().then(v=>{PRICE.hasOffline=v;if(v&&typeof S!=='undefined'&&S.view==='login')render()}).catch(()=>{})}catch(e){}
