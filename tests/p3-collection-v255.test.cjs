// 2.0.55 П-3 «Инкассация одной кнопкой»: клиент по контракту Штаба (RPC.md, письмо №4731).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),rd=f=>fs.readFileSync(path.join(root,f),'utf8');
const rep=rd('scripts/report.js'),p3src=rd('scripts/p3.js'),view=rd('scripts/view.js'),home=rd('scripts/home.js');
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i,'кусок '+a);return s.slice(i,j)};
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++;console.log('PASS '+m)};
const chunk=cut(rep,'const MR_EXPENSE=','function updateTransitCheck(){')+cut(rep,'function buildData(calc){','/* ====== Отправка');
function ctx(o={}){
  const c={console,CFG:{tol:0.5,appVer:'2.0.55'},saved:0,toasts:[],calls:[],ov:'',
    N:v=>Number(String(v??'').replace(',','.'))||0,num:v=>{const t=String(v??'').trim();return t===''?null:Number(t.replace(',','.').replace(/\s/g,''))},
    r2:x=>Math.round(x*100)/100,money:x=>String(Math.round(x*100)/100)+' ₽',esc:s=>String(s),ruDate:d=>d,uid:(()=>{let k=0;return()=>'uid-'+(++k)+'-xxxxxxxx'})(),
    isRet:a=>a==='Возврат клиника'||a==='Возврат аптека',aNm:x=>x,isHead:()=>!!o.head,canReport:()=>true,brTitle:x=>x,omskToday:()=>'2026-12-28',BRANCHES:[{id:'marksa',title:'Маркса'}],
    LS:(()=>{const m={};return{get:(k,d)=>k in m?JSON.parse(m[k]):d,set:(k,v)=>{m[k]=JSON.stringify(v)},del:k=>{delete m[k]},m}})(),
    navigator:{onLine:true},document:{querySelectorAll:()=>[]},$:()=>null,
    fieldError:(s,m)=>{c.ferr=m},toast:m=>{c.toasts.push(m)},overlay:h=>{c.ov=h},closeOv:()=>{c.ov=''},confirm:()=>true,
    loadTransit:async()=>{c.reloads=(c.reloads||0)+1},loadMr:()=>{},
    S:{token:'tok',person:{id:7},branch:'marksa',date:'2026-12-28',view:'form',nosub:false,roHead:false,headFix:false,subAdmin:false,ctxOffline:false,draftTs:('draftTs' in o)?o.draftTs:1,
      ctx:{articles:[{title:'Инкассация МР'},{title:'Расходники'}],current:o.current||null,admins:[],doctors:[],assistants:[],prev:null},
      transit:{p3:o.p3!==false,branch:'marksa',date:'2026-12-28',items:[],head_safe:true},form:{expenses:o.expenses||[]}},
    rpc:o.rpc||(async()=>{throw{http:404}})};
  c.saveDraftNow=()=>{c.saved++};
  vm.createContext(c);vm.runInContext(chunk+'\n'+p3src+'\n;this.P3=P3;',c);
  if(o.items)c.P3.day={token:'tok',branch:'marksa',date:'2026-12-28',items:o.items,total:o.items.reduce((s,t)=>s+t.amount,0)};
  if(o.srv!==undefined)c.P3.srv=o.srv;
  return c;
}
const T=(id,amount,source='admin',status=source==='admin'?'awaiting_head':'awaiting_admin',x={})=>Object.assign({id,transfer_id:id,branch:'marksa',date:'2026-12-28',source,amount,status,created_at:'2026-12-28T05:00:00Z',can_confirm:source==='head'&&status==='awaiting_admin'},x);

/* 1. строки «Инкассация МР» по передачам */
let c=ctx({items:[T(11,50000),T(12,30000)],expenses:[{article:'Расходники',amount:'500',comment:'',method:'cash'}]});
c.vm=vm.runInContext('fillPickupInReport()',c);
let e=c.S.form.expenses;
ok(e.length===3&&e[0].transfer_id===11&&e[0].amount==='50000'&&e[1].transfer_id===12&&e[2].article==='Расходники'&&c.saved===1,'И9: две передачи 50 000 + 30 000 — две строки по номерам, прочие расходы на месте');
vm.runInContext('fillPickupInReport()',c);
ok(c.S.form.expenses.length===3&&c.saved===1,'повторная загрузка не дублирует и не пересохраняет');
c=ctx({items:[T(21,105000,'head')],expenses:[]});vm.runInContext('fillPickupInReport()',c);e=c.S.form.expenses;
ok(e.length===1&&e[0].head_pickup===true&&e[0].comment==='забрал Михаил'&&e[0].transfer_id===21,'И3: «Забрал» руководителя — строка head_pickup с номером');
c=ctx({items:[T(31,105000)],expenses:[{article:'Инкассация МР',amount:'105000',comment:'',method:'cash'}]});vm.runInContext('fillPickupInReport()',c);e=c.S.form.expenses;
ok(e.length===1&&e[0].transfer_id===31,'ручная суммарная строка на верную сумму превращена в строку по номеру');
c=ctx({items:[T(31,105000)],expenses:[{article:'Инкассация МР',amount:'100000',comment:'',method:'cash'}]});vm.runInContext('fillPickupInReport()',c);e=c.S.form.expenses;
ok(e.length===2&&e.filter(x=>x.transfer_id==null).length===1,'ручная строка на другую сумму остаётся — её покажет проверка');
let errs=vm.runInContext('p3FormErrors()',c);
ok(errs.length===1&&errs[0][0]==='expenses.1.amount'&&/Отдал инкассацию/.test(errs[0][1]),'ручная «Инкассация МР» в день П-3 — ошибка у строки');
c=ctx({items:[T(41,80000)],expenses:[{article:'Инкассация МР',amount:'105000',comment:'',method:'cash',transfer_id:40}]});vm.runInContext('fillPickupInReport()',c);e=c.S.form.expenses;
ok(e.length===1&&e[0].transfer_id===41&&e[0].amount==='80000','исправленная передача: старая строка заменена новой');
c=ctx({items:[],expenses:[{article:'Инкассация МР',amount:'',comment:'',method:'cash'},{article:'Инкассация МР',amount:'5',comment:'',method:'cash',head_pickup:true}]});vm.runInContext('fillPickupInReport()',c);
ok(c.S.form.expenses.length===0,'пустая и прежняя автострока без номера убраны');
c=ctx({items:[T(51,1000)],expenses:[],current:{id:1},draftTs:null});vm.runInContext('fillPickupInReport()',c);
ok(c.S.form.expenses.length===0&&c.saved===0,'сданный отчёт без правки не трогаем');
c=ctx({items:[T(51,1000)],expenses:[],p3:false});c.S.transit.items=[{branch:'marksa',date:'2026-12-28',source:'admin',status:'pending',amount:1000,recipient:'Михаил'}];vm.runInContext('fillPickupInReport()',c);
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].transfer_id==null,'день не П-3 — прежний путь 2.0.54');
c=ctx({items:[T(51,1000)],expenses:[],srv:false});
ok(vm.runInContext('p3DayHere()',c)===null,'сервер П-3 отвечает 404 — режим П-3 выключен');
c=ctx({items:[T(51,1000)],expenses:[]});
ok(vm.runInContext('fillAdminHandoffInReport()',c)===true&&c.S.form.expenses.length===0,'в день П-3 прежняя автострока 2.0.48 не ставится');

/* 2. отправка отчёта: номер передачи уходит на сервер */
c=ctx({items:[T(61,105000)],expenses:[]});vm.runInContext('fillPickupInReport()',c);
Object.assign(c.S.form,{admins:{},doctors:{},others:[],assistants:{},total:'',cash:'',cashless:'',ph_val:'',ph_cash:'',ph_cashless:'',open:'',close:'',note:'',debt:'',debt_comment:'',repaid:'',adv_cash:'',adv_cashless:'',adv_out:'',comp:'',cert:'',nc_comment:'',diff_reason:''});
const data=vm.runInContext('buildData({checks:[],expected:0})',c);
ok(data.cashbox.expenses[0].transfer_id===61&&data.cashbox.expenses[0].method==='cash'&&data.cashbox.expenses[0].amount===105000,'buildData: строка с transfer_id, method=cash');
ok(/head_pickup:true\}:\{\}\),\.\.\.\(e\.transfer_id!=null\?\{transfer_id:Number\(e\.transfer_id\)\}/.test(rep),'formFromReport сохраняет transfer_id при правке');
ok(/collection_mismatch:1/.test(rep)&&/case'collection_mismatch':return\(res\.message/.test(rep)&&/P3\.mismatch=String\(res\.message/.test(rep),'collection_mismatch: назад в форму, message у расходов, черновик цел');
ok(/transfer_id==null\)\{S\.form\.expenses\.splice/.test(view),'строку передачи нельзя удалить');

/* 3. «Отдал» / «Забрал»: вызовы и выбор «те же деньги?» */
(async()=>{
  const sent=[];
  c=ctx({items:[],rpc:async(fn,a)=>{sent.push([fn,JSON.parse(JSON.stringify(a))]);return{ok:true,transfer_id:70,id:70,status:'awaiting_head',amount:a.p_amount,branch:a.p_branch,date:a.p_date}}});
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:105000})',c);
  ok(sent[0][0]==='ev_collection_start'&&sent[0][1].p_amount===105000&&sent[0][1].p_date==='2026-12-28'&&sent[0][1].p_uid.length>=8&&!('p_choice' in sent[0][1]),'И1: «Отдал» → ev_collection_start с датой, суммой и UID');
  ok(c.LS.get('ev_p3_pending')===undefined&&c.reloads===1,'после ответа сохранённый запрос удалён, список перечитан');
  // обрыв связи: запрос сохранён, повтор тем же UID
  let fail=true;const uids=[];
  c=ctx({items:[],rpc:async(fn,a)=>{uids.push(a.p_uid);if(fail)throw{net:true};return{ok:true,duplicate:true,amount:a.p_amount}}});
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:500})',c);
  ok(c.LS.get('ev_p3_pending')&&c.LS.get('ev_p3_pending').args.p_uid===uids[0]&&!('p_token' in c.LS.get('ev_p3_pending').args),'нет связи: запрос с UID сохранён на устройстве (без токена)');
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:500})',c);
  ok(uids[1]===uids[0],'повторное нажатие с теми же данными — тот же UID');
  fail=false;await vm.runInContext('p3Replay()',c);
  ok(uids[2]===uids[0]&&c.LS.get('ev_p3_pending')===undefined,'фоновый повтор тем же UID, затем запрос удалён');
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:700})',c);
  ok(uids[3]!==uids[0],'другая сумма — новый UID');
  // руководитель: есть неподтверждённая передача администратора
  const hs=[];
  c=ctx({head:true,items:[],rpc:async(fn,a)=>{hs.push([fn,JSON.parse(JSON.stringify(a))]);
    if(fn==='ev_collection_open')return{ok:true,items:[],debt:0};
    if(!a.p_choice)return{ok:false,error:'choose_transfer',candidate_ids:[81,82],candidates:[T(81,105000,'admin','awaiting_head',{author:'Анна'}),T(82,2000,'head')]};
    return{ok:true,status:'confirmed',amount:105000,branch:'marksa',date:'2026-12-28'}}});
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:105000})',c);
  ok(/Это те 105000 ₽, что отдала marksa \(Анна\)/.test(c.ov)&&/data-act="p3same" data-id="81"/.test(c.ov)&&!/data-id="82"/.test(c.ov),'И4: вопрос «Это те X ₽, что отдала <филиал>?» — только встречная запись, со временем');
  await vm.runInContext('p3ChooseGo("same","81")',c);
  const s1=hs.find(x=>x[1].p_choice==='same');
  ok(s1&&s1[1].p_transfer_id===81&&!('p_known_ids' in s1[1])&&s1[1].p_uid!==hs[0][1].p_uid,'«Да» → p_choice=same + p_transfer_id, новое решение — новый UID');
  hs.length=0;
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:105000})',c);
  await vm.runInContext('p3ChooseGo("diff")',c);
  const d1=hs.find(x=>x[1].p_choice==='different');
  ok(d1&&JSON.stringify(d1[1].p_known_ids)==='[81,82]'&&!('p_transfer_id' in d1[1]),'«Нет, другие» → different + полный candidate_ids в том же порядке');
  c=ctx({head:true,items:[]});
  c.p3Choose({branch:"marksa",date:"2026-12-28",amount:100000},{error:"choose_transfer",candidate_ids:[81],candidates:[T(81,105000)]});
  ok(/data-act="p3samewrong"/.test(c.ov)&&!/data-act="p3same"/.test(c.ov),'сумма другая — автоматически не выбираем, предлагаем «не та сумма»');
  c=ctx({items:[]});
  c.p3Choose({branch:"marksa",date:"2026-12-28",amount:5000},{error:"choose_transfer",candidate_ids:[91],candidates:[T(91,5000)]});
  ok(!/p3same/.test(c.ov)&&/ещё одна передача/.test(c.ov),'администратор жмёт повторно: своя запись не «та же», только «ещё одна»');
  // 404: сервер П-3 не выпущен — руководитель уходит прежним путём
  c=ctx({head:true,items:[]});let legacy=0;c.doTransit=async s=>{legacy++;ok(s==='head','без сервера П-3 — прежний ev_collection_pickup')};
  await vm.runInContext('p3Start({branch:"marksa",date:"2026-12-28",amount:100})',c);
  ok(legacy===1&&c.P3.srv===false&&c.LS.get('ev_p3_pending')===undefined,'404 → P3.srv=false, сохранённый запрос убран');

  /* 4. плитка руководителя */
  c=ctx({head:true});
  let st=vm.runInContext('p3TileState',c)([T(1,105000,'admin','awaiting_head',{debt:105000,color:'yellow'}),T(2,1500,'head','awaiting_admin',{debt:0,color:'normal'})]);
  ok(st.n===2&&st.x===106500&&st.color==='yellow','плитка: N и X ₽, жёлтая после 24 ч');
  c.P3.open={token:'tok',items:[T(1,105000,'admin','awaiting_head',{debt:105000,color:'red',alert:'Возможна недостача'})]};
  let tile=vm.runInContext('p3TileHtml()',c);
  ok(/Инкассация — подтвердите: 1 \/ 105000 ₽/.test(tile)&&/p3-red/.test(tile)&&/Возможна недостача/.test(tile),'48 ч: красная, мигает, «Возможна недостача»');
  c.P3.open={token:'tok',items:[]};
  ok(vm.runInContext('p3TileHtml()',c)==='','нечего подтверждать — плитки нет');
  c.P3.open={token:'tok',items:[T(1,105000,'admin','awaiting_head',{debt:105000,color:'normal'}),T(3,37250.5,'admin','shortage',{debt:25250.5,actual:12000,color:'normal'})]};
  vm.runInContext('p3ListOpen()',c);
  ok(/data-k="received"/.test(c.ov)&&/data-k="not_received"/.test(c.ov)&&/p3wrongform/.test(c.ov)&&/data-k="found_safe"/.test(c.ov)&&/data-k="found_branch"/.test(c.ov)&&/p3offform/.test(c.ov)&&!/withhold|удерж[а-я]* из зарплаты есть/i.test(c.ov),'список: Получил / Не получал / Не та сумма; для долга — Нашлись ×2 и Списать; удержаний нет');
  c=ctx({head:true,rpc:async()=>({ok:false,error:'forbidden'})});
  await vm.runInContext('p3LoadOpen(true)',c);
  ok(c.P3.open===null&&vm.runInContext('p3TileHtml()',c)==='','наблюдатель (forbidden) — плитки нет');
  c=ctx({head:true,rpc:async()=>{throw{http:404}}});
  await vm.runInContext('p3LoadOpen(true)',c);
  ok(c.P3.srv===false,'ev_collection_open 404 — как 2.0.54');
  // действия по номеру
  const acts=[];
  c=ctx({head:true,rpc:async(fn,a)=>{acts.push([fn,a]);return fn==='ev_collection_open'?{ok:true,items:[]}:{ok:true,status:'shortage',amount:105000,actual:0}}});
  c.P3.open={token:'tok',items:[T(5,105000,'admin','shortage',{debt:105000})]};
  c.$=s=>s==='#p3or'?{value:'нашли ошибку в подсчёте'}:null;
  await vm.runInContext('p3OffGo("5")',c);
  ok(acts[0][0]==='ev_collection_act'&&acts[0][1].p_action==='write_off'&&acts[0][1].p_reason==='нашли ошибку в подсчёте'&&acts[0][1].p_transfer_id===5,'«Списать» → write_off с причиной');
  c.$=s=>s==='#p3or'?{value:'abc'}:null;c.ferr=null;await vm.runInContext('p3OffGo("5")',c);
  ok(/5 до 300/.test(c.ferr)&&acts.length<=2,'причина короче 5 знаков не уходит');
  c.$=s=>s==='#p3wa'?{value:'0'}:null;c.ferr=null;await vm.runInContext('p3WrongGo("5")',c);
  ok(c.ferr&&!acts.some(x=>x[1].p_action==='wrong_amount'),'«Не та сумма»: ноль не отправляется');
  // администратор подтверждает запись руководителя
  const ad=[];c=ctx({rpc:async(fn,a)=>{ad.push([fn,a]);return{ok:true,status:'confirmed'}}});
  await vm.runInContext('p3Act("21","confirm")',c);
  ok(ad[0][1].p_action==='confirm'&&ad[0][1].p_amount===null,'администратор: «Подтверждаю» → confirm без суммы');
  c.P3.wait={token:'tok',branch:'marksa',items:[T(22,3000,'head','awaiting_admin',{date:'2026-12-27'})]};
  ok(/Михаил забрал 3000 ₽/.test(vm.runInContext('p3WaitHtml()',c))&&/p3confirm/.test(vm.runInContext('p3WaitHtml()',c)),'администратор видит «Михаил забрал X ₽ — Подтверждаю»');
  ok(!/ev_mr_decide/.test(p3src),'для новых передач ev_mr_decide не вызывается');

  /* 5. выпуск */
  ok(/appVer:'2\.0\.5[5-9]'/.test(rd('scripts/common.js'))&&/content="2\.0\.5[5-9]"/.test(rd('index.html'))&&/const BUILD='2\.0\.5[5-9]'/.test(rd('sw.js')),'версия 2.0.55 в трёх местах');
  ok(/const V='ev2-shell-6[4-9]'/.test(rd('sw.js'))&&/"scripts\/p3\.js"/.test(rd('sw.js'))&&/scripts\/p3\.js\?v=2\.0\.5[5-9]/.test(rd('index.html')),'sw ev2-shell-64, p3.js в офлайн-копии и на странице');
  ok(rd('index.html').indexOf('scripts/p3.js')<rd('index.html').indexOf('scripts/view.js'),'p3.js загружается до view.js');
  ok(/p3box/.test(home)&&/p3LoadOpen/.test(home),'плитка на главной руководителя');
  console.log('ALL PASS '+n);
})().catch(e=>{console.error(e);process.exit(1)});
// после ревью: статусы плашки, только 404 выключает П-3, предупреждение о двойном списании
{const c=ctx({items:[T(1,500,'admin','answered'),T(2,700,'admin','shortage')]});
 const h1=c.p3LineHtml({transfer_id:1,amount:'500'}),h2=c.p3LineHtml({transfer_id:2,amount:'700'});
 assert.ok(/руководитель ответил/.test(h1)&&!/подтверждено/.test(h1)&&/недостача/.test(h2)&&/chk bad/.test(h2),'answered/shortage не выдаются за «подтверждено»');
 c.p3Http({http:400});assert.ok(c.P3.srv!==false,'HTTP 400 не выключает П-3');c.p3Http({http:404});assert.ok(c.P3.srv===false,'404 выключает П-3');
 const d=ctx({items:[]});d.p3Choose({branch:'marksa',date:'2026-12-28',amount:1600},{error:'choose_transfer',candidate_ids:[3],candidates:[T(3,1500,'head')]});
 assert.ok(/уйдут из кассы дважды/.test(d.ov),'админ: встречная запись с другой суммой — предупреждение');
 console.log('PASS review-fixes 4');}
