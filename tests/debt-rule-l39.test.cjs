// L39: «Клиника общая» = все счета дня как в Vetmanager (с долгом); нал+безнал = общая − не оплачено + погасили прошлый долг (± аванс).
// Запуск (нужен node и playwright-core):
//   EVROVET_PLAYWRIGHT_MODULE=<путь>/playwright-core node tests/debt-rule-l39.test.cjs
// Сервер базы ПОДСТАВНОЙ (page.route на /rest/v1/rpc/**), люди вымышленные, PIN поддельный. Любой другой внешний запрос обрывается.
// OUT=<папка> — куда сложить снимки (по умолчанию не снимаем).
const fs=require('fs'),http=require('http'),path=require('path');
const pw=require(process.env.EVROVET_PLAYWRIGHT_MODULE||'playwright-core');
const root=path.resolve(__dirname,'..'),OUT=process.env.OUT||'';
if(OUT)fs.mkdirSync(OUT,{recursive:true});
const DAY='2026-11-24';
const PEOPLE={916:'Фролова Т.С.',904:'Орлов И.П.',911:'Семёнова А.Р.',934:'Лесникова А.О.'};
const FULL={934:'Лесникова Анна Олеговна'};
const ADMIN={id:916,full_name:'Фролова Тамара Сергеевна',short_name:'Фролова Т.С.',admin:true,roles:['admin']};
const BR=[{id:'marksa',title:'Маркса, 45'},{id:'70let',title:'70 лет Октября, 20'},{id:'pereleta',title:'Перелёта, 19'}];
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json','.webmanifest':'application/manifest+json'};
const server=http.createServer((q,s)=>{const rel=decodeURIComponent(q.url.split('?')[0]).replace(/^\/+/,'')||'index.html';const f=path.resolve(root,rel);
  if(!f.startsWith(root+path.sep)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){s.writeHead(404).end();return}
  s.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(s)});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const res=[];const ok=(c,m)=>{res.push([!!c,m]);console.log((c?'PASS ':'FAIL ')+m)};

/* ---- подставная база ---- */
function makeDb(){
  return{reports:[],calls:{},mode:'online',lostOnce:false,
    shifts:[{date:DAY,branch:'70let',slot:'admin',name:PEOPLE[916],full:ADMIN.full_name},{date:DAY,branch:'70let',slot:'doctor',name:PEOPLE[904],full:'Орлов Илья Петрович'},
            {date:DAY,branch:'70let',slot:'assistant',name:'Семёнова',full:'Семёнова'} /* строка без сопоставления: только фамилия */,{date:DAY,branch:'marksa',slot:'assistant',name:PEOPLE[934],full:FULL[934]}]};
}
const ids=d=>[].concat(d.admins||[],d.doctors||[],d.assistants||[]).map(x=>String(x.id));
function latestOther(db,branch,date){const m=new Map();db.reports.filter(r=>r.date===date&&r.branch!==branch).forEach(r=>{const p=m.get(r.branch);if(!p||p.version<r.version)m.set(r.branch,r)});return[...m.values()]}
function rpc(db,name,a){
  db.calls[name]=(db.calls[name]||0)+1;
  switch(name){
    case'ev_login_number':return{ok:true,token:'qa-token',person:ADMIN};
    case'ev_select_branch':return{ok:true,date:DAY};
    case'ev_context':{const cur=db.reports.filter(r=>r.branch===a.p_branch&&r.date===a.p_date).sort((x,y)=>y.version-x.version)[0];
      return{ok:true,branches:BR,admins:[{id:916,name:PEOPLE[916]}],doctors:[{id:904,name:PEOPLE[904],vm_id:104}],
        assistants:[{id:911,role:'assistant_clinical',name:PEOPLE[911]},{id:934,role:'assistant_clinical',name:PEOPLE[934]}],
        prev:null,current:cur?{version:cur.version,data:cur.data,submitted_at:'2026-11-24T14:00:00Z',by:PEOPLE[916]}:null,articles:['Хозтовары','Другое','Инкассация МР','Возврат клиника','Возврат аптека']}}
    case'ev_whos_where':return{ok:true,shifts:db.shifts.filter(s=>s.date>=a.p_from&&s.date<=a.p_to)};
    case'ev_cash_handover_context':return{ok:true,mode:'off'};
    case'ev_submit':{
      if(db.forbid)return{ok:false,error:'forbidden'};
      const mine=new Set(ids(a.p_data||{}));
      const clash=latestOther(db,a.p_branch,a.p_date).flatMap(r=>ids(r.data).filter(x=>mine.has(x)));
      if(clash.length)return{ok:false,error:'person_two_branches',people:[...new Set(clash)].map(x=>PEOPLE[x])};
      const dup=db.reports.find(r=>r.uid===a.p_client_uid);if(dup)return{ok:true,duplicate:true,report_id:dup.id,version:dup.version};
      const v=db.reports.filter(r=>r.branch===a.p_branch&&r.date===a.p_date).length+1;
      if(v>1&&String(a.p_reason||'').trim().length<3)return{ok:false,error:'reason_required',version:v};
      const r={id:db.reports.length+1,branch:a.p_branch,date:a.p_date,version:v,data:a.p_data,uid:a.p_client_uid,reason:a.p_reason};db.reports.push(r);
      return{ok:true,version:v,report_id:r.id};
    }
    case'ev_report_conflicts':{
      if(db.noL34)return{__http:404};
      const want=new Set((a.p_ids||[]).map(String));const out=[];
      latestOther(db,a.p_branch,a.p_date).forEach(r=>ids(r.data).filter(x=>want.has(x)).forEach(x=>out.push({id:Number(x),name:FULL[x]||PEOPLE[x],branch:r.branch,branch_title:(BR.find(b=>b.id===r.branch)||{}).title})));
      return{ok:true,people:out};
    }
    case'ev_flags_overview':return{ok:true,flags:[],coverage:[]};
    default:return{ok:true,rows:[],items:[],flags:[],shifts:[]};
  }
}

async function session(browser,db,url){
  const ctx=await browser.newContext({viewport:{width:375,height:812},deviceScaleFactor:2,serviceWorkers:'block'});
  const page=await ctx.newPage();const errs=[];page.on('pageerror',e=>errs.push(e.message));
  const escaped=[];
  await ctx.route('**/*',async route=>{
    const u=route.request().url();
    if(u.startsWith(url))return route.continue();
    if(!/\/rest\/v1\/rpc\//.test(u)){escaped.push(u);return route.abort()} // наружу ничего не уходит
    const name=u.split('/').pop().split('?')[0];let a={};try{a=JSON.parse(route.request().postData()||'{}')}catch(e){}
    if(name==='ev_submit'&&db.mode==='offline'){db.calls.ev_submit_offline=(db.calls.ev_submit_offline||0)+1;return route.abort('internetdisconnected')}
    const body=rpc(db,name,a);
    if(name==='ev_submit'&&db.lostOnce&&body.ok){db.lostOnce=false;return route.abort('connectionreset')} // ответ потерян: отчёт записан, клиент не знает
    if(body&&body.__http)return route.fulfill({status:body.__http,contentType:'application/json',body:'{}'});
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto(url,{waitUntil:'domcontentloaded'});await wait(300);
  await page.evaluate(()=>{try{localStorage.clear()}catch(e){}});
  await page.locator('[data-act="loginstart"]').click();
  for(const n of '123123456')await page.locator(`[data-act="logindigit"][data-n="${n}"]`).click();
  await wait(800);
  return{page,ctx,errs,escaped};
}
const FORM=(extra)=>Object.assign({admins:{916:{left:'',came:''}},doctors:{904:{val:'1000'}},others:[],total:'1000',cash:'600',cashless:'400',ph_val:'100',ph_cash:'100',ph_cashless:'0',
  open:'0',expenses:[],close:'700',assistants:{'assistant_clinical:911':{fn:2,fx:1,left:'',came:''}},no_assistant:false,note:'тест L34',adv_cash:'',adv_cashless:'',adv_out:'',comp:'',cert:'',nc_comment:'',debt:'',debt_comment:'',repaid:'',diff_reason:'',corr_reason:''},extra||{});
async function openForm(page,branch,form){
  await page.evaluate(async([b,f])=>{S.date='2026-11-24';S.dateManual=true;await openBranch(b);Object.assign(S.form,f);saveDraftNow();render()},[branch,form]);
  await wait(400);
}
const shot=async(page,name)=>{if(!OUT)return;await wait(500);await page.screenshot({path:path.join(OUT,name+'.png')})};
const st=page=>page.evaluate(()=>({view:S.view,q:S.queue.length,done:S.done&&{sent:S.done.sent,rej:S.done.rejected&&S.done.rejected.text},form:S.form&&JSON.parse(JSON.stringify(S.form)),ov:document.getElementById('ovwrap').innerText}));

const pay=page=>page.evaluate(()=>{const c=compute().checks.find(x=>x.id==='pay');return{ready:c.ready,ok:c.ok,diff:c.diff,label:c.label,detail:c.detail}});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}/`;
  const browser=await pw.chromium.launch({headless:true});
  const db=makeDb();db.shifts=[];
  const{page,errs,escaped}=await session(browser,db,url);
  const base={doctors:{},others:[{title:'Счета дня',val:'60099.75'}],ph_val:'',ph_cash:'',ph_cashless:'',open:'0',close:'9604.5',expenses:[]};
  /* 1. Маркса 29.11 v6: total 60 099,75 (с долгом), нал 9 604,5, безнал 46 885,25, долг 3 610 → зелёная */
  await page.evaluate(()=>{S.date='2026-11-29'});
  await openForm(page,'70let',Object.assign({},base,{total:'60099.75',cash:'9604.5',cashless:'46885.25',debt:'3610',repaid:''}));
  await page.evaluate(()=>{S.date='2026-11-29';render()});
  let p=await pay(page);
  ok(p.ready&&p.ok&&Math.abs(p.diff)<0.01,'29.11 v6: total 60 099,75 с долгом 3 610, нал+безнал 56 489,75 → проверка зелёная');
  ok(/Клиника общая − не оплачено за день \+ погасили прошлый долг/.test(p.label),'подпись проверки: «Нал + безнал = Клиника общая − не оплачено за день + погасили прошлый долг»');
  const txt=await page.evaluate(()=>{const v=validate();return summaryText(Object.assign(buildData(v.calc),{date:S.date}))});
  ok(/Клиника общая: 60\s099,75 \(все счета, в т\.ч\. не оплачено 3\s610\)/.test(txt),'текст для копирования: «Клиника общая … (все счета, в т.ч. не оплачено …)»');
  const sum=await page.evaluate(()=>{updateChecks&&updateChecks();const e=document.getElementById('money-status');return e?e.innerText:''});
  ok(/Работы сегодня на 60\s099,75 ₽\. Не оплачено клиентами: 3\s610 ₽\. Денег пришло 56\s489,75 ₽\..*Сходится/.test(sum),'сводка: «Работы на 60 099,75. Не оплачено 3 610. Денег пришло 56 489,75. Сходится»');
  /* 2. те же счета + погасили прошлый долг 1 000 (нал +1 000) → зелёная */
  await page.evaluate(()=>{S.form.cash='10604.5';S.form.close='10604.5';S.form.repaid='1000';render()});
  p=await pay(page);
  ok(p.ready&&p.ok,'погашение прошлого долга 1 000: нал +1 000 → проверка зелёная');
  /* 3. неверно: долг не вписан → красная, разница −3 610 */
  await page.evaluate(()=>{S.form.cash='9604.5';S.form.repaid='';S.form.debt='';render()});
  p=await pay(page);
  ok(p.ready&&!p.ok&&Math.abs(p.diff+3610)<0.01,'долг не вписан → красная, не хватает 3 610');
  /* 4. до 29.11 — прежнее правило (долг не входил в общую): total 56 489,75 + долг 3 610 → зелёная */
  await page.evaluate(()=>{S.date='2026-11-20';Object.assign(S.form,{total:'56489.75',cash:'9604.5',cashless:'46885.25',debt:'3610',repaid:''});render()});
  p=await pay(page);
  ok(p.ready&&p.ok&&!/не оплачено за день/.test(p.label),'до 29.11 — прежнее правило, старые отчёты не краснеют');
  /* снимок блока «Долги клиентов» и подсказки, 375 px */
  await page.evaluate(()=>{S.date='2026-11-29';Object.assign(S.form,{total:'60099.75',cash:'9604.5',cashless:'46885.25',debt:'3610',repaid:''});render();const e=document.querySelector('.k-debt');if(e)e.scrollIntoView({block:'center'})});
  if(OUT){await wait(400);await page.locator('.k-debt').screenshot({path:path.join(OUT,'l39-dolgi-blok.png')})}
  await page.locator('.k-debt [data-act="hint"]').click();await wait(400);
  const hint=await page.evaluate(()=>(document.getElementById('ovwrap')||{}).innerText||'');
  ok(/сумма всех счетов за день, как в Ветменеджере, вместе с долгом/.test(hint)&&/они уже в нале или безнале, а в «Клиника общая» их не добавляйте/.test(hint),'подсказка «Долги клиентов» — новыми словами');
  await shot(page,'l39-dolgi-podskazka');
  ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),'375 px без прокрутки');
  ok(errs.length===0,'ошибок JS нет'+(errs.length?': '+errs.join('; '):''));ok(escaped.length===0,'наружу запросов нет');
  await browser.close();server.close();
  const fail=res.filter(x=>!x[0]).length;
  console.log((fail?'FAIL':'PASS')+' '+(res.length-fail)+'/'+res.length);
  process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(1)});
