'use strict';
/* 2.0.55 П-3 «Инкассация одной кнопкой» (сервер Штаба, письмо №4731, RPC.md 28.12.2026).
   Решения Михаила 28.12: передача = одно действие отдающего + одно подтверждение получающего; до подтверждения сумма — долг филиала;
   смену не блокируем; 24 ч жёлтый, 48 ч красный; удержаний нет; «Нашлись» двумя вариантами; при «Забрал», когда передача уже есть, — «те же деньги?».
   Совместимость: пока сервер П-3 не выпущен, новые функции отвечают 404 — тогда всё работает как 2.0.54 (P3.srv=false).
   День П-3 определяет сервер: флаг p3 в ev_collection_transit_list. Старые дни остаются в прежнем порядке. */
const P3={srv:null,day:null,wait:null,open:null,openAt:0,openBusy:false,busy:false,mismatch:null,req:null,replaying:false};
const P3_PEND='ev_p3_pending';
const P3_ERR={session:'Сессия закончилась. Войдите заново.',forbidden:'Нет доступа к этому филиалу или дате.',amount:'Сумма — от 0,01 до 5 000 000 ₽, не больше двух знаков после запятой.',
  input:'Проверьте данные и повторите.',date:'Эту дату уже нельзя записать.',report_submitted:'Отчёт за этот день уже сдан — новую передачу записать нельзя.',
  archive:'Этот день ведётся в прежнем порядке.',state_changed:'Запись уже изменилась. Список обновлён — проверьте ещё раз.',uid_conflict:'Запрос устарел. Список обновлён — повторите действие.',
  upgrade:'Обновите приложение: закройте его полностью и откройте снова.',not_found:'Запись не найдена. Список обновлён.',reason:'Напишите причину: от 5 до 300 знаков.',
  same_amount:'Сумма совпадает с записанной — выберите «Получил».',wrong_amount_required:'Сумма отличается от записанной. Выберите «Не та сумма».'};
const p3Err=r=>(r&&r.error&&P3_ERR[r.error])||(r&&r.message)||'Не удалось: '+((r&&r.error)||'ошибка');
const p3Money=v=>money(Number(v)||0);
const p3Hm=t=>{if(!t)return '';try{return new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Omsk',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(t))}catch(e){return ''}};
const p3Br=id=>typeof brTitle==='function'?brTitle(id):id;
/* 404 и другие HTTP-ответы без JSON: сервера П-3 нет — работаем как 2.0.54 */
function p3Http(e){if(e&&e.http===404&&!e.net){P3.srv=false;return true}return false}
/* один UID на одно решение человека: те же аргументы — тот же UID (повтор после обрыва связи не задвоит), другие — новый */
function p3Uid(fn,args){
  const key=fn+'|'+JSON.stringify(Object.keys(args).filter(k=>k!=='p_token'&&k!=='p_uid').sort().map(k=>[k,args[k]]));
  if(!P3.req||P3.req.key!==key)P3.req={key,uid:uid()};
  return P3.req.uid;
}
function p3DayHere(){
  const d=P3.day,t=S.transit;
  return P3.srv!==false&&d&&t&&t.p3===true&&t.branch===S.branch&&t.date===S.date&&d.token===S.token&&d.branch===S.branch&&d.date===S.date?d:null;
}
/* после ev_collection_transit_list (loadTransit): для дня П-3 — передачи по номерам; администратору — ждущие его подтверждения записи руководителя */
async function p3AfterTransit(read,r){
  if(P3.srv===false||!read.token)return;
  if(r&&r.p3===true){
    try{
      const x=await rpc('ev_collection_branch',{p_token:read.token,p_branch:read.branch,p_date:read.date},8000);
      P3.srv=true;
      if(x&&x.ok)P3.day={token:read.token,branch:read.branch,date:read.date,items:Array.isArray(x.items)?x.items:[],total:Number(x.total)||0};
    }catch(e){p3Http(e)}
  }
  if(!isHead()&&P3.srv!==false&&read.branch){
    try{
      const w=await rpc('ev_collection_branch',{p_token:read.token,p_branch:read.branch,p_date:null},8000);
      P3.srv=true;
      if(w&&w.ok)P3.wait={token:read.token,branch:read.branch,items:(Array.isArray(w.items)?w.items:[]).filter(x=>x.can_confirm===true)};
    }catch(e){p3Http(e)}
  }
}
/* строка расхода по передаче: сумма — заявленная при передаче (как считает сервер ev__p3_report) */
const p3Line=t=>Object.assign({article:MR_EXPENSE,amount:String(Number(t.amount)),method:'cash',comment:t.source==='head'?PICKUP_COMMENT:'',transfer_id:Number(t.transfer_id!=null?t.transfer_id:t.id)},t.source==='head'?{head_pickup:true}:{});
const p3Sig=rows=>rows.map(e=>e.transfer_id+':'+N(e.amount)+':'+(e.head_pickup===true)).join('|');
/* «Инкассация МР» в отчёте ставится только по передачам. Вызывается из fillPickupInReport: true — день П-3, прежний путь не нужен */
function p3Fill(){
  const d=p3DayHere();if(!d)return false;
  if(!S.form||S.roHead||S.nosub||S.ctxOffline||(typeof canReport==='function'&&!canReport()))return true;
  if(S.ctx&&S.ctx.current&&!S.headFix&&!S.draftTs)return true; // сданный отчёт без правки не трогаем
  const want=d.items.map(p3Line),ex=S.form.expenses;
  const have=ex.filter(e=>e.transfer_id!=null);
  /* без номера: прежняя автострока руководителя или ручная строка. Ручная на всю сумму передач — заменяется строками по номерам (как на сервере) */
  const manual=ex.filter(e=>e.transfer_id==null&&e.article===MR_EXPENSE&&e.head_pickup!==true&&String(e.amount??'').trim()!=='');
  const manualSum=r2(manual.reduce((s,e)=>s+N(e.amount),0));
  const dropManual=manual.length>0&&want.length>0&&Math.abs(r2(manualSum-d.total))<=0.005;
  const keep=ex.filter(e=>{
    if(e.transfer_id!=null)return false;
    if(e.article!==MR_EXPENSE)return true;
    if(e.head_pickup===true||String(e.amount??'').trim()==='')return false;
    return !dropManual;
  });
  if(p3Sig(have)===p3Sig(want)&&keep.length+have.length===ex.length)return true;
  S.form.expenses=want.concat(keep);
  saveDraftNow();
  return true;
}
/* ошибки отчёта дня П-3: ручную «Инкассация МР» не принимаем — её оформляют кнопкой */
function p3FormErrors(){
  if(!p3DayHere()||!S.form)return [];
  const out=[];
  S.form.expenses.forEach((e,i)=>{if(e.article===MR_EXPENSE&&e.transfer_id==null)out.push(['expenses.'+i+'.amount','Передачу денег оформите кнопкой «Отдал инкассацию» — вручную строку «'+MR_EXPENSE+'» не ставим. Удалите эту строку.'])});
  return out;
}
const p3Item=id=>{const d=p3DayHere();return d?d.items.find(x=>Number(x.transfer_id!=null?x.transfer_id:x.id)===Number(id))||null:null};
/* статус передачи администратора: администратор видит обобщённый answered (решения руководителя ему не показываем), руководитель — точный */
const P3_LINE_ST={awaiting_head:'ждёт подтверждения',answered:'руководитель ответил',confirmed:'подтверждено',shortage:'недостача, разбирает руководитель',found_safe:'нашлись, в сейфе',found_branch:'нашлись, остались в кассе',written_off:'списано без удержания'};
/* плашка вместо строки расхода */
function p3LineHtml(e){
  const t=p3Item(e.transfer_id),amt=p3Money(N(e.amount)),at=t&&t.created_at?' · '+esc(p3Hm(t.created_at)):'';
  if(e.head_pickup===true||(t&&t.source==='head')){
    const conf=t&&t.can_confirm===true,done=t&&t.status==='confirmed';
    return '<div class="chk '+(conf?'warn':'ok')+' p3-line" data-tid="'+esc(e.transfer_id)+'"><i>'+(conf?'!':'✓')+'</i><div><b>Михаил забрал '+amt+' — '+MR_EXPENSE+'</b><br><small>'+(conf?'Ждёт вашего подтверждения':done?'Подтверждено':'Учтено в кассе')+at+'</small>'
      +(conf?'<br><button type="button" class="btn small" style="margin-top:8px" data-act="p3confirm" data-id="'+esc(e.transfer_id)+'">Подтверждаю</button>':'')+'</div></div>';
  }
  const wait=!t||t.status==='awaiting_head',st=t&&P3_LINE_ST[t.status]||'ждёт подтверждения',bad=t&&['shortage','written_off'].includes(t.status);
  return '<div class="chk '+(bad?'bad':wait?'warn':'ok')+' p3-line" data-tid="'+esc(e.transfer_id)+'"><i>'+(bad?'!':wait?'…':'✓')+'</i><div><b>Передано Михаилу '+amt+' — '+st+'</b><br><small>'+MR_EXPENSE+' · строка ставится сама'+at+'</small>'
    +(wait&&t&&!S.ctx?.current?'<br><button type="button" class="btn sec small" style="margin-top:8px" data-act="p3fixform" data-id="'+esc(e.transfer_id)+'">Ошиблись суммой</button>':'')+'</div></div>';
}
/* администратор: записи «Михаил забрал», ждущие его подтверждения (за все дни филиала) */
function p3WaitHtml(){
  const w=P3.wait;if(isHead()||!w||w.token!==S.token||w.branch!==S.branch||!w.items.length)return '';
  const shown=new Set(((p3DayHere()||{}).items||[]).map(x=>Number(x.transfer_id!=null?x.transfer_id:x.id)));
  const rows=w.items.filter(x=>!shown.has(Number(x.transfer_id!=null?x.transfer_id:x.id)));
  return rows.map(x=>'<div class="chk warn p3-wait"><i>!</i><div><b>Михаил забрал '+p3Money(x.amount)+'</b><br><small>'+esc(ruDate(String(x.date)))+(x.created_at?' · '+esc(p3Hm(x.created_at)):'')+'</small><br>'
    +'<button type="button" class="btn small" style="margin-top:8px" data-act="p3confirm" data-id="'+esc(x.transfer_id!=null?x.transfer_id:x.id)+'">Подтверждаю</button></div></div>').join('');
}
/* блок «Касса»: вместо прежней сверки инкассации */
function p3CashHtml(){
  const d=p3DayHere();if(!d)return null;
  let h='<div class="sum"><span>Передано в инкассацию</span><b>'+p3Money(d.total)+'</b></div>';
  if(P3.mismatch)h+='<div class="chk bad" id="p3-mismatch"><i>!</i><div><b>'+esc(P3.mismatch)+'</b><br><small>Отчёт не отправлен, черновик сохранён. Список передач обновлён — проверьте и отправьте снова.</small></div></div>';
  h+=p3WaitHtml();
  if(!S.roHead&&!isHead())h+='<button class="btn sec small" data-act="transitgive">Отдал инкассацию</button>';
  if(!S.roHead)h+='<p class="hint">Строка «'+MR_EXPENSE+'» ставится сама по каждой передаче. Удалить или изменить её нельзя.</p>';
  return h;
}
/* ====== Действия ====== */
function p3SavePend(fn,args){try{const a=Object.assign({},args);delete a.p_token;LS.set(P3_PEND,{fn,args:a,person:S.person?String(S.person.id):'',at:Date.now()})}catch(e){}}
const p3DropPend=()=>{try{LS.del(P3_PEND)}catch(e){}};
async function p3Call(fn,args){
  p3SavePend(fn,args);
  let r;
  try{r=await rpc(fn,args,10000)}
  catch(e){if(p3Http(e)){p3DropPend();return {http:true}}if(e&&e.http&&!e.net){p3DropPend();return {ok:false,error:'http',message:'Сервер не принял запрос (HTTP '+e.http+'). Повторите позже.'}}return {net:true}}
  P3.srv=true;
  if(r&&typeof r==='object')p3DropPend();
  return r;
}
async function p3Reload(branch,date){
  if(isHead()){await p3LoadOpen(true);if(typeof loadMr==='function')loadMr();if(S.view==='pay'&&S.paySafe&&typeof loadSafe==='function')loadSafe()}
  if(S.branch&&S.view==='form')await loadTransit(S.branch,S.date);
  else if(!isHead()&&branch)await loadTransit(branch,date||S.date);
}
/* администратор: «Отдал инкассацию» → сумма → «Отправить» */
function p3GiveForm(){
  overlay('<h2>Отдал инкассацию</h2><p class="hint">Передаёте деньги Михаилу. Строка «'+MR_EXPENSE+'» встанет в отчёт сама. Пока Михаил не подтвердит, сумма числится за филиалом.</p>'
    +'<label class="f"><span>Сумма, ₽</span><input id="tra" inputmode="decimal" autocomplete="off"></label>'
    +'<button class="btn" data-act="p3send">Отправить</button><button class="btn sec" style="margin-top:8px" data-act="ovclose">Отмена</button>');
}
/* руководитель: «Забрал с филиала». Те же поля, что у прежней формы: если сервера П-3 нет — уходит прежним путём */
function p3PickupForm(){
  overlay('<h2>Забрал с филиала</h2><label class="f"><span>Филиал</span><select id="trb">'+BRANCHES.filter(x=>!x.testOnly).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+'</option>').join('')+'</select></label>'
    +'<label class="f"><span>Сумма, ₽</span><input id="tra" inputmode="decimal" autocomplete="off"></label>'
    +'<p class="hint">Сумма сразу поступит в сейф. Администратор подтвердит передачу у себя.</p>'
    +'<button class="btn" data-act="p3send">Забрал</button><button class="btn sec" style="margin-top:8px" data-act="ovclose">Закрыть</button>'+(typeof headPickupControls==='function'?headPickupControls():''));
}
const p3AmountOk=a=>a!=null&&isFinite(a)&&a>=0.01&&a<=5000000&&Math.abs(Math.round(a*100)-a*100)<1e-6;
async function p3Send(){
  if(P3.busy)return;
  const head=isHead(),amount=num((($('#tra')||{}).value)),branch=head?(($('#trb')||{}).value):S.branch,date=head?omskToday():S.date;
  if(!p3AmountOk(amount)){fieldError('#tra','Введите сумму больше нуля, не больше 5 000 000 ₽.');return}
  if(!branch){toast('Выберите филиал',4000);return}
  await p3Start({branch,date,amount});
}
async function p3Start(o,choice){
  if(P3.busy)return;
  const head=isHead();
  const args={p_token:S.token,p_branch:o.branch,p_date:o.date,p_amount:o.amount};
  if(choice){args.p_choice=choice.choice;if(choice.choice==='same')args.p_transfer_id=Number(choice.id);else args.p_known_ids=choice.known.map(Number)}
  args.p_uid=p3Uid('ev_collection_start',args);
  P3.busy=true;document.querySelectorAll('[data-act^="p3"]').forEach(b=>b.disabled=true);
  let r;
  try{r=await p3Call('ev_collection_start',args)}finally{P3.busy=false;document.querySelectorAll('[data-act^="p3"]').forEach(b=>b.disabled=false)}
  if(r&&r.http){ // сервера П-3 нет — прежний путь 2.0.54 (поля #trb/#tra на месте)
    if(head&&typeof doTransit==='function'){S.transitUid=S.transitUid||uid();return doTransit('head')}
    closeOv();toast('Приложение обновится само. Запишите передачу ещё раз через минуту.',7000);if(S.branch)loadTransit(S.branch,S.date);return;
  }
  if(r&&r.net){toast('Нет связи. Передача сохранена на устройстве и уйдёт сама; можно нажать ещё раз — повтор не задвоит.',8000);return}
  if(!r||typeof r!=='object'){toast('Ошибка сервера',6000);return}
  if(r.ok){
    P3.req=null;closeOv();
    toast(r.duplicate?'Эта передача уже записана':head?(r.status==='confirmed'?'Подтверждено: '+p3Money(r.amount)+' в сейфе':'Записано: '+p3Money(r.amount)+' в сейфе'):'Передача записана: '+p3Money(r.amount)+' — ждёт подтверждения Михаила',6000);
    if(Number(r.excess)>0)p3ExcessNote(r);
    await p3Reload(o.branch,o.date);return;
  }
  if(r.error==='choose_transfer'){p3Choose(o,r);return}
  if(r.error==='archive'&&head&&typeof doTransit==='function'){S.transitUid=uid();return doTransit('head')} // день в прежнем порядке
  if(r.error==='session'){closeOv();toast(P3_ERR.session,7000);return}
  if(r.error==='uid_conflict')P3.req=null;
  if(['state_changed','uid_conflict','archive','not_found'].includes(r.error)){closeOv();await p3Reload(o.branch,o.date)}
  toast(p3Err(r),8000);
}
/* «Это те же деньги?» — только встречные записи; время и сумма видны; сам по сумме не выбираем */
function p3Counter(r,asHead){
  const all=Array.isArray(r.candidates)?r.candidates:[];
  const same=all.filter(c=>asHead?(c.source==='admin'&&c.status==='awaiting_head'):(c.source==='head'&&c.can_confirm===true));
  return {same,other:all.filter(c=>!same.includes(c)),known:Array.isArray(r.candidate_ids)?r.candidate_ids.map(Number):[]};
}
function p3Choose(o,r){
  const head=isHead(),c=p3Counter(r,head);P3.choose={o,known:c.known};
  let h='<h2>'+(c.same.length?'Это та же передача?':'Уже записано за этот день')+'</h2><p class="hint">Сейчас вы записываете '+p3Money(o.amount)+' · '+esc(p3Br(o.branch))+'.</p>';
  c.same.forEach(x=>{
    const id=x.transfer_id!=null?x.transfer_id:x.id,eq=Math.abs(r2(Number(x.amount)-o.amount))<0.005;
    h+='<div class="person"><b>'+(head?'Это те '+p3Money(x.amount)+', что отдала '+esc(p3Br(x.branch))+(x.author?' ('+esc(x.author)+')':''):'Это те '+p3Money(x.amount)+', что забрал Михаил')+(x.created_at?' в '+esc(p3Hm(x.created_at)):'')+'?</b><br>'
      +(eq?'<button type="button" class="btn small" style="margin-top:8px" data-act="p3same" data-id="'+esc(id)+'">Да, те же</button>'
        :head?'<small>Записано '+p3Money(x.amount)+', а вы вводите '+p3Money(o.amount)+'.</small><br><button type="button" class="btn small" style="margin-top:8px" data-act="p3samewrong" data-id="'+esc(id)+'">Да, это они — получил '+p3Money(o.amount)+'</button>'
        :'<small>Сумма другая: записано '+p3Money(x.amount)+'.</small>')+'</div>';
  });
  if(!head&&c.same.some(x=>Math.abs(r2(Number(x.amount)-o.amount))>=0.005))h+='<div class="chk warn"><i>!</i><div>Если это те же деньги, что забрал Михаил, новую передачу не записывайте: подтвердите его запись в отчёте или попросите Михаила исправить сумму. Иначе одни деньги уйдут из кассы дважды.</div></div>';
  if(c.other.length)h+='<p class="hint">Записано раньше: '+c.other.map(x=>p3Money(x.amount)+(x.created_at?' в '+esc(p3Hm(x.created_at)):'')+(x.source==='head'?' (Михаил забрал)':' (отдал филиал)')).join('; ')+'.</p>';
  h+='<button type="button" class="btn'+(c.same.length?' sec':'')+'" style="margin-top:8px" data-act="p3diff">'+(c.same.length?'Нет, это другие деньги — записать':'Это ещё одна передача — записать')+'</button>'
    +'<button type="button" class="btn sec" style="margin-top:8px" data-act="ovclose">Отмена</button>';
  overlay(h);
}
function p3ChooseGo(kind,id){
  const c=P3.choose;if(!c)return;
  if(kind==='same')return p3Start(c.o,{choice:'same',id});
  if(kind==='samewrong'){P3.choose=null;return p3Act(id,'wrong_amount',{amount:c.o.amount})}
  return p3Start(c.o,{choice:'different',known:c.known});
}
function p3ExcessNote(r){
  overlay('<h2>Получено больше записанного</h2><div class="srow"><span>Записал филиал</span><b>'+p3Money(r.amount)+'</b></div><div class="srow"><span>Получено</span><b>'+p3Money(r.actual)+'</b></div><div class="srow"><span>Излишек</span><b>'+p3Money(r.excess)+'</b></div><p class="hint">В сейф учтено полученное. Долга нет.</p><button class="btn" data-act="ovclose">Понятно</button>');
}
/* действие по номеру передачи */
const P3_DONE={received:'Получено — сумма в сейфе',not_received:'Записано: не получал. Сумма — на разборе',wrong_amount:'Записано: получено другое',confirm:'Подтверждено',
  found_safe:'Нашлись — недостающее в сейфе',found_branch:'Закрыто: деньги остались в кассе филиала',write_off:'Списано без удержания',cancel:'Запись отменена',correct:'Исправление сохранено'};
async function p3Act(id,action,x={}){
  if(P3.busy)return;
  const args={p_token:S.token,p_transfer_id:Number(id),p_action:action,p_amount:x.amount!=null?x.amount:null,p_reason:x.reason!=null?x.reason:null};
  args.p_uid=p3Uid('ev_collection_act',args);
  P3.busy=true;document.querySelectorAll('[data-act^="p3"]').forEach(b=>b.disabled=true);
  let r;
  try{r=await p3Call('ev_collection_act',args)}finally{P3.busy=false;document.querySelectorAll('[data-act^="p3"]').forEach(b=>b.disabled=false)}
  if(r&&r.http){closeOv();toast('Сервер ещё не готов к новым инкассациям.',6000);return}
  if(r&&r.net){toast('Нет связи. Ответ сохранён на устройстве и уйдёт сам; можно нажать ещё раз — повтор не задвоит.',8000);return}
  if(!r||typeof r!=='object'){toast('Ошибка сервера',6000);return}
  if(r.ok){
    P3.req=null;closeOv();toast(r.duplicate?'Уже записано':(P3_DONE[action]||'Готово'),6000);
    if(Number(r.excess)>0)p3ExcessNote(r);
    await p3Reload(r.branch,r.date);if(isHead()&&S.p3List)p3ListOpen();return;
  }
  if(r.error==='uid_conflict')P3.req=null;
  if(r.error==='session'){closeOv();toast(P3_ERR.session,7000);return}
  if(['state_changed','uid_conflict','not_found'].includes(r.error)){closeOv();await p3Reload();if(isHead()&&S.p3List)p3ListOpen()}
  toast(p3Err(r),8000);
}
/* администратор: исправить или отменить свою передачу до ответа Михаила и до сдачи отчёта */
function p3FixForm(id){
  const t=p3Item(id);if(!t)return;
  overlay('<h2>Ошиблись суммой</h2><p>Записано: <b>'+p3Money(t.amount)+'</b>'+(t.created_at?' в '+esc(p3Hm(t.created_at)):'')+'</p><p class="hint">Старая запись останется в истории как отменённая.</p>'
    +'<label class="f"><span>Правильная сумма, ₽ (пусто — отменить передачу)</span><input id="p3fa" inputmode="decimal" autocomplete="off"></label>'
    +'<label class="f"><span>Причина (5–300 знаков)</span><input id="p3fr" maxlength="300" autocomplete="off"></label>'
    +'<button type="button" class="btn" data-act="p3fixgo" data-id="'+esc(id)+'">Сохранить</button><button type="button" class="btn sec" style="margin-top:8px" data-act="ovclose">Закрыть</button>');
}
function p3FixGo(id){
  const raw=(($('#p3fa')||{}).value||'').trim(),reason=(($('#p3fr')||{}).value||'').trim(),amount=raw?num(raw):null;
  if(raw&&!p3AmountOk(amount)){fieldError('#p3fa','Введите сумму больше нуля.');return}
  if(reason.length<5||reason.length>300){fieldError('#p3fr','Причина — от 5 до 300 знаков.');return}
  return p3Act(id,raw?'correct':'cancel',{amount,reason});
}
/* ====== Руководитель: плитка «Ждёт подтверждения» и список ====== */
async function p3LoadOpen(force){
  if(!S.token||!isHead()||P3.srv===false)return;
  if(P3.openBusy){if(force&&P3.openP){await P3.openP;return p3LoadOpen(true)}return}
  P3.openP=p3LoadOpen0(force);return P3.openP;
}
async function p3LoadOpen0(force){
  if(!force&&P3.openAt&&Date.now()-P3.openAt<60000)return;
  P3.openBusy=true;P3.openAt=Date.now();const tok=S.token;
  try{
    const r=await rpc('ev_collection_open',{p_token:tok},8000);
    P3.srv=true;
    if(tok!==S.token)return;
    P3.open=r&&r.ok?{token:tok,items:Array.isArray(r.items)?r.items:[],debt:Number(r.debt)||0,by_branch:r.by_branch||{}}:null; // наблюдатель: forbidden — плитки нет
  }catch(e){p3Http(e)}finally{P3.openBusy=false}
  p3Paint();
}
const P3_RANK={normal:0,yellow:1,red:2};
function p3TileState(items){
  const n=items.length,x=r2(items.reduce((s,t)=>s+(t.status==='awaiting_admin'?Number(t.amount)||0:Number(t.debt!=null?t.debt:t.amount)||0),0));
  const color=items.reduce((c,t)=>P3_RANK[t.color]>P3_RANK[c]?t.color:c,'normal');
  const short=r2(items.filter(t=>t.status==='shortage').reduce((s,t)=>s+(Number(t.debt)||0),0));
  return {n,x,color,short};
}
function p3TileHtml(){
  const o=P3.open;if(!isHead()||!o||o.token!==S.token||!o.items.length)return '';
  const st=p3TileState(o.items);
  const sub=st.color==='red'?'Возможна недостача':st.short>0?'Недостача '+p3Money(st.short):'Инкассации с филиалов';
  return '<button type="button" class="glass ui2-role-tile wide p3-tile p3-'+st.color+(st.short>0?' p3-short':'')+'" data-act="p3list"><span class="ic">₽</span><span><span class="t">Инкассация — подтвердите: '+st.n+' / '+p3Money(st.x)+'</span><span class="sub">'+esc(sub)+'</span></span></button>';
}
function p3Paint(){
  document.querySelectorAll('.p3box').forEach(el=>{el.innerHTML=p3TileHtml()});
  if(S.p3List&&$('#p3list'))p3ListOpen();
}
const P3_ST={awaiting_head:'Вам передали наличные. Получили?',awaiting_admin:'Ждёт подтверждения администратора',shortage:'Недостача — нужно решение'};
function p3CardHtml(t){
  const id=t.transfer_id!=null?t.transfer_id:t.id,cls=t.status==='shortage'||t.color==='red'?'bad':t.color==='yellow'?'warn':'ok';
  let h='<div class="chk '+cls+(t.color==='red'?' p3-blink':'')+' p3-card" data-tid="'+esc(id)+'"><i>'+(cls==='ok'?'…':'!')+'</i><div><b>Инкассация · '+esc(p3Br(t.branch))+' · '+p3Money(t.amount)+'</b><br>'
    +'<small>'+esc(t.source==='head'?'Вы забрали':'Отдал(а) вам: '+(t.author||'администратор'))+' · '+esc(ruDate(String(t.date)))+(t.created_at?' · '+esc(p3Hm(t.created_at)):'')+(t.age_hours!=null?' · '+Math.floor(Number(t.age_hours))+' ч':'')+'</small><br>'
    +'<b>'+esc(P3_ST[t.status]||t.status||'')+'</b>'+(t.alert&&t.status!=='shortage'?' · <b>'+esc(t.alert)+'</b>':'');
  if(t.status==='shortage')h+='<br><small>Записано '+p3Money(t.amount)+', получено '+p3Money(t.actual||0)+', не хватает '+p3Money(t.debt)+'</small>';
  if(t.status==='awaiting_head')h+='<div class="chips" style="margin-top:8px"><button type="button" class="btn small" data-act="p3do" data-k="received" data-id="'+esc(id)+'">Получил</button>'
    +'<button type="button" class="btn sec small" data-act="p3do" data-k="not_received" data-id="'+esc(id)+'">Не получал</button>'
    +'<button type="button" class="btn sec small" data-act="p3wrongform" data-id="'+esc(id)+'">Не та сумма</button></div>';
  if(t.status==='shortage')h+='<div class="chips" style="margin-top:8px"><button type="button" class="btn small" data-act="p3do" data-k="found_safe" data-id="'+esc(id)+'">Нашлись — в сейф</button>'
    +'<button type="button" class="btn sec small" data-act="p3do" data-k="found_branch" data-id="'+esc(id)+'">Нашлись — остались в кассе</button>'
    +'<button type="button" class="btn sec small" data-act="p3offform" data-id="'+esc(id)+'">Списать</button></div>';
  return h+'</div></div>';
}
function p3ListOpen(){
  const o=P3.open;S.p3List=true;
  const items=o&&o.token===S.token?o.items:[];
  overlay('<div id="p3list"><h2>Инкассация: подтвердите получение</h2>'+(items.length?'<p class="hint">Деньги у вас — нажмите «Получил». Не получали — «Не получал». Удержаний из зарплаты нет.</p>'+items.map(p3CardHtml).join(''):'<p class="hint">Всё подтверждено.</p>')
    +'<button type="button" class="btn sec" style="margin-top:8px" data-act="p3listclose">Закрыть</button></div>');
}
const p3Find=id=>((P3.open&&P3.open.items)||[]).find(t=>String(t.transfer_id!=null?t.transfer_id:t.id)===String(id));
function p3Ask(id,k){
  const t=p3Find(id);if(!t)return;
  const q={received:'Получили '+p3Money(t.amount)+' от '+p3Br(t.branch)+'? Сумма поступит в сейф.',not_received:'Не получали '+p3Money(t.amount)+' от '+p3Br(t.branch)+'? Сумма останется недостачей филиала до решения.',
    found_safe:'Деньги нашлись и вы положили в сейф '+p3Money(t.debt)+'?',found_branch:'Деньги нашлись и остались в кассе '+p3Br(t.branch)+'? Сейф не изменится.'}[k];
  if(q&&!confirm(q))return;
  return p3Act(id,k);
}
function p3WrongForm(id){
  const t=p3Find(id);if(!t)return;
  overlay('<h2>Не та сумма</h2><p>'+esc(p3Br(t.branch))+': записано <b>'+p3Money(t.amount)+'</b></p><label class="f"><span>Фактически получено, ₽</span><input id="p3wa" inputmode="decimal" autocomplete="off"></label>'
    +'<p class="hint">В сейф поступит факт. Если меньше — разница останется недостачей филиала.</p>'
    +'<button type="button" class="btn" data-act="p3wronggo" data-id="'+esc(id)+'">Сохранить</button><button type="button" class="btn sec" style="margin-top:8px" data-act="p3list">Назад</button>');
}
function p3WrongGo(id){
  const t=p3Find(id),a=num((($('#p3wa')||{}).value));
  if(!p3AmountOk(a)){fieldError('#p3wa','Введите сумму больше нуля.');return}
  if(t&&Math.abs(r2(a-Number(t.amount)))<0.005){fieldError('#p3wa','Сумма совпадает с записанной — нажмите «Получил».');return}
  return p3Act(id,'wrong_amount',{amount:a});
}
function p3OffForm(id){
  const t=p3Find(id);if(!t)return;
  overlay('<h2>Списать недостачу</h2><p>'+esc(p3Br(t.branch))+': не хватает <b>'+p3Money(t.debt)+'</b></p><label class="f"><span>Причина (5–300 знаков)</span><textarea id="p3or" maxlength="300" rows="2"></textarea></label>'
    +'<p class="hint">Удержания из зарплаты нет. Долг закроется, сейф не изменится.</p>'
    +'<button type="button" class="btn" data-act="p3offgo" data-id="'+esc(id)+'">Списать</button><button type="button" class="btn sec" style="margin-top:8px" data-act="p3list">Назад</button>');
}
function p3OffGo(id){
  const reason=(($('#p3or')||{}).value||'').trim();
  if(reason.length<5||reason.length>300){fieldError('#p3or','Причина — от 5 до 300 знаков.');return}
  return p3Act(id,'write_off',{reason});
}
/* обрыв связи: сохранённый запрос уходит сам тем же UID (сервер вернёт исходный результат с duplicate=true) */
async function p3Replay(){
  if(P3.replaying||P3.busy||P3.srv===false||!S.token||!navigator.onLine)return;
  const p=LS.get(P3_PEND);if(!p||!p.fn||!p.args)return;
  if(Date.now()-(p.at||0)>36*3600e3||(S.person&&p.person&&p.person!==String(S.person.id))){if(Date.now()-(p.at||0)>36*3600e3)p3DropPend();return}
  P3.replaying=true;
  try{
    const r=await rpc(p.fn,Object.assign({p_token:S.token},p.args),10000);
    P3.srv=true;if(!r||typeof r!=='object')return;
    p3DropPend();P3.req=null;
    if(r.ok){toast(r.duplicate?'Передача уже была записана':'Сохранённое действие отправлено',5000);p3Reload(r.branch,r.date)}
    else if(r.error==='choose_transfer')toast('Передача не записана: нужно ответить «те же деньги или другие». Нажмите кнопку ещё раз.',9000);
    else toast('Сохранённое действие не принято: '+p3Err(r),8000);
  }catch(e){if(e&&e.http&&!e.net)p3DropPend();p3Http(e)}finally{P3.replaying=false}
}
