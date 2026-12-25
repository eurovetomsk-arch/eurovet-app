// 2.0.49 П-1 «Счёт / смета»: поиск, цена комплекса без позиций, скидка до 30%, шифрование прайса ключом из PIN.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),rd=f=>fs.readFileSync(path.join(root,f),'utf8');
let n=0;const ok=(c,m)=>{assert.ok(c,m);n++;console.log('PASS '+m)};
const ctx={document:{addEventListener(){}},window:{},crypto:globalThis.crypto,TextEncoder,TextDecoder,btoa,atob,console,setTimeout,localStorage:{getItem(){return null},setItem(){}},
  money:x=>String(x)+' ₽',esc:s=>String(s),ruDate:d=>d,S:{view:'login'},$:()=>null,toast(){}};
ctx.window=ctx;vm.createContext(ctx);vm.runInContext(rd('scripts/price.js'),ctx);
const P=vm.runInContext('PRICE',ctx),run=c=>vm.runInContext(c,ctx);
const items=[['1','Стерилизация кошки до 5 кг','Хирургия','ед.',5200,'s'],['2','Инъекция подкожная','Терапевтические манипуляции','ед.',350,'s'],
 ['-3','УЗИ брюшной полости до 15 кг + пелёнка','Комплексы','комплект',2315,'c',[['УЗИ брюшной полости',1,'ед.',2200],['Пелёнка',1,'шт',60],['Перчатки',2,'пара',27.5]]],['4','Шприц 5 мл','Расходники','шт',15,'g']];
P.items=items.map(x=>({id:x[0],t:x[1],g:x[2],u:x[3],p:x[4],k:x[5],c:x[6]||null,lc:x[1].toLowerCase().replace(/ё/g,'е')}));
ok(run("priceFind(PRICE.items,'стерил кош','all',30)").length===1,'поиск по частям слов');
ok(run("priceFind(PRICE.items,'','Расходники',30)").length===1,'фильтр по разделу');
ok(run("priceFind(PRICE.items,'пеленка','all',30)").length===1,'ё и е не различаются');
P.number='101';
run("priceAdd('1');priceAdd('2');priceAdd('2');priceAdd('-3');priceAdd('4');priceQty('4',10)");
ok(run('priceSubtotal()')===5200+700+2315+150,'итог без скидки: 8365');
run("PRICE.bill.find(x=>x.id==='-3').off=[2]");
ok(run("priceUnit(PRICE.bill.find(x=>x.id==='-3'))")===2260,'комплекс без перчаток (2×27,5) = 2260');
ok(run('priceSubtotal()')===8310,'итог после убранной позиции');
P.disc=run('priceDiscOk(10)');
ok(run('priceBillTotal()')===7479,'скидка 10%: 8310 − 831 = 7479');
ok(run('priceDiscOk(31)')===0&&run('priceDiscOk(-5)')===0&&run('priceDiscOk(30)')===30,'скидка только до 30%');
run("priceQty('2',0)");ok(!run("PRICE.bill.some(x=>x.id==='2')"),'количество 0 убирает строку');
run("priceQty('1','0,5')");ok(run("PRICE.bill.find(x=>x.id==='1').q")===0.5,'дробное количество');
ok(/Итого: /.test(run('priceBillText()'))&&/без: Перчатки/.test(run('priceBillText()')),'текст счёта с убранной позицией');
(async()=>{
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const k1=await ctx.priceDerive('123456',salt,1000),k2=await ctx.priceDerive('654321',salt,1000);
  const box=await ctx.priceEnc(k1,JSON.stringify(items));
  ok(JSON.parse(await ctx.priceDec(k1,box)).length===4,'прайс расшифровывается верным PIN');
  let bad=false;try{await ctx.priceDec(k2,box)}catch(e){bad=true}ok(bad,'неверный PIN прайс не открывает');
  ok(!/"Стерилизация/.test(JSON.stringify(box)),'в хранилище нет открытого текста');
  const src=rd('scripts/price.js');
  ok(!/prime_cost|party_accounts/.test(src),'закупочные цены не попадают в приложение');
  ok(/PRICE_TTL=14\*864e5/.test(src)&&/PRICE_MAX_TRIES=5/.test(src),'14 дней и 5 попыток');
  const cfg=rd('config.js');ok(/price_calc:true/.test(cfg)&&['head','admin','doctor','assistant_clinical','assistant_tech'].every(r=>new RegExp(r+":Object\\.freeze\\(\\[[^\\]]*'price_calc'").test(cfg)),'плитка у всех нужных ролей');
  const v=/appVer:'([^']+)'/.exec(rd('scripts/common.js'))[1];ok(v===rd('sw.js').match(/BUILD='([^']+)'/)[1]&&rd('sw.js').includes('"scripts/price.js"')&&/scripts\/price\.js\?v=\d+/.test(rd('index.html')),'версия и оболочка совпадают, price.js в оболочке');
  console.log('ALL PASS '+n);
})().catch(e=>{console.error(e);process.exit(1)});
