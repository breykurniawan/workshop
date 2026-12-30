const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {mkdirSync}=require('node:fs')
mkdirSync(path.join(__dirname,'artifacts'),{recursive:true})
;(async()=>{
const b=await require('./browser.cjs')()
const errors=[]
try{
const p=await b.newPage({viewport:{width:1360,height:900}});p.on('pageerror',e=>errors.push(e));p.setDefaultTimeout(10000)
await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href)
await p.getByText('Inventori',{exact:true}).first().click()
await p.screenshot({path:path.join(__dirname,'artifacts','workshop-review.png')})
await p.getByText('Kelola →',{exact:true}).first().click()
await p.locator('dialog').getByText('Pembelian',{exact:true}).click()
await p.fill('#qty','6');await p.fill('#price','550000');await p.getByText('Ajukan PR',{exact:true}).click()
console.log(await p.evaluate(()=>{
const check=(v,t)=>{if(!v)throw Error(t)}
const reconcile=()=>check(invValue()===balance('Persediaan'),'reconcile '+invValue()+' '+balance('Persediaan'))
const set=(k,v)=>$(k).value=v
check(s.inv.orders.length===1,'order')
invApprove(0);invApprove(0);invReview(0);set('doc','SJ-1');set('ok',5);set('quar',1);invReceive(0);reconcile()
invQC(0);set('ok',1);invResolve(0);reconcile()
const b=s.inv.items[0].bins[0]
check(b.qty===10&&b.value===5300000,'average')
invAction(0,0);set('qty',3);invApply(0,0);invUse(0);invConsume(0);reconcile();check(b.value===3710000,'issue')
invReturn(0,false);set('reason','test');invReverse(0,false);reconcile();check(b.value===4240000,'return')
invAction(0,2);set('qty',2);invApply(0,2);reconcile();invArrival(0);set('qty',1);invArrived(0);reconcile();invArrival(0);invArrived(0);reconcile()
invAction(0,4);set('waste',5);invApply(0,4);reconcile();check(s.inv.items.at(-1).length===195,'cut')
invAction(0,3);set('qty',4);set('reason','test');invApply(0,3);invCheck(0);set('approver','test');invAdjust(0);reconcile()
invReturn(0,true);set('reason','test');invReverse(0,true);reconcile()
check(b.qty===3,'remaining')
invNew();set('sku','EX');set('itemName','Test');set('vendor','demo');invCreate();check(s.inv.items.at(-1).code==='EX','new')
resetDemo(13);return 'Inventory OK'
}))
console.log(await p.evaluate(()=>{
const check=(v,t)=>{if(!v)throw Error(t)}
for(let n=0;n<18;n++){go(n);check($('app').textContent.length>25,'empty '+n)}
for(let n=0;n<15;n++){$('role').selectedIndex=n;go(0)}
resetDemo(0);moveStock();receiveStock();restoreStock()
for(let n=0;n<24;n++){go(steps[n][1]);if(n===17){rejectQC();$('confirm').checked=true;next()}if($('confirm'))$('confirm').checked=true;if(n===21){partial();$("confirm").checked=true}next();check(s.i===n+1,'step '+n)}
check(calc().cost===8200000,'cost')
go(14);pbbStep(0);$('evidence').value='doc';savePbb(0);pbbStep(0);$('evidence').value='payment';savePbb(0);check(balance('Utang PBB')===0,'pbb')
go(13);for(let i=0;i<3;i++){taxStep(0);$('evidence').value='bukti';taxSave(0)}
go(11);addLead();$('name').value='Demo';$('phone').value='081111111111';$('need').value='Kanopi';createLead();qualify(2);check(s.leads[2].state===1,'crm');resetDemo(13);return 'flow ok'
}))
await p.selectOption("#role",{label:"Owner"})
await p.getByText('Pilih skenario',{exact:true}).click()
await p.getByText('Mulai dari pesan',{exact:true}).click()
await p.getByText('Tinjau permintaan Rina',{exact:true}).click()
await p.getByText('Kualifikasi prospek',{exact:true}).click()
await p.locator('#confirm').check()
await p.getByText('Sahkan survei & konversi ke proyek',{exact:true}).click()
await p.reload()
if(await p.evaluate(()=>s.i)!==2)throw Error('state lost')
await p.evaluate(()=>resetDemo(13))
await p.getByText('SDM & HR',{exact:true}).click()
await p.getByText('+ Karyawan',{exact:true}).click()
await p.fill('#person','Test');await p.fill('#job','Welder');await p.locator('dialog .main').click()
await p.getByText('Absensi & lembur',{exact:true}).click()
await p.getByText('Sahkan',{exact:true}).click()
await p.getByText('Penggajian',{exact:true}).click()
await p.getByText('Tinjau',{exact:true}).click()
await p.getByText('Setujui & bukukan',{exact:true}).click()
await p.getByText('Bayar',{exact:true}).click()
await p.fill('#evidence','B1');await p.locator('dialog .main').click()
await p.reload()
console.log(await p.evaluate(()=>{
if(balance('Bank')!==7565000||balance('Utang gaji')!==0||hrPending().length||s.hr.people.length!==5)throw Error('payroll')
hrOpen(2);hrPick(true);$('reason').value='test';hrRecord(true);if(!$('error').textContent)throw Error('overlap');closeModal()
hrDecide(0,1);hrOpen(3);hrSlip(0);closeModal()
for(let n=0;n<4;n++)hrOpen(n)
resetDemo(13);return 'HR OK'}))
p.on('dialog',d=>d.accept())
await p.getByText('Proyek onsite',{exact:true}).click()
await p.getByText('Kru & alat',{exact:true}).click()
await p.getByText('+ Tugaskan pekerja',{exact:true}).click()
await p.selectOption('#personID','3');await p.fill('#origin','Solo');await p.locator('dialog .main').click()
console.log(await p.evaluate(()=>{
const set=(id,v)=>$(id).value=v, check=(c,t)=>{if(!c)throw Error(t)}
const recon=()=>check(invValue()===balance('Persediaan'),'inventory mismatch')
check(site().crew.length===1,'crew')
siteBrief();set('proof','K3');siteSaveBrief()
siteOpen(1,1);siteAssign();set('personID','3');set('origin','Bandung');siteAssignSave();check($('error').textContent,'overlap');closeModal()
siteOpen(0,2);sitePO();siteSavePO();siteApprovePO(0)
siteReceipt(0,false);set('doc','SJ01');set('qty',8);set('hold',2);siteReceive(0,false)
check(siteBin(site(),0).qty===8&&invItem(0).bins[0].qty===4,'direct');recon()
siteGo(3);siteBill(0,false);set('proof','INV1');siteBillSave(0,false);check(!site().po[0].invoice,'reject mismatch');closeModal();siteGo(2);siteReceipt(0,true);set('doc','qc1');siteReceive(0,true);recon()
siteGo(3);siteMoney(false);set('proof','test');siteMoneySave(false);siteExpense();set('proof','not1');siteExpenseSave();siteVerify(0)
check(site().advance===750000&&site().cash===750000,'lpj')
siteGo(4);siteDraft();siteParse();document.querySelector('.worker').checked=true;set('proof','foto');set('work','uji');set('progress',100);siteSaveReport()
siteReview(0);siteAccept(0);recon();check(site().progress===100&&siteCost(site())===1440000,'report '+siteCost(site()))
siteGo(5);siteBast();set('proof','BAST');set('qc','QC');siteBastSave();siteFinish();check(!site().closed,'blocked')
siteGo(2);siteTransfer();set('route','1');set('qty',8);set('doc','PIC');siteShip();recon();siteArrive(0);siteArriveSave(0);recon()
siteGo(3);siteMoney(true);set('proof','kembali');siteMoneySave(true);check(balance('Uang muka mandor')===0,'saldo')
siteGo(1);siteReturn(0,false);set('proof','pulang');siteBack(0,false);siteGo(5);siteFinish();check(site().closed,'close')
siteGo(3);siteBill(0,false);set('proof','INV1');siteBillSave(0,false);check(siteOutstanding()===5000000,'AP');siteBill(0,true);set('proof','PAY01');siteBillSave(0,true);check(!siteOutstanding(),'AP paid');recon();return 'onsite OK'
}))
await p.setViewportSize({width:390,height:844});console.log(await p.evaluate(()=>{let overflow=[];for(let n=0;n<6;n++){siteGo(n);if(document.documentElement.scrollWidth>390)overflow.push('site'+n)}for(let k=0;k<7;k++){invSwitch(k);if(document.documentElement.scrollWidth>390)overflow.push(['tab'+k,document.documentElement.scrollWidth])}for(let n=0;n<18;n++){go(n);if(document.documentElement.scrollWidth>390)overflow.push([n,document.documentElement.scrollWidth])}return overflow}))
if(errors.length)throw new AggregateError(errors,'Kesalahan JavaScript pada prototipe')
}finally{await b.close()}})().catch(error=>{
  console.error(error)
  process.exitCode=1
})
