// 2.0.52 П-2: календарь периодов выплаты на клиенте
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(__dirname+'/../scripts/accruals.js','utf8');
function box(today,cal){
  const store={};if(cal)store.ev_paycal=JSON.stringify(cal.map(x=>x.from?[x.from,x.to]:x));
  const ctx={console,Date,JSON,Math,Number,String,Array,Object,Set,Map,isFinite,Promise,
    localStorage:{getItem:k=>k in store?store[k]:null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},
    S:{token:'t',person:{head:true}},isHead:()=>true,omskToday:()=>today,
    addDays:(iso,n)=>{const p=iso.split('-').map(Number);return new Date(Date.UTC(p[0],p[1]-1,p[2]+n)).toISOString().slice(0,10)},
    rpc:async()=>({ok:false}),money:v=>String(v),esc:v=>String(v),ruDate:v=>v,toast(){},paint(){},overlay(){},closeOv(){},$:()=>null,
    window:{addEventListener(){}},document:{querySelectorAll:()=>[],addEventListener(){},hidden:false},navigator:{},setTimeout,clearTimeout,setInterval:()=>0};
  vm.createContext(ctx);vm.runInContext(src+'\n;this.__t={perStart,perEnd,perLabel,payPeriods,payCalSet,payCalFind,payCalClear,halfEnd,nextPerLabel,muParseVM,muIndex,muPickVM,ctx:this};',ctx);
  return ctx.__t;
}
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++};
// 1. без календаря — половины
let t=box('2026-12-28');
ok(t.perStart('2026-12-28')==='2026-12-16'&&t.perEnd('2026-12-28')==='2026-12-31','halves');
ok(t.perStart('2027-02-10')==='2027-02-01'&&t.perEnd('2027-02-20')==='2027-02-28','feb halves');
// 2. календарь сервера с 16–29.12
const cal=[{from:'2026-12-01',to:'2026-12-15',custom:false},{from:'2026-12-16',to:'2026-12-29',custom:true},{from:'2026-12-30',to:'2027-01-15',custom:false}];
ok(t.payCalSet(cal)===true,'set');
ok(t.perStart('2026-12-29')==='2026-12-16'&&t.perEnd('2026-12-16')==='2026-12-29','16-29');
ok(t.perStart('2026-12-31')==='2026-12-30'&&t.perEnd('2026-12-30')==='2027-01-15','30.12-15.01');
ok(t.perStart('2027-01-20')==='2027-01-16'&&t.perEnd('2027-01-16')==='2027-01-31','after: 16-31.01 by server rule');
ok(t.perStart('2027-02-28')==='2027-02-16','feb');
ok(t.perStart('2026-11-20')==='2026-11-16','before calendar -> halves');
// 3. продолжение после последнего известного = правило сервера, когда календарь кончается на 16–29
t.payCalSet(cal.slice(0,2));
ok(t.perEnd('2026-12-30')==='2027-01-15','continuation like ev__payroll_calendar');
// 4. дыра в календаре не принимается
ok(t.payCalSet([{from:'2026-12-01',to:'2026-12-15'},{from:'2026-12-17',to:'2026-12-31'}])===false,'gap rejected');
// 5. подписи
ok(t.perLabel('2026-12-16','2026-12-29')==='16–29 декабря 2026','label same month');
ok(t.perLabel('2026-12-30','2027-01-15')==='30 декабря 2026 – 15 января 2027','label cross year');
ok(t.nextPerLabel('2026-12-29')==='30 декабря 2026 – 15 января','next label');
// 6. список периодов без дыр
t=box('2027-01-20',[{from:'2026-10-16',to:'2026-10-31'},{from:'2026-11-01',to:'2026-11-15'},{from:'2026-11-16',to:'2026-11-30'},{from:'2026-12-01',to:'2026-12-15'},{from:'2026-12-16',to:'2026-12-29'},{from:'2026-12-30',to:'2027-01-15'},{from:'2027-01-16',to:'2027-01-31'}]);
const ps=t.payPeriods('2027-01-20');
ok(ps.length===7&&ps[4][0]==='2026-12-16'&&ps[4][1]==='2026-12-29'&&ps[5][0]==='2026-12-30','payPeriods follows calendar');
let cont=true;for(let i=1;i<ps.length;i++){const p=ps[i-1][1].split('-').map(Number);const nx=new Date(Date.UTC(p[0],p[1]-1,p[2]+1)).toISOString().slice(0,10);if(nx!==ps[i][0])cont=false}
ok(cont,'contiguous');
ok(box('2026-12-28',[{from:1}]).perEnd('2026-12-16')==='2026-12-31','bad cache ignored');
// 7. сброс календаря — снова половины
t.payCalClear();ok(t.perEnd('2026-12-16')==='2026-12-31','clear -> halves');
// 8. 2.0.58: файл врачей за свой период (29.12: клиент пускал только половины)
(async()=>{
  const sheet=(f,t)=>[['Период','ФИО','Сумма ЗП'],[f+' - '+t,'Иванова Анна',100.5]];
  const pick=async(f,to,srv)=>{
    const b=box('2026-12-29',cal),c=b.ctx;
    c.S.payCalSrv=srv;c.S.mu={files:[],idx:b.muIndex([{id:1,full_name:'Иванова Анна',short_name:'Иванова А.'}])};
    c.XLSX=c.window.XLSX={read:()=>({SheetNames:['a'],Sheets:{a:1}}),utils:{sheet_to_json:()=>sheet(f,to)}};
    c.Uint8Array=Uint8Array;c.crypto=c.window.crypto=require('crypto').webcrypto;
    await b.muPickVM({value:'x',files:[{name:'marksa.xls',arrayBuffer:async()=>new ArrayBuffer(4)}]});
    const r=c.S.mu.files[0];assert.ok(!r.err,r.err);return r.parsed;
  };
  let r=await pick('2026-12-16','2026-12-29',true);ok(!r.fatal&&r.rows.length===1&&r.total===100.5,'16–29 принят: '+r.fatal);
  r=await pick('2026-12-16','2026-12-31',true);ok(/Нужен файл за 2026-12-16 — 2026-12-29/.test(r.fatal),'16–31 отказ с нужными датами');
  r=await pick('2026-12-01','2026-12-15',true);ok(!r.fatal,'обычная половина принята');
  r=await pick('2026-12-16','2026-12-29',false);ok(!r.fatal,'без календаря решает сервер');
  r=await pick('2026-12-29','2026-12-16',true);ok(!!r.fatal,'перевёрнутые даты отказ');
  console.log('pay-periods-v252: '+n+' ok');
})().catch(e=>{console.error(e);process.exit(1)});
