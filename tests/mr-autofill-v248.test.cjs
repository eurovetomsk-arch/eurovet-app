// 2.0.48: «Отдал инкассацию» администратора сама встаёт в расходы «Инкассация МР».
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),src=fs.readFileSync(path.join(root,'scripts/report.js'),'utf8');
const from=src.indexOf("const MR_EXPENSE="),to=src.indexOf("function updateTransitCheck(){");
assert.ok(from>0&&to>from,'нужный кусок report.js найден');
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++;console.log('PASS '+m)};
function run(items,expenses,opt={}){
  const ctx={CFG:{tol:0.5},saved:0,N:v=>Number(String(v??'').replace(',','.'))||0,num:v=>{const t=String(v??'').trim();return t===''?null:Number(t.replace(',','.'))},
    r2:x=>Math.round(x*100)/100,isHead:()=>!!opt.head,canReport:()=>true,
    S:{branch:'marksa',date:'2026-12-24',view:'form',nosub:false,roHead:false,headFix:false,subAdmin:false,ctxOffline:false,draftTs:('draftTs' in opt)?opt.draftTs:1,
      ctx:{articles:[{title:'Инкассация МР'}],current:opt.current||null},transit:{items,head_safe:opt.headSafe===true,branch:'marksa',date:'2026-12-24'},form:{expenses}}};
  ctx.saveDraftNow=()=>{ctx.saved++};
  vm.createContext(ctx);vm.runInContext(src.slice(from,to)+';fillPickupInReport();',ctx);
  return ctx;
}
const adm=(a,st='pending')=>({branch:'marksa',date:'2026-12-24',source:'admin',status:st,amount:a,recipient:'Михаил'});
let c=run([adm(105000)],[]);
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].article==='Инкассация МР'&&c.S.form.expenses[0].amount==='105000'&&c.saved===1,'передача админа 105 000 добавила расход');
c=run([adm(105000)],[{article:'Инкассация МР',amount:'',comment:'',method:''}]);
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].amount==='105000','пустая строка «Инкассация МР» заполнена');
c=run([adm(105000)],[{article:'Инкассация МР',amount:'100000',comment:'',method:'cash'}]);
ok(c.S.form.expenses[0].amount==='100000'&&c.saved===0,'вписанную сумму не трогаем');
c=run([adm(105000,'cancelled')],[]);
ok(c.S.form.expenses.length===0,'отменённая передача не добавляется');
c=run([adm(105000)],[],{current:{id:1},draftTs:null});
ok(c.S.form.expenses.length===0,'сданный отчёт без черновика не меняется');
c=run([adm(105000)],[],{head:true});
ok(c.S.form.expenses.length===0,'руководитель вне режима администратора — не добавляем');
c=run([adm(105000),{...adm(105000),source:'head'}],[]);
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].amount==='105000','если Михаил тоже записал «Забрал» — прежняя логика, одна строка');
c=run([adm(105000)],[{article:'Расходники',amount:'500',comment:'',method:'cash'}]);
ok(c.S.form.expenses.length===2&&c.S.form.expenses[1].article==='Инкассация МР','другие расходы сохраняются');
// 2.0.54 (№4725): сервер вернул head_safe=true, руководитель ничего не забирал — строка всё равно ставится
c=run([adm(105000)],[],{headSafe:true});
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].amount==='105000'&&c.S.form.expenses[0].article==='Инкассация МР','head_safe=true без «Забрал»: передача админа в расходах');
c=run([adm(105000),{...adm(105000),source:'head',safe_pickup:true}],[],{headSafe:true});
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].head_pickup===true&&c.S.form.expenses[0].amount==='105000','обе стороны записали одну передачу в сейф — одна строка, без дубля');
c=run([{...adm(50000),source:'head',safe_pickup:true}],[],{headSafe:true});
ok(c.S.form.expenses.length===1&&c.S.form.expenses[0].amount==='50000','«Забрал с филиала» Михаила — одна строка');
c=run([adm(105000)],[{article:'Инкассация МР',amount:'105000',comment:'',method:'cash'}],{headSafe:true});
ok(c.S.form.expenses.length===1,'уже поставленная строка не дублируется');
console.log('ALL PASS '+n);
