// Lokasi dan data operasional per skenario. Tidak ada panggilan ke layanan eksternal.
let siteIndex=0,siteTab=0
const siteTabs=['Ringkasan','Kru & alat','Gudang site','Kas & LPJ','Laporan mandor','Progres & BAST']
const siteModes=['Full onsite','Hybrid','Bengkel + pemasangan','Jasa tenaga kerja','Pasokan saja']
function siteModel(code,city,project,pic,budget,contract,weight,mode=0){
  return {code,city,project,pic,budget,contract,weight,mode,plan:70,progress:0,
    address:city+' · area proyek',zone:'WIB',crew:[],tools:[],po:[],bins:{},ledger:[],expenses:[],advance:0,cash:0,
    reports:[],changes:[],incidents:[],safety:false,qc:false,bast:false,closed:false}
}
function initSites(){
  siteIndex=0;siteTab=0
  s.field={sites:[siteModel('SMG-01','Semarang','JTG-01','Agus',102000000,132000000,60),
    siteModel('SLO-02','Solo','JTG-01','Nina',68000000,88000000,40,1)],moves:[],offline:false,seq:0}
}
const site=()=>s.field.sites[siteIndex]
const siteList=()=>s.field.sites
const siteSum=(a,fn)=>a.reduce((v,r)=>v+fn(r),0)
const siteRef=()=>site().code+'-'+(++s.field.seq)
const siteLabel=x=>esc(x.city)+' · '+x.code
const siteBusy=(id,day)=>siteList().some(x=>x.crew.some(c=>c.id===id&&!c.back&&c.from<=day&&c.to>=day))
const siteStock=x=>siteSum(Object.values(x.bins),b=>b.value)
const siteInventoryValue=()=>siteSum(siteList(),siteStock)+siteSum(s.field.moves.filter(m=>!m.done),m=>m.value)
function siteExport(data){
  for(const x of siteList())for(const [i,b] of Object.entries(x.bins)){
    const p=invItem(i)
    data.push([p.code,p.name,p.unit,x.code,b.qty,0,b.qty,b.value])
  }
  for(const m of s.field.moves.filter(m=>!m.done)){
    const p=invItem(m.i)
    data.push([p.code,p.name,p.unit,'Transit '+m.ref,m.qty,0,0,m.value])
  }
}
const siteCost=x=>siteSum(x.expenses.filter(e=>e.done&&e.kind!==5),e=>e.amount)+siteSum(x.ledger,r=>r.cost||0)+hrTotal(s.hr.shifts.filter(r=>r.site===x.code))
const sitePending=x=>siteSum(x.expenses.filter(r=>!r.done),r=>r.amount)
const siteIncome=x=>x.contract+siteSum(x.changes.filter(c=>c.ok),c=>c.sell)
const siteBudget=x=>x.budget+siteSum(x.changes.filter(c=>c.ok),c=>c.cost)
const siteCommit=x=>siteSum(x.po.filter(o=>o.ok),o=>(o.qty-o.received)*o.price)
const siteEac=x=>x.closed?siteCost(x):siteCost(x)+siteCommit(x)+siteStock(x)+(x.remaining??Math.max(0,siteBudget(x)*(100-x.progress)/100-siteCommit(x)-siteStock(x)))
const siteStatus=x=>x.closed?'Ditutup':x.bast?'Demobilisasi':x.incidents.some(r=>!r.done)?'Ditunda':x.safety?'Aktif':x.crew.length?'Mobilisasi':'Rencana'
const siteStep=(x,n)=>'siteOpen('+siteList().indexOf(x)+','+n+')'
function siteOpen(n,t=0){siteIndex=n;siteTab=t;go(17)}
function siteGo(t){siteOpen(siteIndex,t)}
function siteDone(ref,detail,role='Mandor'){site().updated=new Date().toISOString();saved(ref,role,site().code+' · '+detail)}
function siteShortcut(){
  const t=({1:4,2:0,3:2,4:2,6:5,7:3,8:0,15:1,16:1})[page]
  return '<div class="row sitebar"><b>'+icon(17)+' Proyek onsite</b>'+siteList().map(x=>link(siteLabel(x)+' →',siteStep(x,t))).join('')+'</div>'
}
function siteSummary(){
  return box('Proyek luar kota',table(['Lokasi','Metode','Kru di site','Progres','Kas fisik','Status',''],siteList().map(x=>[
    siteLabel(x),siteModes[x.mode],x.crew.filter(c=>!c.back).length,x.progress+'%',rp(x.cash),badge(siteStatus(x),!x.safety&&!x.closed),link('Buka →',siteStep(x,0))])))
}
function siteOverview(){
  const list=siteList()
  return siteSummary()+box('Tugas lokasi',list.map(x=>queue(17,siteLabel(x),esc(x.pic)+' · '+siteStatus(x),siteStep(x,[0,4,2,3][$('role').selectedIndex-11]||0))).join(''))
}
function siteNew(){
  const projects=['Proyek contoh baru',...s.leads.map((c,n)=>c.state===2?'PRJ-'+(101+n):null).filter(Boolean),...new Set(siteList().map(x=>x.project))]
  form('Lokasi kerja',invSelect('projectID','Proyek',Array.from(new Set(projects)))+field('city','Kota')+field('address','Alamat atau titik temu')+invSelect('zone','Zona waktu',['WIB','WITA','WIT'])+
    field('pic','Mandor')+invSelect('mode','Metode',siteModes)+invNum('budget','Anggaran lokasi',170000000,1)+invNum('contract','Alokasi kontrak',220000000,1)+invNum('weight','Bobot dalam proyek (%)',100,1),'siteCreate()')
}
function siteCreate(){
  const id='SITE-'+(siteList().length+1),p=+val('projectID')?$('projectID').selectedOptions[0].text:id
  const weight=+val('weight'),sum=siteSum(siteList().filter(x=>x.project===p),x=>x.weight)
  if(!val('city')||!val('pic')||!val('address'))return fail('Lengkapi kota, alamat dan mandor.')
  if(weight+sum>100)return fail('Sisa bobot proyek '+(100-sum)+'%. Pilih proyek lain bila sudah penuh.')
  const x=siteModel(id,val('city'),p,val('pic'),+val('budget'),+val('contract'),weight,+val('mode'))
  x.zone=$('zone').selectedOptions[0].text;x.address=val('address')
  siteList().push(x);siteIndex=siteList().length-1;siteTab=0;siteDone(id,'Lokasi dibuat','Project Manager')
}
function siteView(){
  const x=site(),net=siteIncome(x),forecast=siteEac(x)
  const top='<div class="row sitebar"><select aria-label="Lokasi proyek" onchange="siteOpen(+this.value)">'+siteList().map((a,n)=>'<option value="'+n+'" '+(n===siteIndex?'selected':'')+'>'+siteLabel(a)+'</option>').join('')+'</select>'+badge(siteModes[x.mode])+badge(siteStatus(x),!x.safety&&!x.closed)+'<small>'+x.project+' · '+esc(x.pic)+' · '+x.zone+'</small></div>'
  const kpi=[['Progres aktual',x.progress+'%','Rencana '+x.plan+'%',5],['Biaya aktual',rp(siteCost(x)),'RAB '+rp(siteBudget(x)),0],['Kas mandor',rp(x.cash),'LPJ tertunda '+rp(sitePending(x)),3],['Margin proyeksi',((net-forecast)/net*100).toFixed(1)+'%','EAC '+rp(forecast),5]]
  return top+'<div class=metrics>'+kpi.map(([t,v,d,n])=>'<button class=stat onclick="siteGo('+n+')"><small>'+t+'</small><div class=num>'+v+'</div><small>'+d+' ↗</small></button>').join('')+'</div>'+
    '<div class=forms>'+siteTabs.map((t,n)=>btn(t,'siteGo('+n+')',n===siteTab)).join('')+'</div>'+
    [siteDashboard,siteCrew,siteWarehouse,siteFinance,siteReports,siteClose][siteTab]()
}
function siteDashboard(){
  const x=site(),all=siteList().filter(a=>a.project===x.project),weight=siteSum(all,a=>a.weight)
  const group=siteSum(all,a=>a.weight*a.progress)/100
  return '<div class=grid>'+box('Kendali lokasi · '+esc(x.city),'<small>'+esc(x.address)+' · '+(x.updated?'Diperbarui '+new Date(x.updated).toLocaleString('id-ID'):'Belum ada aktivitas')+'</small>'+line('Kontrak lokasi',rp(siteIncome(x)))+line('Biaya terverifikasi',rp(siteCost(x)))+line('Komitmen PO',rp(siteCommit(x)))+line('Persediaan belum dipakai',rp(siteStock(x)))+line('Sisa di luar PO dan stok',rp(siteEac(x)-siteCost(x)-siteCommit(x)-siteStock(x)))+
    line('Progres gabungan '+x.project,weight===100?group.toFixed(1)+'%':'Bobot '+weight+' / 100%')+'<progress max=100 value="'+group+'"></progress>'+hint('Bobot lokasi '+x.weight+'%. '+(x.remaining==null?'Estimasi sisa menggunakan proporsi RAB. Tinjau ulang saat ada perubahan.':'Estimasi sisa sudah diisi manual.')+' Biaya mencakup upah yang telah diverifikasi meski belum dibayar.'))+
    box('Tindakan lapangan',queue(16,'Mobilisasi kru',x.crew.filter(c=>!c.back).length+' pekerja di site','siteGo(1)')+queue(4,'Kirim langsung ke lokasi',x.po.length+' pesanan','siteGo(2)')+queue(7,'Dana operasional','Uang muka '+rp(x.advance),'siteGo(3)')+queue(1,'Laporan mandor',x.reports.filter(r=>!r.ok).length+' belum disahkan','siteGo(4)')+queue(6,'QC & penutupan','Cek syarat BAST','siteGo(5)'))+'</div>'+siteSummary()
}
function siteButton(t,fn,main=false){return site().closed?'':btn(t,fn,main)}
function siteCrew(){
  const x=site()
  return box('Surat tugas langsung ke '+esc(x.city),'<div class=forms>'+(x.bast?'':siteButton('+ Tugaskan pekerja','siteAssign()',true))+link('Direktori HR','go(16)')+'</div>'+table(['Pekerja','Asal','Periode','Akomodasi','Status'],x.crew.map((c,n)=>[hrName(c.id),esc(c.origin),fmt(c.from)+' – '+fmt(c.to),esc(c.lodge),c.back?badge('Pulang'):siteButton('Catat pulang','siteReturn('+n+',false)')]))+
    '<small>Demo memakai penugasan sehari penuh sesuai tanggal lokal. Jadwal yang beririsan dengan absensi atau cuti ditolak.</small>')+
    box('Peralatan',(!x.bast?siteButton('+ Mobilisasi alat','siteTool()'):'')+table(['Alat','Kepemilikan','Target kembali','Status'],x.tools.map((a,n)=>[esc(a.name),a.rent?'Sewa · '+rp(a.rent)+'/hari':'Milik bengkel',fmt(a.until),a.back?badge('Kembali'):siteButton('Kembalikan','siteReturn('+n+',true)')])))+
    box('K3 dan kendala',badge(x.safety?'Briefing dicatat':'Briefing belum dicatat',!x.safety)+(!x.safety?siteButton('Catat briefing','siteBrief()'):'')+(!x.bast?siteButton('Laporkan insiden','siteIncident()'):'')+
    x.incidents.map((r,n)=>line(esc(r.note),r.done?esc(r.done):siteButton('Verifikasi penyelesaian','siteIncident('+n+')'))).join(''))
}
function siteAssign(){
  form('Penempatan pekerja',invSelect('personID','Karyawan',s.hr.people.map(p=>p.name+' · '+p.job))+field('origin','Asal keberangkatan')+field('from','Mulai',date(),'date')+field('to','Selesai',date(7),'date')+field('lodge','Mess / akomodasi','Lokal'),'siteAssignSave()')
}
function siteAssignSave(){
  const id=+val('personID'),from=val('from'),to=val('to')
  if(!s.hr.people[id].active||to<from||!val('origin'))return fail('Periksa pekerja aktif, asal dan rentang tanggal.')
  if(siteList().some(x=>x.crew.some(c=>!c.back&&c.id===id&&c.from<=to&&c.to>=from))||
    [...s.hr.shifts,...s.hr.leaves.filter(l=>l.state!==2)].some(r=>r.id===id&&r.date>=from&&r.date<=to))return fail('Jadwal bentrok dengan tugas site, absensi atau cuti.')
  site().crew.push({id,from,to,origin:val('origin'),lodge:val('lodge')});siteDone(siteRef(),'Penempatan '+s.hr.people[id].name,'HR')
}
function siteTool(){form('Mobilisasi alat',field('tool','Nama dan nomor alat')+invNum('rent','Sewa per hari, 0 bila milik bengkel')+field('until','Target kembali',date(7),'date'),'siteSaveTool()')}
function siteSaveTool(){
  if(!val('tool')||siteList().some(x=>x.tools.some(t=>!t.back&&t.name.toLowerCase()===val('tool').toLowerCase())))return fail('ID alat kosong atau masih dipakai.')
  site().tools.push({name:val('tool'),rent:+val('rent'),until:val('until')});siteDone(siteRef(),'Mobilisasi alat')
}
function siteReturn(n,tool){
  const a=(tool?site().tools:site().crew)[n]
  if(!tool&&site().reports.some(r=>!r.ok&&r.crew.includes(a.id)))return notify('Selesaikan laporan pekerja lebih dahulu.')
  form('Bukti kepulangan / pengembalian',field('proof','Referensi dan kondisi akhir'),'siteBack('+n+','+tool+')')
}
function siteBack(n,tool){(tool?site().tools:site().crew)[n].back=val('proof');siteDone(siteRef(),'Kembali · '+val('proof'))}
function siteBrief(){form('Briefing K3',field('proof','Referensi checklist dan pemeriksa'),'siteSaveBrief()')}
function siteSaveBrief(){site().safety=val('proof');siteDone(siteRef(),'Briefing · '+val('proof'))}
function siteIncident(n=-1){form(n<0?'Tunda pekerjaan':'Verifikasi petugas K3',field('note',n<0?'Kendala dan penanggung jawab':'Tindakan dan bukti penyelesaian'),'siteSaveIncident('+n+')')}
function siteSaveIncident(n){if(!val('note'))return fail('Isi catatan.');if(n<0)site().incidents.push({note:val('note')});else site().incidents[n].done=val('note');siteDone(siteRef(),val('note'),n<0?'Mandor':'Petugas K3')}
function siteBin(x,i){return x.bins[i]||{qty:0,value:0,client:0}}
function siteMove(x,i,qty,value,ref,note,cost=0,client=0){
  const b=siteBin(x,i);b.qty+=qty;b.value+=value;b.client+=client;x.bins[i]=b
  x.ledger.unshift({ref,note,qty:qty||client,value,i,cost})
}
const siteSKU=()=>invSelect('skuID','Bahan',s.inv.items.map(p=>p.code+' · '+p.name+' / '+p.unit))
function siteWarehouse(){
  const x=site(),out=x.bast?'':siteButton('+ PO langsung','sitePO()',true)+siteButton('Titipan pelanggan','siteClient()')
  const moves=s.field.moves.map((m,k)=>[m,k]).filter(([m])=>m.to===siteIndex||m.from===siteIndex)
  return box('Gudang · '+siteLabel(x),'<div class=forms>'+out+siteButton('Transfer material','siteTransfer()')+'</div>'+
    table(['SKU','Milik usaha','Titipan','Nilai','Tindakan'],Object.entries(x.bins).map(([i,b])=>[invItem(i).code,b.qty+' '+esc(invItem(i).unit),b.client,rp(b.value),b.client?siteButton('Kembalikan','siteClient('+i+')'):'']))+
    '<small>Pemakaian masuk melalui laporan mandor. Titipan pelanggan tidak menambah nilai persediaan usaha.</small>')+
    box('Pesanan langsung',table(['PO','SKU','Pemasok','Masuk / PO','Karantina','Aksi'],x.po.map((o,k)=>[o.ref,invItem(o.i).code,esc(o.vendor),o.received+' / '+o.qty,o.hold,
    !o.ok?siteButton('Setujui PO','siteApprovePO('+k+')'):o.received===o.qty?link('Faktur →','siteGo(3)'):(o.hold?siteButton('Periksa','siteReceipt('+k+',true)'):'')+(o.qty>o.received+o.hold?siteButton('Terima','siteReceipt('+k+',false)'):'')])))+
    box('Pengiriman',table(['Ref','Rute','SKU','Sisa transit','Status'],moves.map(([m,k])=>[m.ref,siteDest(m.from)+' → '+siteDest(m.to),invItem(m.i).code,m.qty,m.done?badge('Lengkap'):(m.to===siteIndex||m.to===-1)?siteButton('Terima','siteArrive('+k+')'):badge('Transit',true)])))+
    box('Kartu stok site',table(['Ref','SKU','Mutasi','Jumlah','Nilai'],x.ledger.map(r=>[r.ref,invItem(r.i).code,esc(r.note),r.qty,rp(r.value)])))
}
function sitePO(){form('Kirim langsung ke '+esc(site().city),siteSKU()+field('vendor','Pemasok lokal','Baja Lokal')+invNum('qty','Jumlah',10,1)+invNum('price','Harga satuan',500000,1)+field('eta','Estimasi tiba',date(1),'date'),'siteSavePO()')}
function siteSavePO(){
  const ref='PO-'+siteRef()
  if(!Number.isSafeInteger(+val('qty')*+val('price')))return fail('Nilai terlalu besar.')
  site().po.push({ref,i:+val('skuID'),qty:+val('qty'),price:+val('price'),vendor:val('vendor'),eta:val('eta'),hold:0,received:0})
  siteDone(ref,'PO langsung diajukan','Purchasing')
}
function siteApprovePO(k){
  const o=site().po[k]
  if(!confirm('Setujui '+o.ref+' senilai '+rp(o.qty*o.price)+' untuk '+site().city+'?'))return
  o.ok=true;siteDone(o.ref,'PO disetujui','Owner')
}
function siteReceipt(k,qc){
  const o=site().po[k],max=qc?o.hold:o.qty-o.received-o.hold
  form(o.ref+' · '+rp(o.price)+'/unit',field('doc',qc?'Bukti pemeriksaan':'Nomor surat jalan')+invNum('qty','Diterima',max)+(qc?'<small>Sisa ditolak dan menunggu penggantian.</small>':invNum('hold','Karantina')+invNum('reject','Ditolak')),'siteReceive('+k+','+qc+')')
}
function siteReceive(k,qc){
  const x=site(),o=x.po[k],qty=+val('qty'),hold=qc?0:+val('hold'),reject=qc?o.hold-qty:+val('reject'),doc=val('doc').toUpperCase()
  if(!doc||siteList().some(a=>a.ledger.some(r=>r.doc===doc)))return fail('Nomor bukti wajib unik.')
  if(!o.ok||reject<0||!(qty+hold+reject)||(!qc&&qty+hold+reject>o.qty-o.received-o.hold))return fail('Jumlah tidak sesuai sisa PO.')
  o.hold=qc?0:o.hold+hold;o.received+=qty
  const v=qty*o.price,ref=siteRef()
  siteMove(x,o.i,qty,v,ref,o.ref+' · '+doc+' · tahan '+hold+' · tolak '+reject)
  x.ledger[0].doc=doc
  if(v)entry(ref,'Persediaan','Penerimaan belum difakturkan',v)
  siteDone(ref,'Terima langsung '+doc,'Site Storekeeper')
}
function siteClient(i=-1){
  form(i<0?'Terima titipan':'Retur pelanggan',(i<0?siteSKU():'')+invNum('qty','Jumlah',1,1)+field('doc','Bukti serah terima'),'siteClientSave('+i+')')
}
function siteClientSave(i){
  const id=i<0?+val('skuID'):i,q=+val('qty')*(i<0?1:-1),ref=siteRef()
  if(siteBin(site(),id).client+q<0)return fail('Titipan tidak cukup.')
  siteMove(site(),id,0,0,ref,'Titipan '+val('doc'),0,q);siteDone(ref,'Mutasi titipan')
}
const siteDest=n=>n===-1?'Pusat':siteList()[n].code
function siteTransfer(){
  const choices=[['Pusat → lokasi',-1,siteIndex],['Lokasi → pusat',siteIndex,-1],...siteList().map((a,n)=>['Ke '+a.city,siteIndex,n]).filter(r=>r[2]!==siteIndex&&!siteList()[r[2]].bast)]
  form('Kirim ke transit',invSelect('route','Rute',choices.map(r=>r[0]))+siteSKU()+invNum('qty','Jumlah',1,1)+field('doc','Persetujuan kedua PIC'),'siteShip()')
  $('route')._routes=choices
}
function siteShip(){
  const [,from,to]=$('route')._routes[+val('route')],i=+val('skuID'),q=+val('qty'),x=site()
  const b=from===-1?invItem(i).bins[0]:siteBin(x,i)
  if(q>(from===-1?invFree(i,0):b.qty)||to!==-1&&siteList()[to].bast)return fail('Periksa stok bebas dan status tujuan.')
  const value=invCost(b,q),ref=siteRef()
  if(from===-1)invMove(i,0,'Kirim site',-q,-value,ref)
  else siteMove(x,i,-q,-value,ref,'Kirim ke '+siteDest(to))
  s.field.moves.push({ref,from,to,qty:q,i,value,proof:val('doc')});siteDone(ref,'Transfer ke '+siteDest(to))
}
function siteArrive(k){form('Penerimaan transit',invNum('qty','Jumlah tiba',s.field.moves[k].qty,1),'siteArriveSave('+k+')')}
function siteArriveSave(k){
  const m=s.field.moves[k],q=+val('qty')
  if(m.done||q>m.qty)return fail('Melebihi transit.')
  const v=invCost(m,q)
  if(m.to===-1)invMove(m.i,0,'Dari site',q,v,m.ref)
  else siteMove(siteList()[m.to],m.i,q,v,m.ref,'Dari '+siteDest(m.from))
  m.qty-=q;m.value-=v;m.done=m.qty===0;siteDone(m.ref,'Konfirmasi tiba')
}
const expenseTypes=['BBM','Konsumsi','Penginapan','Sewa alat','Perjalanan','Material lokal','Operasional']
function siteFinance(){
  const x=site()
  return sitePayables()+box('Uang muka mandor',line('Kas fisik',rp(x.cash))+line('Bukti belum disahkan',rp(sitePending(x)))+line('Saldo buku · 117002',rp(x.advance))+
    '<div class=forms>'+(!x.bast?siteButton('Cairkan dana','siteMoney(false)',true):'')+siteButton('Catat nota','siteExpense()')+siteButton('Setor sisa','siteMoney(true)')+'</div>')+
    box('Pertanggungjawaban',table(['Nota','Jenis','Nilai','Bukti','Status'],x.expenses.map((r,n)=>[r.ref,expenseTypes[r.kind],rp(r.amount),esc(r.doc),r.done?badge('Disahkan'):siteButton('Periksa LPJ','siteVerify('+n+')')])))+
    hint('Pencairan mengurangi bank dan menambah uang muka. Setelah nota disetujui, material lokal masuk gudang. Pengeluaran lainnya masuk biaya proyek. Dana belum disahkan tetap tercatat sebagai uang muka.')
}
function siteMoney(back){form(back?'Setor ke bank':'Pencairan disetujui finance',line('Saldo bank',rp(balance('Bank')))+invNum('amount','Jumlah',back?site().cash:1000000,1)+field('proof','Nomor persetujuan dan bukti bank'),'siteMoneySave('+back+')')}
function siteMoneySave(back){
  const x=site(),v=+val('amount'),proof=val('proof')
  if(!proof||siteList().some(a=>a.bankRefs?.includes(proof)))return fail('Referensi bank harus unik.')
  if(v>(back?x.cash:balance('Bank')))return fail('Saldo tidak mencukupi.')
  const ref=siteRef();(x.bankRefs??=[]).push(proof)
  x.advance+=back?-v:v;x.cash+=back?-v:v
  entry(ref,back?'Bank':'Uang muka mandor',back?'Uang muka mandor':'Bank',v)
  siteDone(ref,(back?'Setor ':'Cairkan ')+rp(v)+' · '+proof,'Finance')
}
function siteExpense(kind=0,amount=250000){
  form('Pengeluaran kas',invSelect('kind','Jenis',expenseTypes)+invNum('amount','Nominal nota',amount,1)+field('proof','Nomor nota unik')+'<div id=localMaterial>'+siteSKU()+invNum('qty','Jumlah barang lokal',1,1)+'</div>','siteExpenseSave()')
  $('kind').selectedIndex=kind
  $('kind').onchange=()=>{$('localMaterial').hidden=val('kind')!=='5'}
  $('kind').onchange()
}
function siteExpenseSave(){
  const x=site(),kind=+val('kind'),amount=+val('amount'),doc=val('proof').toUpperCase()
  if(!doc||siteList().some(a=>a.expenses.some(e=>e.doc===doc)))return fail('Nomor nota wajib unik.')
  if(amount>x.cash)return fail('Kas lokasi tidak cukup.')
  const ref=siteRef()
  x.cash-=amount;x.expenses.push({ref,kind,amount,doc,i:+val('skuID'),qty:+val('qty')})
  siteDone(ref,'Nota '+doc,'Site Admin')
}
function siteVerify(n){
  const x=site(),e=x.expenses[n]
  if(e.done||!confirm('Sahkan nota '+e.doc+' · '+expenseTypes[e.kind]+' senilai '+rp(e.amount)+'?'))return
  e.done=true;x.advance-=e.amount
  if(e.kind===5)siteMove(x,e.i,e.qty,e.amount,e.ref,'Pembelian lokal '+e.doc)
  entry(e.ref,e.kind===5?'Persediaan':'WIP fabrikasi','Uang muka mandor',e.amount)
  siteDone(e.ref,'LPJ disahkan','Finance')
}
function siteReports(){
  const x=site()
  return box('Laporan harian', '<div class=forms>'+(!x.bast?siteButton('+ Laporan mandor','siteDraft()',true):'')+btn(s.field.offline?'Sambungkan demo':'Simulasi luring','s.field.offline=!s.field.offline;render()')+'</div>'+
    (s.field.offline?'<div class=warn>Laporan disimpan lokal. Sambungkan demo untuk verifikasi.</div>':'')+
    table(['Tanggal','Ref','Kru','Progres lokasi','Status'],x.reports.map((r,k)=>[fmt(r.day),esc(r.doc),r.crew.length,r.progress+'%',link(r.ok?'Lihat bukti':s.field.offline?'Draf lokal':'Tinjau','siteReview('+k+')')]))+
    hint('Gunakan format contoh untuk menyiapkan draf dari pesan WhatsApp. Nama pekerja, bahan, satuan dan bukti harus diperiksa. Nota tetap diproses terpisah di Kas & LPJ.'))+
    box('Kru tersedia',x.crew.filter(c=>!c.back).map(c=>line(hrName(c.id),fmt(c.from)+' – '+fmt(c.to))).join('')||'Tugaskan kru sebelum membuat laporan.')+btn('Penugasan dan K3','siteGo(1)')
}
function siteDraft(){
  const x=site()
  const picks=x.crew.filter(c=>!c.back).map(c=>'<label><input type=checkbox class=worker value="'+c.id+'"> '+hrName(c.id)+'</label><label>Lembur (jam)<input type=number min=0 max=12 step=0.5 value=0 id="hour'+c.id+'"></label>').join('')
  form('Draf laporan · '+x.code,'<textarea id=msg placeholder="Tempel pesan mandor">Hollow 40 × 40 terpakai 2 batang. BBM Rp250.000, makan Rp400.000. Progres 65%.</textarea>'+
    ($('ai').checked?'<button type=button onclick="siteParse()">✦ Baca format contoh</button><p id=parsed></p>':'')+
    field('msgID','ID pesan / laporan','WA-'+x.code+'-'+(x.reports.length+1))+field('day','Tanggal lokasi',date(),'date')+
    '<h3>Pilih kru yang hadir</h3>'+picks+siteSKU()+invNum('qty','Pemakaian dalam satuan SKU')+
    '<label><input type=checkbox id=client> Gunakan titipan pelanggan</label>'+invNum('progress','Progres kumulatif lokasi (%)',x.progress)+field('proof','Referensi bukti volume / foto')+field('work','Pekerjaan, kendala dan rencana besok'),'siteSaveReport()','Simpan draf')
  $('day').max=date()
}
function siteParse(){
  const msg=val('msg'),q=msg.match(/terpakai\s+(\d+)\s+batang/i),p=msg.match(/progres\s+(\d+)%/i)
  if(q&&/hollow 40 × 40/i.test(msg)){$('skuID').value='0';$('qty').value=q[1]}
  if(p)$('progress').value=p[1]
  const sum=[...msg.matchAll(/Rp([0-9.]+)/g)].reduce((v,m)=>v+Number(m[1].replaceAll('.','')),0)
  $('parsed').textContent='Periksa SKU, progres lokasi dan kru. Usulan total nota '+rp(sum)+' belum dibukukan.'
}
function siteSaveReport(){
  const x=site(),day=val('day'),doc=val('msgID').toUpperCase(),crew=[...document.querySelectorAll('.worker:checked')].map(el=>+el.value)
  if(!doc||siteList().some(a=>a.reports.some(r=>r.doc===doc)))return fail('ID pesan sudah ada atau kosong.')
  if(+val('progress')>100||(!crew.length&&x.mode!==4))return fail('Pilih kru dan periksa progres 0–100%.')
  const hours=crew.map(id=>+val('hour'+id))
  x.reports.push({day,doc,crew,hours,msg:val('msg'),i:+val('skuID'),qty:+val('qty'),progress:+val('progress'),proof:val('proof'),work:val('work'),client:$('client').checked})
  siteDone(siteRef(),'Draf '+doc)
}
function siteReview(n){
  const r=site().reports[n],p=invItem(r.i)
  openModal(esc(r.doc),'<p>'+esc(r.msg)+'</p>'+line('Tanggal',fmt(r.day))+line('Bukti',esc(r.proof))+line('Uraian',esc(r.work))+
    r.crew.map((id,k)=>line(hrName(id),'Lembur '+r.hours[k]+' jam')).join('')+
    line(p.code+(r.client?' · pelanggan':''),r.qty+' '+esc(p.unit))+line('Progres',r.progress+'%')+
    (r.ok?badge('Sudah disahkan'):s.field.offline?'Menunggu koneksi simulasi':'<div class=forms>'+btn('Sahkan laporan','siteAccept('+n+')',true)+btn('Batalkan draf','siteDrop('+n+')')+'</div>')+'<p id=error class=warn></p>')
}
function siteDrop(n){
  if(site().reports[n].ok)return
  site().reports.splice(n,1);siteDone(siteRef(),'Draf dibatalkan')
}
function siteAccept(n){
  const x=site(),r=x.reports[n],b=siteBin(x,r.i)
  if(r.ok||s.field.offline||x.bast)return
  if(!r.proof||!r.work)return fail('Lengkapi bukti dan uraian pada laporan baru.')
  if(!x.safety||x.incidents.some(a=>!a.done))return fail('Periksa briefing dan insiden K3.')
  if(r.progress<x.progress||r.day>date())return fail('Periksa tanggal dan progres. Batalkan draf untuk memperbaiki.')
  if(r.qty>(r.client?b.client:b.qty))return fail('Stok di lokasi tidak mencukupi.')
  for(const id of r.crew){
    if(!s.hr.people[id].active||!x.crew.some(c=>c.id===id&&!c.back&&c.from<=r.day&&c.to>=r.day)||
      [...s.hr.shifts,...s.hr.leaves.filter(l=>l.state!==2)].some(t=>t.id===id&&t.date===r.day))return fail('Jadwal atau absensi bentrok. Periksa data HR.')
  }
  const ref=siteRef()
  if(r.qty){
    const value=r.client?0:invCost(b,r.qty)
    siteMove(x,r.i,r.client?0:-r.qty,-value,ref,'Laporan '+r.doc,value,r.client?-r.qty:0)
    if(value)entry(ref,'WIP fabrikasi','Persediaan',value)
  }
  r.crew.forEach((id,k)=>{
    const p=s.hr.people[id]
    s.hr.shifts.push({id,date:r.day,rate:p.rate,ot:p.ot,hours:r.hours[k],site:x.code,approved:true})
  })
  x.progress=r.progress;r.plan=x.plan;r.ok=true
  siteDone(ref,'Laporan disahkan · '+r.doc,'Project Manager')
}
function siteChange(){
  form('Perubahan pekerjaan',field('note','Lingkup dan dampak jadwal')+invNum('amount','Tambahan biaya')+invNum('sell','Tambahan kontrak'),'siteChangeSave()')
}
function siteChangeSave(){
  site().changes.push({note:val('note'),cost:+val('amount'),sell:+val('sell')})
  siteDone(siteRef(),'Usulan perubahan')
}
function siteSignChange(n){
  const c=site().changes[n]
  form('Perubahan · '+esc(c.note),line('Biaya',rp(c.cost))+line('Nilai jual',rp(c.sell))+field('proof',c.internal?'Referensi persetujuan pelanggan':'Referensi persetujuan owner'),'siteSaveChange('+n+')')
}
function siteSaveChange(n){
  const c=site().changes[n]
  if(!val('proof'))return fail('Isi bukti.')
  if(c.internal)c.ok=val('proof');else c.internal=val('proof')
  siteDone(siteRef(),'Persetujuan perubahan · '+val('proof'),'Project Manager')
}
function siteBlocks(x){
  const a=[]
  if(!x.bast)a.push('BAST belum sah')
  if(x.crew.some(c=>!c.back))a.push('Kru belum pulang')
  if(x.tools.some(t=>!t.back))a.push('Alat atau sewa belum selesai')
  if(x.advance||sitePending(x))a.push('Uang muka atau LPJ terbuka')
  if(Object.values(x.bins).some(b=>b.qty||b.client))a.push('Ada sisa material atau titipan')
  if(s.field.moves.some(m=>!m.done&&(siteList()[m.from]===x||siteList()[m.to]===x)))a.push('Material dalam perjalanan')
  if(x.po.some(o=>o.qty!==o.received))a.push('PO belum lengkap')
  if(x.reports.some(r=>!r.ok))a.push('Laporan tertunda')
  return a
}
function siteClose(){
  const x=site(),blocks=siteBlocks(x),points=x.reports.filter(r=>r.ok)
  return box('Rencana dan realisasi',line('Target saat ini',x.plan+'%')+'<progress value="'+x.plan+'" max=100></progress>'+line('Progres disahkan',x.progress+'%')+'<progress value="'+x.progress+'" max=100></progress>'+
    siteCurve(x)+points.map(r=>line(fmt(r.day)+' · '+esc(r.doc),r.progress+'%')).join('')+
    (!x.bast?'<div class=forms>'+btn('Tinjau estimasi','siteEstimate()')+btn('+ Perubahan','siteChange()')+'</div>':'')+
    x.changes.map((c,n)=>line(esc(c.note),c.ok?badge('Disetujui'):btn(c.internal?'Bukti pelanggan':'Bukti owner','siteSignChange('+n+')'))).join(''))+
    box('Serah terima fisik',x.bast?line('BAST',esc(x.bast)):btn('Periksa QC & BAST','siteBast()',true))+
    box('Demobilisasi',blocks.map(t=>'<p>• '+t+'</p>').join('')||(x.closed?badge('Lokasi ditutup'):btn('Tutup lokasi','siteFinish()',true)))+
    hint('Penutupan lokasi tidak melunasi tagihan. Periksa pembayaran upah di HR dan kewajiban pemasok di kantor pusat.')
}
function siteEstimate(){form('Rencana lokasi',invNum('plan','Target saat ini (%)',site().plan)+invNum('remaining','Estimasi sisa biaya di luar stok dan PO',0),'siteEstimateSave()')}
function siteEstimateSave(){if(+val('plan')>100)return fail('Maksimal 100%.');site().plan=+val('plan');site().remaining=+val('remaining');siteDone(siteRef(),'Rencana diperbarui','Project Manager')}
function siteBast(){
  const x=site()
  if(x.progress!==100||!x.safety||x.incidents.some(r=>!r.done)||x.reports.some(r=>!r.ok)||x.changes.some(c=>!c.ok))return notify('Selesaikan progres 100%, K3, laporan dan perubahan pekerjaan.')
  form('Pemeriksaan akhir',field('qc','Bukti QC lulus dan punch list selesai')+field('proof','BAST ditandatangani kedua pihak'),'siteBastSave()')
}
function siteBastSave(){if(!val('qc')||!val('proof'))return fail('Lengkapi bukti.');site().qc=val('qc');site().bast=val('proof');siteDone(siteRef(),'BAST · '+val('proof'),'Project Manager')}
function siteFinish(){if(siteBlocks(site()).length)return;site().closed=true;siteDone(siteRef(),'Lokasi ditutup','Project Manager')}

function sitePayables(){
  const orders=site().po
  if(!orders.length)return ''
  return box('Faktur pemasok site',table(['PO','Diterima','Nilai PO','Tahap'],orders.map((o,k)=>[
    o.ref,o.received+' / '+o.qty,rp(o.qty*o.price),o.payment?badge('Lunas'):!o.ok?'Menunggu PO':o.invoice?
      btn('Bayar','siteBill('+k+',true)'):btn('Cocokkan','siteBill('+k+',false)')
  ]))+'<small>Simulasi satu faktur penuh per PO, tanpa pajak. Pelunasan tetap dapat diproses oleh finance setelah site ditutup.</small>')
}
function siteBill(k,pay){
  const o=site().po[k]
  form(pay?'Pelunasan · '+esc(o.invoice):'Pencocokan · '+o.ref,line('PO / diterima',o.qty+' / '+o.received)+
    (pay?line('Saldo bank',rp(balance('Bank'))):invNum('billed','Jumlah ditagih',o.qty,1))+
    invNum('amount','Nominal',o.qty*o.price,1)+field('proof',pay?'Referensi bank':'Nomor faktur'),'siteBillSave('+k+','+pay+')',pay?'Catat pembayaran':'Setujui faktur')
}
function siteBillSave(k,pay){
  const o=site().po[k],amount=+val('amount'),proof=val('proof').toUpperCase()
  if(!o.ok||o.payment||!!o.invoice!==pay)return fail('Status pesanan telah berubah.')
  if(!proof||siteList().some(x=>x.po.some(p=>p.invoice===proof||p.payment===proof)))return fail('Nomor bukti harus unik.')
  if(o.qty!==o.received||amount!==o.qty*o.price||(!pay&&+val('billed')!==o.qty))return fail('PO, penerimaan dan faktur belum cocok. Periksa jumlah serta nilai.')
  if(pay&&amount>balance('Bank'))return fail('Saldo bank tidak cukup.')
  const ref=siteRef()
  if(pay){o.payment=proof;entry(ref,'Utang','Bank',amount)}
  else{o.invoice=proof;entry(ref,'Penerimaan belum difakturkan','Utang',amount)}
  siteDone(ref,o.ref+' · '+proof,'Finance')
}
function siteOutstanding(){
  return siteSum(siteList(),x=>siteSum(x.po.filter(o=>o.invoice&&!o.payment),o=>o.qty*o.price))
}
function siteCurve(x){
  const pts=x.reports.filter(r=>r.ok)
  if(!pts.length)return '<p class=hint>Kurva progres akan muncul setelah laporan pertama disahkan.</p>'
  const series=[{progress:0,plan:0},...pts]
  const lineFor=k=>series.map((r,i)=>(30+430*i/pts.length)+','+(140-1.2*(r[k]??x.plan))).join(' ')
  return '<svg class=chart viewBox="0 0 490 170" aria-label="Progres kumulatif menurut urutan laporan">'+[0,50,100].map(n=>'<text x="0" y="'+(144-1.2*n)+'">'+n+'</text><path d="M30 '+(140-1.2*n)+'h430" stroke="#dae5df"/>').join('')+
    '<polyline points="'+lineFor('plan')+'" stroke="#b37a1a" stroke-dasharray="5 4" fill="none" stroke-width="2"/><polyline points="'+lineFor('progress')+'" stroke="#137453" fill="none" stroke-width="3"/></svg><small>Urutan laporan · hijau aktual, putus-putus target saat laporan disahkan.</small>'
}
