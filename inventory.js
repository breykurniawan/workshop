// Persediaan umum dicatat per SKU dan lokasi. SK-01 mengikuti dokumen kasus terpandu.
let invTab=0,invQuery='',invLoc='all',invFilter='all'
const warehouses=['Utama','Kedua']
const invTabs=['Stok','Pembelian','Reservasi & WO','Transfer','Opname','Mutasi','Proyek Rina']
const invUnit=(code,name,unit,qty,cost,min,length=0)=>({
  code,name,unit,min,length,pack:1,lead:3,use:0,supplier:'Baja Jaya',
  bins:[{qty,value:qty*cost},{qty:0,value:0}]
})
function initInv(){
  invTab=0;invQuery='';invLoc='all';invFilter='all'
  s.inv={items:[
    invUnit('HL-40','Hollow 40 × 40 · 6 m','batang',4,500000,5,600),
    invUnit('PL-02','Pelat baja 2 mm','lembar',8,310000,3),
    invUnit('EL-26','Elektroda E6013','kotak',3,85000,4),
    invUnit('CT-01','Cat dasar besi','kaleng',12,95000,4),
    invUnit('BT-10','Baut M10','buah',120,2500,40),
    invUnit('GR-04','Mata gerinda 4 inci','buah',20,17000,6)
  ],log:[],orders:[],holds:[],issues:[],transfers:[],counts:[],receipts:[]}
  s.inv.items.forEach((p,i)=>{
    const b=p.bins[0],ref='INV-AWAL-'+(i+1)
    entry(ref,'Persediaan','Modal awal',b.value)
    invLog(i,0,'Saldo awal',b.qty,b.value,ref)
  })
}
const invItem=i=>s.inv.items[i]
const invSum=(rows,key)=>rows.reduce((v,r)=>v+r[key],0)
const invHold=(i,w)=>invSum(s.inv.holds.filter(r=>r.i===i&&r.w===w),'left')
const invFree=(i,w)=>invItem(i).bins[w].qty-invHold(i,w)
const invTravel=i=>s.inv.transfers.filter(r=>r.i===i&&!r.done)
const invDue=o=>o.state===2?o.qty-o.received:0
const invSupply=i=>s.inv.orders.filter(o=>o.i===i&&o.eta<=date(invItem(i).lead)).reduce((v,o)=>v+invDue(o),0)
const invPoint=p=>p.min+Math.ceil(p.use*p.lead)
const invCritical=i=>!invItem(i).offcut&&invFree(i,0)+invFree(i,1)+invSupply(i)<=invPoint(invItem(i))
const invLow=()=>s.inv.items.filter((p,i)=>invCritical(i)).length
const invValue=()=>siteInventoryValue()+calc().stock*500000+s.inv.items.reduce((v,p,i)=>v+invSum(p.bins,'value')+invSum(invTravel(i),'value'),0)
const invRef=()=> 'INV-'+String(s.inv.log.length+1).padStart(4,'0')
function invLog(i,w,kind,qty,value,ref=invRef(),source=''){
  const b=invItem(i).bins[w]
  s.inv.log.unshift({i,w,kind,qty,value,ref,source,date:date(),balance:b.qty,total:b.value})
  return ref
}
function invMove(i,w,kind,qty,value,source=''){
  const b=invItem(i).bins[w]
  b.qty+=qty;b.value+=value
  return invLog(i,w,kind,qty,value,invRef(),source)
}
const invCost=(b,q)=>q===b.qty?b.value:Math.round(b.value*q/b.qty)
function invDone(ref,t,role='Gudang'){saved(ref,role,t)}
function invSwitch(n){invTab=n;go(4)}
function invNum(id,title,n=0,min=0){return '<label>'+title+'<input id="'+id+'" type=number required min='+min+' max=1000000000 step=1 value="'+n+'"></label>'}
function invSelect(id,label,opts){return '<label>'+label+'<select required id="'+id+'">'+opts.map((t,n)=>'<option value="'+n+'">'+esc(t)+'</option>').join('')+'</select></label>'}
function invForm(title,html,fn,name='Simpan'){
  form(title,html,fn,name)
}
function invNew(){
  invForm('Tambah barang',field('sku','Kode SKU')+field('itemName','Nama dan spesifikasi')+field('unit','Satuan dasar','batang')+invNum('length','Panjang per unit (cm), 0 bila tanpa potongan')+field('vendor','Pemasok')+invPlanFields({min:0,use:0,lead:3,pack:1}),'invCreate()')
}
function invPlanFields(p){
  return invNum('safe','Stok pengaman',p.min)+invNum('use','Pemakaian per hari',p.use)+invNum('lead','Waktu pasok (hari)',p.lead)+invNum('pack','Kelipatan beli',p.pack,1)
}
function invReadPlan(p){
  Object.assign(p,{min:+val('safe'),use:+val('use'),lead:+val('lead'),pack:+val('pack'),supplier:val('vendor')})
}
function invCreate(){
  const code=val('sku').toUpperCase()
  if(!/^[A-Z0-9][A-Z0-9_-]{0,24}$/.test(code)||code==='SK-01'||code.startsWith('OFF-')||s.inv.items.some(p=>p.code===code))return fail('Kode tidak valid, sudah terpakai atau dicadangkan.')
  if(!val('itemName')||!val('unit')||!val('vendor'))return fail('Lengkapi nama, satuan dan pemasok.')
  const p=invUnit(code,val('itemName'),val('unit'),0,0,0,+val('length'))
  invReadPlan(p)
  s.inv.items.push(p);invQuery='';invLoc='all';invFilter='all';invTab=0
  invDone(code,'Barang baru · '+p.name)
}
function invPlan(i){
  const p=invItem(i)
  invForm('Atur '+p.code,field('vendor','Pemasok',p.supplier)+invPlanFields(p),'invUpdate('+i+')')
}
function invUpdate(i){
  if(!val('vendor'))return fail('Pemasok wajib diisi.')
  invReadPlan(invItem(i));invDone(invItem(i).code,'Parameter pembelian diubah')
}
function invView(){
  const diff=invValue()-balance('Persediaan'),tr=s.inv.transfers.filter(t=>!t.done).length+(s.transit?1:0)
  const cards=[['Nilai persediaan',rp(invValue()),'Termasuk transit',5],['Jenis barang',s.inv.items.length+1,'SKU terdaftar',0],['Perlu ditinjau',invLow(),'Titik pesan ulang',0],['Dalam transit',tr,'Transfer terbuka',3]]
  const bar='<div class=metrics>'+cards.map(([k,v,d,n],i)=>'<button class=stat onclick="invFilter=\''+(i===2?'low':'all')+'\';invLoc=\'all\';invQuery=\'\';invSwitch('+n+')"><div class=row>'+k+'<span class=iconbox>'+icon([12,4,3,6][i])+'</span></div><div class=num>'+v+'</div><small>'+d+' ↗</small></button>').join('')+'</div>'
  const current=steps[s.i]?.[1]===4
  return bar+siteShortcut()+(diff?'<div class=warn>Selisih buku besar '+rp(diff)+'</div>':'')+
    (current&&invTab!==6?'<div class="hint row"><span><b>PO-01 · Rina</b> &nbsp; '+steps[s.i][4]+'</span>'+btn('Proses penerimaan →','invSwitch(6)',true)+'</div>':'')+
    '<div class=forms>'+invTabs.map((t,n)=>btn(t,'invSwitch('+n+')',invTab===n)).join('')+'</div>'+
    [invList,invPurchases,invReserved,invTransfers,invCounts,invHistory,invProject][invTab]()
}
function invList(){
  return box('Ketersediaan bahan','<div class=forms><input placeholder="Cari SKU atau nama…" aria-label="Cari SKU" value="'+esc(invQuery)+'" oninput="invQuery=this.value;invRefresh()"><select aria-label="Lokasi" onchange="invLoc=this.value;invRefresh()">'+[['all','Semua gudang'],['0','Utama'],['1','Kedua']].map(([v,t])=>'<option value="'+v+'" '+(invLoc===v?'selected':'')+'>'+t+'</option>').join('')+'</select>'+btn(invFilter==='low'?'Tampilkan semua':'Stok kritis','invToggle()')+'</div><div id=stockList>'+invRows()+'</div><small>Fisik per gudang tidak mencakup transit. Batas pesan ulang dihitung lintas lokasi. SK-01 dikelola melalui proyek Rina.</small>')
}
function invToggle(){invFilter=invFilter==='low'?'all':'low';render()}
function invRefresh(){$('stockList').innerHTML=invRows()}
function invRows(){
  const rows=[],loc=invLoc==='all'?[0,1]:[+invLoc]
  const match=t=>t.toLowerCase().includes(invQuery.toLowerCase())
  if(invFilter!=='low'&&match('SK-01 Profil kanopi Rina')){
    const {stock,reserved}=calc(),qty=loc.reduce((v,w)=>v+(w?s.other:stock-s.other-s.transit),0),held=loc.includes(0)?reserved:0
    rows.push(['SK-01','Profil kanopi · Rina',qty+' batang',held,qty-held,rp(qty*500000),badge('Proyek'),link('Buka','invSwitch(6)')])
  }
  s.inv.items.forEach((p,i)=>{
    if(!match(p.code+' '+p.name)||invFilter==='low'&&!invCritical(i))return
    const bins=loc.map(w=>p.bins[w]),qty=invSum(bins,'qty'),held=loc.reduce((v,w)=>v+invHold(i,w),0)
    rows.push([p.code,esc(p.name),qty+' '+esc(p.unit),held,qty-held,rp(invSum(bins,'value')),invCritical(i)?badge('Kritis',true):badge('Cukup'),link('Kelola →','invCard('+i+')')])
  })
  return rows.length?table(['SKU','Material','Fisik','Reservasi','Bebas','Nilai','Status',''],rows):'<p>Tidak ada barang yang cocok.</p>'
}
function invCard(i){
  const p=invItem(i)
  const actions=[['Pembelian','invPR('+i+')'],['Reservasi','invAction('+i+',0)'],['Keluar ke WO','invAction('+i+',1)'],['Transfer','invAction('+i+',2)'],['Opname','invAction('+i+',3)'],['Atur batas','invPlan('+i+')']]
  if(p.offcut)actions.shift()
  if(p.length)actions.push(['Potong','invAction('+i+',4)'])
  openModal(p.code+' · '+esc(p.name),'<small>'+esc(p.supplier)+' · '+esc(p.unit)+'</small>'+table(['Lokasi','Fisik','Bebas','Rata-rata'],p.bins.map((b,w)=>[warehouses[w],b.qty,invFree(i,w),b.qty?rp(b.value/b.qty):'—']))+
    line('Transit',invSum(invTravel(i),'qty'))+line('Titik pesan ulang',invPoint(p))+line('PO tiba tepat waktu',invSupply(i))+
    '<div class=forms>'+actions.map(([label,f],n)=>btn(label,f,n===0)).join('')+'</div><h3>Kartu stok</h3>'+invLedger(s.inv.log.filter(r=>r.i===i)))
}
function invProject(){
  return '<div class=cols><div>'+task()+view()+box('Transfer SK-01',line('Utama',calc().stock-s.transit-s.other)+line('Kedua',s.other)+line('Transit',s.transit)+'<div class=forms>'+btn('Kirim 1 batang','moveStock()')+btn('Terima transit','receiveStock()')+btn('Kembalikan','restoreStock()')+'</div>')+'</div><div>'+context()+'</div></div>'
}
function invPR(i){
  const p=invItem(i),open=s.inv.orders.filter(o=>o.i===i&&o.state<3)
  if(open.length)return openModal('Pesanan masih terbuka','<p>Periksa '+open[0].ref+' sebelum membuat permintaan baru.</p>'+btn('Buka pembelian','closeModal();invSwitch(1)'))
  const suggest=Math.max(p.pack,Math.ceil((invPoint(p)+1-invFree(i,0)-invFree(i,1))/p.pack)*p.pack)
  invForm('Permintaan · '+p.code,hint('Usulan '+suggest+' '+esc(p.unit)+' untuk melewati batas pesan ulang '+invPoint(p)+'.')+invSelect('locationID','Tujuan',warehouses)+invNum('qty','Jumlah',suggest,1)+invNum('price','Harga per '+esc(p.unit),Math.round(p.bins[0].value/(p.bins[0].qty||1)),1)+field('eta','Estimasi tiba',date(p.lead),'date'),'invOrder('+i+')','Ajukan PR')
}
function invOrder(i){
  const qty=+val('qty'),price=+val('price'),p=invItem(i)
  if(!Number.isSafeInteger(qty*price)||qty%p.pack)return fail('Periksa nominal dan kelipatan pembelian '+p.pack+'.')
  const ref='PR-G'+(s.inv.orders.length+1)
  s.inv.orders.push({ref,i,price,qty,w:+val('locationID'),supplier:p.supplier,eta:val('eta'),state:0,received:0,quarantine:0})
  invTab=1;invDone(ref,'Pengajuan '+p.code,'Purchasing')
}
function invPurchases(){
  const orders=s.inv.orders.map((o,k)=>[o.ref+(o.state>=2&&o.state<4?'<br>PO-G'+(k+1):''),invItem(o.i).code+' · '+esc(o.supplier),fmt(o.eta),o.received+' / '+o.qty,rp(o.price*o.qty),badge(['PR diajukan','PR disetujui','PO aktif','Lengkap','Dibatalkan'][o.state],o.state<3),
    (o.state<3?btn(['Setujui PR','Sahkan PO','Terima'][o.state],'invReview('+k+')'):'')+(o.state<2?link('Batalkan','invCancel('+k+')'):'')+(o.quarantine?btn('QC · '+o.quarantine,'invQC('+k+')'):'')])
  const receipts=s.inv.receipts.map((r,k)=>[r.ref,esc(r.doc),invItem(r.i).code,r.qty,r.returned,rp(r.price),r.qty>r.returned?link('Retur','invReturn('+k+',true)'):'Selesai'])
  return box('Permintaan & PO gudang',btn('+ Pilih material','invSwitch(0)')+(orders.length?table(['Nomor','Material / pemasok','Estimasi','Diterima','Total','Status','Tindakan'],orders):'<p>Gunakan Kelola → Pembelian pada kartu stok untuk mengajukan PR.</p>')+
    '<p class=hint>Setelah PR dan PO disahkan, terima barang per surat jalan. Nilai masuk dicatat pada akun penerimaan belum difakturkan. Pembayaran pemasok umum berada di luar simulasi ini.</p>')+
    box('Penerimaan pemasok',receipts.length?table(['Bukti','Surat jalan','SKU','Masuk','Retur','Harga',''],receipts):'Belum ada penerimaan stok umum.')
}
function invCancel(k){
  const o=s.inv.orders[k];if(o.state>=2)return
  o.state=4;invDone(o.ref,'Permintaan dibatalkan','Owner')
}
function invReview(k){
  const o=s.inv.orders[k],remaining=o.qty-o.received-o.quarantine
  if(o.state<2){
    openModal(o.ref+' · '+invItem(o.i).code,line('Pemasok',esc(o.supplier))+line('Lokasi',warehouses[o.w])+line('Jumlah × harga',o.qty+' × '+rp(o.price))+line('Komitmen',rp(o.qty*o.price))+btn(o.state?'Sahkan PO':'Setujui PR','invApprove('+k+')',true));return
  }
  if(remaining<=0)return notify('Selesaikan pemeriksaan karantina terlebih dahulu.')
  invForm('PO-G'+(k+1)+' · '+invItem(o.i).code,line('Sisa dapat diterima',remaining)+field('doc','Nomor surat jalan')+invNum('ok','Layak diterima',remaining)+invNum('quar','Karantina')+invNum('reject','Ditolak'),'invReceive('+k+')','Bukukan')
}
function invApprove(k){
  const o=s.inv.orders[k];if(o.state>=2)return
  o.state++;invDone(o.ref,o.state===1?'PR disetujui':'PO-G'+(k+1)+' disahkan','Owner')
}
function invReceive(k){
  const o=s.inv.orders[k],doc=val('doc').toUpperCase(),ok=+val('ok'),quar=+val('quar'),rej=+val('reject'),qty=ok+quar+rej
  if(!doc||s.inv.receipts.some(r=>r.doc===doc))return fail('Nomor surat jalan wajib unik.')
  if(!qty||qty>o.qty-o.received-o.quarantine)return fail('Jumlah harus positif dan tidak melebihi sisa PO.')
  o.quarantine+=quar
  invBook(k,ok,doc,'Karantina '+quar+', ditolak '+rej)
}
function invBook(k,qty,doc,note){
  const o=s.inv.orders[k],value=qty*o.price
  const ref=invMove(o.i,o.w,'Penerimaan',qty,value,'PO-G'+(k+1)+' · '+doc+' · '+note)
  if(qty)entry(ref,'Persediaan','Penerimaan belum difakturkan',value)
  s.inv.receipts.push({i:o.i,w:o.w,price:o.price,k,qty,returned:0,doc,ref})
  o.received+=qty;o.state=o.received===o.qty?3:2
  invDone(ref,doc+' · '+note)
}
function invQC(k){
  const o=s.inv.orders[k]
  invForm('Hasil pemeriksaan',line('Karantina',o.quarantine)+invNum('ok','Jumlah lolos',o.quarantine)+'<small>Sisa ditolak dan menunggu penggantian pemasok.</small>','invResolve('+k+')')
}
function invResolve(k){
  const o=s.inv.orders[k],ok=+val('ok')
  if(ok>o.quarantine||!o.quarantine)return fail('Periksa jumlah karantina.')
  const rejected=o.quarantine-ok;o.quarantine=0
  invBook(k,ok,'QC-'+invRef(),'Lolos QC, ditolak '+rejected)
}
function invAction(i,type){
  const p=invItem(i),title=['Reservasi','Pengeluaran','Transfer','Opname','Potong satu unit'][type]
  let extra=type===4?line('Panjang awal',p.length+' cm')+invNum('used','Terpakai (cm)',Math.floor(p.length*2/3),1)+invNum('waste','Susut (cm)',0):invNum('qty',type===3?'Jumlah hitung fisik':'Jumlah',type===3?0:1,type===3?0:1)
  if([0,1,4].includes(type))extra+=field('wo','Referensi pekerjaan stok umum','WO-G01')
  if(type===3)extra+=field('reason','Catatan hitung')
  invForm(title+' · '+p.code,invSelect('locationID',type===2?'Asal · tujuan otomatis gudang lain':'Lokasi',warehouses)+extra,'invApply('+i+','+type+')')
  if(invLoc!=='all')$('locationID').value=invLoc
}
function invApply(i,type){
  const w=+val('locationID'),p=invItem(i),b=p.bins[w],q=type===4?1:+val('qty'),wo=$('wo')?val('wo').toUpperCase():''
  if($('wo')&&(!wo||wo==='WO-01'))return fail('Gunakan WO stok umum. WO-01 khusus kasus Rina.')
  if(type===3){
    if(!val('reason'))return fail('Isi catatan hitung.')
    if(s.inv.counts.some(r=>r.i===i&&r.w===w&&!r.state))return fail('Masih ada opname terbuka.')
    const ref='OP-'+(s.inv.counts.length+1)
    s.inv.counts.push({ref,i,w,q,book:b.qty,value:b.value,mark:s.inv.log.length,reason:val('reason'),state:q===b.qty?1:0})
    invTab=4;return invDone(ref,'Hasil hitung '+p.code)
  }
  if(q>invFree(i,w))return fail('Stok bebas tidak cukup. Periksa lokasi dan reservasi.')
  const cost=invCost(b,q)
  if(type===0){
    const ref='RSV-'+(s.inv.holds.length+1)
    s.inv.holds.push({ref,i,w,wo,left:q,qty:q});invTab=2;return invDone(ref,'Reservasi '+wo)
  }
  if(type===1)return invIssue(i,w,q,wo)
  if(type===2){
    const ref=invMove(i,w,'Kirim transit',-q,-cost,warehouses[1-w])
    s.inv.transfers.push({ref,i,w,qty:q,value:cost,sent:q,initial:cost,done:false});invTab=3
    return invDone(ref,'Dikirim ke '+warehouses[1-w])
  }
  const used=+val('used'),waste=+val('waste'),left=p.length-used-waste
  if(left<0)return fail('Terpakai dan susut melebihi panjang awal.')
  const keep=Math.round(cost*left/p.length),loss=Math.min(cost-keep,Math.round(cost*waste/p.length)),charge=cost-keep-loss
  const ref=invMove(i,w,'Potong',-1,-cost,wo+' · terpakai '+used+' cm · susut '+waste+' cm · sisa '+left+' cm')
  if(charge)entry(ref,'WIP fabrikasi','Persediaan',charge)
  if(loss)entry(ref,'Selisih bahan','Persediaan',loss)
  if(left){
    const off=invUnit('OFF-'+ref.slice(4),'Sisa '+p.code+' · '+left+' cm',p.unit,0,0,0,left)
    off.offcut=true;s.inv.items.push(off)
    invMove(s.inv.items.length-1,w,'Sisa potong',1,keep,ref)
  }
  invTab=5;invDone(ref,'Pemotongan '+p.code)
}
function invIssue(i,w,q,wo){
  const value=invCost(invItem(i).bins[w],q),ref=invMove(i,w,'Keluar WO',-q,-value,wo)
  if(value)entry(ref,'WIP fabrikasi','Persediaan',value)
  s.inv.issues.push({i,w,wo,qty:q,value,ref,returned:0,credit:0})
  invTab=2;invDone(ref,'Pemakaian '+wo)
}
function invReserved(){
  const holds=s.inv.holds.map((r,k)=>[r.ref,esc(r.wo),invItem(r.i).code,warehouses[r.w],r.left+' / '+r.qty,r.left?btn('Pakai','invUse('+k+')')+link('Lepas','invRelease('+k+')'):'Selesai'])
  const issues=s.inv.issues.map((r,k)=>[r.ref,esc(r.wo),invItem(r.i).code,r.qty,r.returned,rp(r.value-r.credit),r.returned<r.qty?btn('Retur','invReturn('+k+',false)'):'Selesai'])
  return box('Reservasi per pekerjaan',holds.length?table(['Ref','WO','SKU','Lokasi','Sisa / awal','Tindakan'],holds):'Pilih Kelola → Reservasi di tab Stok.')+
    box('Pemakaian bahan ke WIP',issues.length?table(['Ref','WO','SKU','Keluar','Retur','Biaya neto',''],issues):'Belum ada pengeluaran umum.')+
    box('Proyek Rina',line('Reservasi SK-01',calc().reserved+' batang')+btn('Buka WO-01','invSwitch(6)'))
}
function invRelease(k){const h=s.inv.holds[k];h.left=0;invDone(h.ref,'Sisa reservasi dilepas')}
function invUse(k){const h=s.inv.holds[k];invForm(h.ref,invNum('qty','Pemakaian',h.left,1),'invConsume('+k+')')}
function invConsume(k){
  const h=s.inv.holds[k],q=+val('qty')
  if(q>h.left)return fail('Melebihi sisa reservasi.')
  h.left-=q;invIssue(h.i,h.w,q,h.wo)
}
function invReturn(k,vendor){
  const r=(vendor?s.inv.receipts:s.inv.issues)[k]
  invForm('Retur · '+r.ref,invNum('qty','Jumlah maksimal '+(r.qty-r.returned),1,1)+field('reason','Alasan'),'invReverse('+k+','+vendor+')')
}
function invReverse(k,vendor){
  const r=(vendor?s.inv.receipts:s.inv.issues)[k],q=+val('qty'),b=invItem(r.i).bins[r.w]
  if(q>r.qty-r.returned||!val('reason'))return fail('Periksa batas retur dan alasan.')
  const source=r.ref+' · '+val('reason')
  let ref
  if(vendor){
    if(q>invFree(r.i,r.w))return fail('Stok bebas tidak cukup.')
    const book=invCost(b,q),original=q*r.price
    ref=invMove(r.i,r.w,'Retur pemasok',-q,-book,source)
    entry(ref,'Penerimaan belum difakturkan','Persediaan',Math.min(book,original))
    if(book>original)entry(ref,'Selisih bahan','Persediaan',book-original)
    if(original>book)entry(ref,'Penerimaan belum difakturkan','Selisih bahan',original-book)
    const o=s.inv.orders[r.k];o.received-=q;o.state=2
  }else{
    const value=Math.round(r.value*(r.returned+q)/r.qty)-r.credit
    ref=invMove(r.i,r.w,'Retur WO',q,value,source)
    if(value)entry(ref,'Persediaan','WIP fabrikasi',value)
    r.credit+=value
  }
  r.returned+=q;invDone(ref,'Retur '+r.ref)
}
function invTransfers(){
  return box('Pengiriman antargudang',s.inv.transfers.length?table(['Ref','SKU','Rute','Jumlah','Nilai','Status'],s.inv.transfers.map((r,k)=>[r.ref,invItem(r.i).code,warehouses[r.w]+' → '+warehouses[1-r.w],r.done?r.sent:r.qty+' tersisa',rp(r.done?r.initial:r.value),r.done?badge('Diterima'):btn('Terima','invArrival('+k+')')])):'Mulai dari Stok → Kelola → Transfer.')+hint('Barang transit tetap masuk nilai persediaan, tetapi belum tersedia untuk pekerjaan. Selisih tetap di transit sampai dikonfirmasi.')+btn('Transfer proyek Rina','invSwitch(6)')
}
function invArrival(k){const t=s.inv.transfers[k];invForm('Terima '+t.ref,invNum('qty','Jumlah diterima',t.qty,1),'invArrived('+k+')')}
function invArrived(k){
  const t=s.inv.transfers[k],q=+val('qty')
  if(t.done||q>t.qty)return fail('Jumlah melebihi sisa transit.')
  const value=invCost(t,q)
  const ref=invMove(t.i,1-t.w,'Terima transfer',q,value,t.ref)
  t.qty-=q;t.value-=value;t.done=!t.qty
  invDone(ref,'Penerimaan transfer '+t.ref)
}
function invCounts(){
  return box('Opname gudang',s.inv.counts.length?table(['Ref','SKU','Lokasi','Buku','Fisik','Selisih','Status'],s.inv.counts.map((r,k)=>[r.ref,invItem(r.i).code,warehouses[r.w],r.book,r.q,r.q-r.book,r.state?badge(['','Cocok','Disesuaikan','Hitung ulang'][r.state]):btn('Tinjau','invCheck('+k+')')])):'Mulai dari Stok → Kelola → Opname.')+hint('Petugas kedua memeriksa selisih. Jika ada mutasi pada SKU dan lokasi yang sama setelah penghitungan, lakukan opname baru.')
}
function invCheck(k){
  const r=s.inv.counts[k]
  invForm(r.ref+' · Pemeriksaan owner',line('Catatan',esc(r.reason))+line('Selisih',r.q-r.book)+invNum('recount','Hitung ulang',r.q)+(r.book?'':invNum('cost','Nilai satuan saat saldo kosong',1,1))+field('approver','Nama pemeriksa demo')+btn('Minta opname baru','invVoid('+k+')'),'invAdjust('+k+')','Setujui penyesuaian')
  $('modal').querySelector('form button').type='button'
}
function invVoid(k){const r=s.inv.counts[k];r.state=3;invDone(r.ref,'Opname baru diminta','Owner')}
function invAdjust(k){
  const r=s.inv.counts[k],{i,w}=r
  if(r.state||+val('recount')!==r.q||!val('approver'))return fail('Hitung ulang dan lengkapi pemeriksa.')
  if(s.inv.log.slice(0,s.inv.log.length-r.mark).some(m=>m.i===i&&m.w===w))return fail('Ada mutasi baru. Minta opname baru.')
  if(r.q<invHold(i,w))return fail('Lepaskan reservasi yang tidak terpenuhi dahulu.')
  const delta=r.q-r.book,v=delta>0?Math.round(delta*(r.book?r.value/r.book:+val('cost'))):-invCost(invItem(i).bins[w],-delta)
  if(!Number.isSafeInteger(v))return fail('Periksa nilai satuan.')
  const ref=invMove(i,w,'Opname',delta,v,r.ref+' · '+val('approver'))
  if(v)entry(ref,v>0?'Persediaan':'Selisih bahan',v>0?'Selisih bahan':'Persediaan',Math.abs(v))
  r.state=2;invDone(ref,'Penyesuaian disetujui · '+val('approver'),'Owner')
}
function invLedger(rows){
  return rows.length?table(['Ref','SKU','Gudang','Mutasi','Jumlah','Nilai','Saldo','Sumber'],rows.map(r=>[r.ref,invItem(r.i).code,warehouses[r.w],r.kind,r.qty,rp(r.value),r.balance,esc(r.source)])):'Belum ada mutasi.'
}
function invHistory(){
  return box('Rekonsiliasi',line('Umum + SK-01 + site termasuk transit',rp(invValue()))+line('Buku besar · 114099',rp(balance('Persediaan')))+line('Selisih',rp(invValue()-balance('Persediaan')))+link('Periksa akun','go(12)'))+
    box('Mutasi umum · terbaru dahulu',invLedger(s.inv.log))+box('Proyek Rina · SK-01',table(['Dokumen','Pergerakan','Nilai'],s.journal.filter(([r,d,c])=>!r.startsWith('INV-')&&(d==='Persediaan'||c==='Persediaan')).map(([r,d,c,v])=>[r,d==='Persediaan'?'Masuk':'Keluar',rp(v)])))
}
function invExport(){
  const data=[['SKU','Barang','Satuan','Gudang','Fisik','Reservasi','Bebas','Nilai IDR']]
  const d=calc(),a=d.stock-s.other-s.transit
  data.push(['SK-01','Profil Rina','batang','Utama',a,d.reserved,a-d.reserved,a*500000],['SK-01','Profil Rina','batang','Kedua',s.other,0,s.other,s.other*500000],['SK-01','Profil Rina','batang','Transit',s.transit,0,0,s.transit*500000])
  s.inv.items.forEach((p,i)=>{
    p.bins.forEach((b,w)=>data.push([p.code,p.name,p.unit,warehouses[w],b.qty,invHold(i,w),invFree(i,w),b.value]))
    invTravel(i).forEach(t=>data.push([p.code,p.name,p.unit,'Transit',t.qty,0,0,t.value]))
  })
  siteExport(data)
  const quote=v=>'"'+(/^[=+@-]/.test(String(v))?"'":'')+String(v).replaceAll('"','""')+'"'
  const el=document.createElement('a')
  el.href=URL.createObjectURL(new Blob(['\ufeff'+data.map(r=>r.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
  el.download='Stok-Sakira-'+date()+'.csv';el.click();setTimeout(()=>URL.revokeObjectURL(el.href),1500)
}
