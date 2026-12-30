sections.push('CRM & Follow-up','Bagan akun','Pajak & SPT','SPPT PBB','Aset & Upah')
sections.push('SDM & HR','Proyek onsite')
sections[4]='Inventori'
const roles=['Owner','Sales','Engineer','Estimator','Purchasing','Gudang','Supervisor','QC','Finance','Akuntan','HR','Project Manager','Mandor','Site Storekeeper','Site Admin']
const paths=[
'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5',
'M3 6h7l2 2h9v12H3z M7 12h9',
'M2 4h3l3 12h11l2-9H6 M9 20h1 M18 20h1',
'M3 8l9-5 9 5v9l-9 5-9-5z M3 8l9 5 9-5 M12 13v9 M8 5l9 5',
'M3 21V9l6 4V9l6 4V4h5l1 17z M7 17h2 M14 17h2',
'M12 22S4 14 4 9a8 8 0 1 1 16 0q0 5-8 13 M9 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
'M3 7h18v13H3z M3 7V5l14-2v4 M21 12h-6v4h6',
'M3 3v18h18 M8 16v-4 M13 16V5 M18 16V9',
'M3 6h7m4 0h7 M3 12h12m4 0h2 M3 18h2m4 0h12 M10 4h4v4h-4z M15 10h4v4h-4z M5 16h4v4H5z',
'M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5 M12 7v5l4 2',
'M3 20v-2q0-4 6-4t6 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M16 4q6 3 0 7 M17 14q5 1 4 6',
'M4 3h16v18H4z M8 3v18 M12 8h5 M12 12h5',
'M5 3h14v18l-3-2-4 2-4-2-3 2z M9 15l6-8 M9 8h.5 M15 14h.5',
'M3 21h18 M5 21V4h10v17 M15 10h5v11 M8 8h3 M8 12h3 M8 16h3',
'M3 7h18v13H3z M8 7V4h8v3 M3 12h18 M10 12v2h4v-2']
paths.push('M2 20v-2q0-4 6-4t6 4v2 M4 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M15 10l2 2 5-6')
paths.push('M2 20h20 M5 20V4l7-2v18 M12 8h7v12 M8 8v1 M8 13v1 M15 12h1 M15 16h1')
const icon=n=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[n]+'"/></svg>'
const badge=(t,a=false)=>'<span class="pill '+(a?'amber':'')+'">'+t+'</span>'
const link=(t,f)=>'<button class=link onclick="'+f+'">'+t+'</button>'
const queue=(n,t,d,f)=>'<button class=queue onclick="'+f+'"><span class=iconbox>'+icon(n)+'</span><div><b>'+t+'</b><small>'+d+'</small></div>›</button>'
const groups=[['RINGKASAN',[0,1,11]],['OPERASIONAL',[2,17,3,4,5,6,16]],['FINANSIAL',[7,12,13,14,15,8]],['SISTEM',[9,10]]]
const key='sakiraworkshop-v1'
const date=(delta=0)=>{let d=new Date();d.setDate(d.getDate()+delta);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
const fmt=d=>d?new Date(d+'T12:00').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'}):'—'
const contacts=()=>[{name:'Dimas',phone:'628000000002',need:'Pagar geser • Bogor',due:date(-1),state:0,notes:[]},{name:'Sari',phone:'628000000003',need:'Railing tangga • Sentul',due:date(1),state:1,notes:[]}]
function initData(){s.leads=contacts();s.pbb=[{nop:'00.00.001-DEMO',name:'Bengkel Cibinong',year:date().slice(0,4),due:date(12),amt:850000,status:0}];s.tax=[0,0,0];s.extra=[];s.assets=[];s.history=[];s.transit=0;s.other=0;s.coa=[]}
function openModal(title,content){$('modal').innerHTML='<div class=row><h2>'+title+'</h2>'+btn('×','closeModal()')+'</div>'+content;if(!$('modal').open)$('modal').showModal()}
function closeModal(){$('modal').close()}
function resetDemo(n){closeModal();page=0;start(n);go(page)}
function choose(){openModal('Pilih skenario','<p>Memulai ulang akan mengganti semua data simulasi di browser ini.</p>'+[['Mulai dari pesan','Prospek Rina belum dikonversi',0],['Penerimaan sebagian','5 dari 8 batang diterima',13],['Inspeksi gagal','Perbaiki finishing, lalu inspeksi ulang',17],['Menunggu pelunasan','Uji pembayaran sebagian dan tutup buku proyek',22]].map(([t,d,n])=>queue(2,t,d,'resetDemo('+n+')')).join(''))}
function findPage(){openModal('Pencarian','<input id=query placeholder="Menu, nama, nomor dokumen…" oninput="results(this.value)"><div id=results></div>');results('');$('query').focus()}
function results(q){let all=sections.map((t,n)=>[t,n]).concat(steps.slice(0,s.i+1).map(t=>[t[3]+' · '+t[4],t[1]]),s.leads.map(c=>[c.name+' · '+c.need,11]),[['Rina · Cibinong',1]],s.pbb.map(o=>[o.nop+' '+o.name,14]));$('results').innerHTML=all.filter(([t])=>t.toLowerCase().includes(q.toLowerCase())).map(([t,n])=>queue(n,esc(t),sections[n],'closeModal();go('+n+')')).join('')||'Tidak ditemukan'}
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();findPage()}})
function accounts(){return [...new Set(s.journal.flatMap(r=>r.slice(1,3)))]}
function stats(list){return '<div class=metrics>'+list.map(([k,v,d,n])=>'<button class=stat onclick="go('+n+')"><div class=row>'+k+'<span class=iconbox>'+icon(n)+'</span></div><div class=num>'+v+'</div><small>'+d+' ↗</small></button>').join('')+'</div>'}
function chart(){
let a=balance('Bank'),inc=[],out=[],vals=[a],i=s.i
for(let w=0;w<13;w++){
let incoming=(w===0&&i>=7&&i<=8?calc().dp:0)+(w===6&&i>=7&&i<=21?calc().last-s.part:0)
let spend=(w===0?-balance('Utang gaji')+siteOutstanding():0)+(w===1&&i>=12&&i<16?4000000:0)+(w===3&&i>=7&&i<=16?2000000:0)+s.pbb.filter(o=>o.status===1&&Math.max(0,Math.floor((Date.parse(o.due)-Date.parse(date()))/604800000))===w).reduce((x,o)=>x+o.amt,0)
inc.push(incoming);out.push(spend);a+=incoming-spend;vals.push(a)}
const lo=Math.min(0,...vals),hi=Math.max(1000000,...vals),y=v=>165-(v-lo)*135/(hi-lo),x=k=>48+k*39
let pts=vals.map((v,k)=>x(k)+','+y(v)).join(' ')
let svg='<svg viewBox="0 0 580 200" class=chart role=img aria-label="Proyeksi saldo bank 13 minggu"><defs><linearGradient id=area x2="0" y2="1"><stop stop-color="#87d4b5" stop-opacity=".55"/><stop offset="100%" stop-color="#87d4b5" stop-opacity=".04"/></linearGradient></defs>'
for(let j=0;j<=4;j++){let z=lo+(hi-lo)*j/4;svg+='<path d="M48 '+y(z)+'H555" stroke="#dfe8e3" stroke-dasharray="4 4"/><text x="2" y="'+(y(z)+4)+'">'+ +(z/1e6).toFixed(1)+' jt</text>'}
svg+='<polygon points="48,165 '+pts+' 555,165" fill="url(#area)"/><polyline fill="none" stroke="#137453" stroke-width="3" points="'+pts+'"/>'
vals.forEach((v,k)=>{svg+='<circle cx="'+x(k)+'" cy="'+y(v)+'" r="4" fill="white" stroke="#137453" stroke-width="2"><title>'+rp(v)+'</title></circle>';if(k%2||!k)svg+='<text text-anchor="middle" x="'+x(k)+'" y="190">'+(k?'M'+k:'Kini')+'</text>'})
return box('Proyeksi kas · 13 minggu','<div class=row><div class=legend><span><i class=dot></i>Saldo akhir minggu</span></div>'+link('Rincian →','cashDetail()')+'</div>'+svg+'</svg>'+line('Saldo terendah',rp(Math.min(...vals)))+'<small>Estimasi jadwal proyek dan SPPT terverifikasi.</small>')}
function cashDetail(){openModal('Komponen proyeksi',line('Bank saat ini',rp(balance('Bank')))+line('M1 · Utang site',rp(siteOutstanding()))+line('M1 · Utang gaji',rp(-balance('Utang gaji')))+line('M1 · DP',rp(s.i>=7&&s.i<=8?calc().dp:0))+line('M2 · Supplier',rp(s.i>=12&&s.i<16?4000000:0))+line('M4 · Upah',rp(s.i>=7&&s.i<=16?2000000:0))+line('M7 · Pelunasan',rp(s.i>=7&&s.i<=21?calc().last-s.part:0))+s.pbb.filter(o=>o.status===1).map(o=>line('PBB '+fmt(o.due),rp(o.amt))).join('')+'<small>Minggu relatif terhadap hari ini. Jadwal adalah asumsi demo. PBB di luar 13 minggu tidak masuk grafik.</small>')}
function home(){
if($('role').selectedIndex>=11)return siteOverview()
if($('role').value==='HR')return hrHome()
const {i,price,ar,ap,stock,reserved,progress,cost,rec,billed}=calc(),r=$('role').selectedIndex
const leadCount=s.leads.filter(c=>c.state<2).length+(i<2?1:0),late=s.leads.filter(c=>c.state<2&&c.due<=date()).length
const sales=['Prospek aktif',leadCount,late+' perlu ditindaklanjuti',11],bank=['Saldo bank',rp(balance('Bank')),'Lihat jurnal',7],qty=['Nilai persediaan',rp(balance('Persediaan')),invLow()+' SKU perlu ditinjau',4],contract=['Kontrak aktif',i>=7&&i<24?rp(price):'—','Kanopi Rina',2],payment=['Piutang',rp(ar),'Tagihan terbuka',7],work=['Progres fisik',progress+'%','Bukti lapangan',6],qc=['NCR terbuka',[1,2].includes(s.ncr)?1:0,'Inspeksi mutu',5],po=['Diterima',i>11?rec+' / 8':'—','Baja Jaya',3],costs=['Biaya proyek',rp(cost),'Material & upah',8],tax=['SPT terbuka',s.tax.filter(t=>t<3).length,'Daftar kerja',13],bill=['Utang supplier',rp(ap+siteOutstanding()),'Faktur pemasok',7]
const cards=[[bank,contract,qty,sales],[sales,contract,payment,work],[work,qty,po,qc],[contract,costs,work,qty],[po,qty,bill,work],[qty,po,work,qc],[work,qc,qty,costs],[qc,work,po,qty],[bank,payment,bill,tax],[tax,bank,costs,bill]][r]
const targets=[8,11,2,2,3,4,5,5,7,12]
const todo=(i<24?queue(steps[i][1],steps[i][4],steps[i][3]+' · '+steps[i][2],'go('+steps[i][1]+')'):'')+queue(11,late+' follow-up jatuh tempo','Lihat antrean sales','go(11)')+queue(14,s.pbb.filter(o=>o.status<2).length+' SPPT terbuka','Periksa kewajiban properti','go(14)')+queue(targets[r],sections[targets[r]],roles[r]+' · Buka area kerja','go('+targets[r]+')')
return stats(cards)+'<div class=grid>'+(r===0||r>=8?chart():box('Pekerjaan '+roles[r],task()+queue(targets[r],sections[targets[r]],'Buka rincian tugas','go('+targets[r]+')')))+box('Prioritas hari ini',todo)+'</div>'+
siteSummary()+box('Proyek & peluang',table(['Pekerjaan','Pelanggan','Tahap','Progres fisik','Tindakan'],[['Kanopi · Cibinong','Rina',badge(i===24?'Selesai':phases[steps[i][0]]),progress+'%',link('Lanjutkan →','go('+(steps[i]?.[1]??8)+')')],...s.leads.filter(c=>c.state<3).map(c=>[esc(c.need),esc(c.name),badge(['Prospek','Kualifikasi','Proyek draf'][c.state],c.state<2),'—',link('Buka →','go(11)')])]))}
function field(id,title,value='',type='text'){return '<label>'+title+'<input required id="'+id+'" type="'+type+'" value="'+esc(value)+'" '+(type==='number'?'min=1 step=1':'')+'></label>'}
function form(title,inputs,fn,action='Simpan'){openModal(title,'<form onsubmit="event.preventDefault();'+fn+'">'+inputs+'<div class=actions><button class=main>'+action+'</button></div><small id=error style="color:#933"></small></form>')}
const val=id=>$(id).value.trim()
function fail(t){$('error').textContent=t}
function saved(ref,user,detail){log(ref,user,esc(detail));closeModal();render();notify('Tersimpan dalam demo')}
function addLead(){form('Catat pesan masuk',field('name','Nama kontak')+field('phone','Nomor WhatsApp')+field('need','Kebutuhan dan lokasi')+field('due','Tindak lanjut',date(),'date'),'createLead()','Simpan prospek')}
function createLead(){
const phone=val('phone').replace(/\D/g,'').replace(/^0/,'62'),name=val('name'),need=val('need')
if(!name||!need||phone.length<8)return fail('Lengkapi nama, kebutuhan dan nomor WhatsApp.')
const old=s.leads.find(c=>c.phone===phone)
if(old&&old.name.toLowerCase()!==name.toLowerCase())return fail('Nomor sudah terdaftar atas nama lain. Verifikasi dahulu.')
if(s.leads.some(c=>c.phone===phone&&c.need.toLowerCase()===need.toLowerCase()))return fail('Kebutuhan ini sudah tercatat. Buka prospek sebelumnya.')
s.leads.push({name,phone,need,due:val('due'),state:0,notes:[],stop:old?.stop||false})
saved('CRM','Sales','Prospek baru · '+name)}
function crm(){
const open=s.leads.filter(c=>c.state<2&&!c.stop)
return stats([['Profil CRM',new Set(s.leads.map(c=>c.phone)).size+1,'Termasuk Rina',11],['Follow-up',open.filter(c=>c.due<=date()).length,'Hari ini & terlambat',11],['Proyek',s.leads.filter(c=>c.state===2).length+(s.i>1),'Termasuk draf',2],['Pelanggan',new Set(s.leads.filter(c=>c.state===2).map(c=>c.phone)).size+(s.i>1),'Master customer',11]])+
box('Antrean sales',table(['Kontak','Kebutuhan','Status','Tenggat','Tindakan'],[
['Rina','Kanopi · Cibinong',badge(s.i>1?'SK-026':s.i?'Kualifikasi':'Baru'),s.reminder?fmt(date(1)):'—',link('Buka kasus','go(1)')],
...s.leads.map((c,n)=>[esc(c.name),esc(c.need),badge(c.stop?'Kontak diblokir':['Baru','Kualifikasi','Proyek draf','Batal'][c.state],c.state===3||c.stop),c.state<2&&!c.stop?badge(fmt(c.due),c.due<=date()):'—',link('Tinjau →','review('+n+')')])]))+
hint('Satu nomor dapat menautkan beberapa kebutuhan. Kontak masuk menjadi prospek. Data pelanggan dibuat saat konversi pertama. Kasus Rina memiliki simulasi lengkap sampai penutupan finansial.')}
function review(n){
const c=s.leads[n],active=c.state<2
openModal(esc(c.name),'<p>'+esc(c.need)+' · +'+esc(c.phone)+'</p>'+line('Petugas','Sales')+line('Status',['Prospek','Terkualifikasi','Proyek PRJ-'+(n+101),'Batal'][c.state])+
(c.notes.map(t=>'<p class=hint>'+esc(t)+'</p>').join('')||'<small>Belum ada aktivitas</small>')+
(active&&!c.stop?'<div class=actions>'+btn('Follow-up','follow('+n+')',true)+btn('Jadwalkan','schedule('+n+')')+btn('Jangan hubungi','optout('+n+')')+'</div>':'')+
'<div class=actions>'+(active?btn(c.state?'Konversi ke proyek':'Kualifikasi','qualify('+n+')',true)+btn('Batal dengan alasan','lost('+n+')'):c.state===2?btn('Lihat proyek','closeModal();go(2)'):btn('Buka kembali','qualify('+n+')'))+'</div>')}
function qualify(n){const c=s.leads[n];if(c.state===2)return;if(c.state===1&&!confirm('Konversi kebutuhan ini menjadi proyek draf dan tautkan ke master pelanggan?'))return;c.state=c.state===3?0:c.state+1;c.due=date(1);const t=['Dibuka kembali','Terkualifikasi','Konversi PRJ-'+(101+n)][c.state];c.notes.push(t);saved('CRM','Sales',c.name+' · '+t)}
function optout(n){s.leads.filter(c=>c.phone===s.leads[n].phone).forEach(c=>c.stop=true);saved('CRM','Sales','Kontak dihentikan sesuai permintaan')}
function lost(n){form('Alasan batal',field('reason','Alasan'),'cancelLead('+n+')')}
function cancelLead(n){if(!val('reason'))return fail('Isi alasan.');s.leads[n].state=3;s.leads[n].notes.push(val('reason'));saved('CRM','Sales','Batal · '+val('reason'))}
function schedule(n){form('Jadwalkan follow-up',field('due','Tanggal',date(1),'date')+field('reason','Catatan janji'),'plan('+n+')')}
function plan(n){const c=s.leads[n];c.due=val('due');c.notes.push(val('reason'));saved('CRM','Sales','Janji '+fmt(c.due))}
function follow(n){let c=s.leads[n];form('Follow-up WhatsApp','<p>Tujuan +'+esc(c.phone)+'</p><textarea id=reply required>'+($('ai').checked?esc('Selamat siang, '+c.name+'. Apakah ada informasi tambahan untuk '+c.need+'? Kami siap membantu menjadwalkan survei.'):'')+'</textarea>'+field('due','Pengingat berikutnya',date(3),'date'),'recordFollow('+n+')','Kirim simulasi')}
function recordFollow(n){let c=s.leads[n];if(c.stop||!val('reply'))return fail('Periksa izin kontak dan pesan.');c.notes.push('WA · '+val('reply'));c.due=val('due');saved('CRM','Sales','Follow-up '+c.name)}
const codes={'Uang muka mandor':'117002','WIP fabrikasi':'115001','Selisih bahan':'550001','Upah harian':'520008','Gaji administrasi':'610001','Lembur produksi':'520009','Utang gaji':'212001','Persediaan':'114099','Modal awal':'310001','Bank':'112001','Piutang':'113001','Uang muka':'215001','Penerimaan belum difakturkan':'211099','Utang':'211001','Biaya bahan':'510099','Biaya upah':'520099','Biaya perbaikan':'550003','Pendapatan':'420099','Beban PBB':'610098','Utang PBB':'214098'}
function coa(){
return box('Buku besar · transaksi demo',table(['Kode','Akun','Debit neto','Kredit neto','Bukti'],accounts().map(a=>[codes[a],a,rp(Math.max(balance(a),0)),rp(Math.max(-balance(a),0)),link('Rincian','ledger('+accounts().indexOf(a)+')')]))+'<small>610098 dan 214098 adalah usulan akun PBB demo, terpisah dari master.</small>')+
box('Master COA · '+Object.keys(master).length+' akun','<input placeholder="Cari kode atau nama akun" aria-label="Cari akun" oninput="filterCoa(this.value)"><div id=coaList style="max-height:460px;overflow:auto;margin-top:12px"></div>')}
function filterCoa(q){$('coaList').innerHTML=table(['Kode','Nama','Jenis','Saldo normal','Posting'],Object.entries(master).filter(([k,v])=>(k+' '+v[0]).toLowerCase().includes(q.toLowerCase())).map(([k,v])=>[k,esc(v[0]),v[1],v[2],v[4]==='YES'?'Ya':'Tidak']))}
function ledger(n){const a=accounts()[n];openModal(codes[a]+' · '+a,table(['Ref','Debit','Kredit'],s.journal.filter(r=>r[1]===a||r[2]===a).map(([r,d,c,v])=>[r,rp(a===d?v:0),rp(a===c?v:0)]))+line('Saldo D − K',rp(balance(a))))}
const taxes=['SPT Masa PPN','SPT Masa PPh','SPT Tahunan Badan']
function taxesView(){return box('Daftar kerja pajak · ilustrasi',table(['Kewajiban','Periode','Status','Tindakan'],s.tax.map((t,n)=>[taxes[n],n===2?'2025':'Nov 2026',badge(['Draf','Ditinjau','Setor terverifikasi','Dilaporkan'][t],t<3),t===3?link('Bukti','proof('+n+')'):btn(['Rekonsiliasi','Catat setor','Catat lapor'][t],'taxStep('+n+')')]))+
'<p class=warn>Contoh administrasi terpisah dari transaksi Rina yang disimulasikan tanpa pajak. Tidak ada pelaporan ke DJP.</p>')+
box('Simulasi nilai invoice','<div class=forms>'+field('base','Nilai komersial',10000000,'number')+field('vat','PPN nominal',1000000,'number')+field('withheld','Potongan sah',200000,'number')+'</div>'+btn('Hitung nilai transfer','taxCalc()',true)+'<div class=hint id=net>Nilai transfer · Rp10.800.000</div><small>Masukkan nominal yang telah diverifikasi. Simulasi tidak menetapkan tarif.</small>')}
function taxCalc(){let v=['base','vat','withheld'].map(k=>Number(val(k)));$('net').textContent=v.some((x,i)=>!Number.isSafeInteger(x)||x<0||!val(['base','vat','withheld'][i]))||v[2]>v[0]+v[1]?'Periksa nominal.':'Nilai transfer · '+rp(v[0]+v[1]-v[2])}
function taxStep(n){form(taxes[n],field('evidence',['Referensi rekonsiliasi','Referensi bukti setor','Referensi bukti penerimaan laporan'][s.tax[n]]),'taxSave('+n+')')}
function taxSave(n){if(!val('evidence'))return fail('Bukti wajib diisi.');s.history.push([n,val('evidence')]);s.tax[n]++;saved('SPT','Akuntan',taxes[n]+' · '+val('evidence'))}
function proof(n){openModal(taxes[n],s.history.filter(r=>r[0]===n).map((r,i)=>line(['Rekonsiliasi','Setor','Lapor'][i],esc(r[1]))).join(''))}
function sppt(){return box('Register tanah dan bangunan',table(['Objek / NOP','Tahun','Nilai','Tenggat','Status','Tindakan'],s.pbb.map((o,n)=>[esc(o.name)+'<br><small>'+esc(o.nop)+'</small>',esc(o.year),rp(o.amt),fmt(o.due),badge(['Periksa','Terutang','Lunas','Pemilik'][o.status],o.status<2),o.status<2?btn(o.status?'Bayar':'Verifikasi','pbbStep('+n+')'):esc(o.proof)]))+line('Utang terverifikasi',rp(-balance('Utang PBB'))))+
hint('Periksa NOP, tahun, nilai dan penanggung pembayaran. Bukti milik pemilik gedung tidak membentuk utang usaha. Pembayaran simulasi dicatat ke bank dan jurnal.')}
function newProperty(){form('Tambah SPPT',field('obj','Nama objek')+field('nop','NOP contoh')+field('year','Tahun',date().slice(0,4),'number')+field('amt','Nilai rupiah','','number')+field('due','Jatuh tempo',date(30),'date'),'saveProperty()')}
function saveProperty(){const nop=val('nop').replace(/[^0-9a-z]/gi,'').toUpperCase(),year=val('year');if(!nop||!val('obj')||year.length!==4)return fail('Periksa objek, NOP dan tahun.');if(s.pbb.some(o=>o.nop.replace(/[^0-9a-z]/gi,'').toUpperCase()===nop&&o.year===year))return fail('NOP dan tahun sudah ada.');s.pbb.push({nop,name:val('obj'),year,due:val('due'),amt:+val('amt'),status:0});saved('SPPT','Finance','Objek '+nop)}
function pbbStep(n){let o=s.pbb[n];form(esc(o.name),line('Nominal',rp(o.amt))+(o.status?'':'<label><input type=checkbox id=landlord> Dibayar pemilik gedung</label>')+field('evidence',o.status?'Nomor bukti bayar':'Referensi verifikasi'),'savePbb('+n+')')}
function savePbb(n){let o=s.pbb[n],ref='PBB-'+(n+1);if(!val('evidence'))return fail('Isi bukti terlebih dahulu.');if(!o.status){o.status=$('landlord').checked?3:1;if(o.status===1)entry(ref,'Beban PBB','Utang PBB',o.amt)}else if(o.status===1){if(balance('Bank')<o.amt)return fail('Saldo bank demo tidak cukup.');entry(ref+'-B','Utang PBB','Bank',o.amt);o.status=2}else return;o.proof=val('evidence');saved(ref,'Finance',o.proof)}
function moveStock(){if(calc().stock-calc().reserved<=s.transit+s.other)return notify('Tidak ada stok bebas. Coba skenario mulai dari pesan.');s.transit++;saved('TR','Gudang','1 batang masuk transit')}
function receiveStock(){if(!s.transit)return notify('Tidak ada barang transit.');s.transit--;s.other++;saved('TR','Gudang','Diterima gudang kedua')}
function restoreStock(){if(!s.other)return notify('Gudang kedua kosong.');s.other--;saved('TR','Gudang','Kembali ke gudang utama')}
function assets(){return box('Aset tetap · simulasi garis lurus',table(['Nama aset','Nilai','Umur','Penyusutan per bulan'],[['Mesin las contoh',rp(6000000),'60 bulan',rp(100000)],...s.assets.map(a=>[esc(a[0]),rp(a[1]),a[2]+' bulan',rp(a[1]/a[2])])])+'<small>Asumsi nilai residu nol. Jadwal simulasi terpisah dari jurnal.</small>')+box('Rekap upah',line('WO-01',s.i>16?'Dibayar':'Rencana')+line('Nilai',rp(2000000))+btn('Buka produksi','go(5)')+btn('Penggajian HR','hrOpen(3)'))}
function addAsset(){form('Daftar aset',field('asset','Nama')+field('amount','Harga perolehan','','number')+field('life','Umur (bulan)',60,'number'),'saveAsset()')}
function saveAsset(){s.assets.push([val('asset'),+val('amount'),+val('life')]);saved('AST','Akuntan','Tambah aset')}
function downloadCSV(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['Referensi;Debit;Kredit;Nominal\n'+s.journal.map(r=>r.join(';')).join('\n')],{type:'text/csv'}));a.download='Jurnal-Sakira-demo.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function render(){
if(!s.leads)initData()
if(!s.hr)initHR()
if(!s.inv)initInv()
if(!s.field)initSites()
$('nav').innerHTML='<b><svg viewBox="0 0 40 40" fill="currentColor"><path d="M2 4H37L29 13H10L19 22H7L2 17ZM38 36H3L11 27H30L21 18H33L38 23Z"/></svg><div>SAKIRA<span>WORKSHOP ERP</span></div></b>'+groups.map(([g,items])=>'<small>'+g+'</small>'+items.map(n=>'<button class="'+(n===page?'on':'')+'" onclick="go('+n+')">'+icon(n)+sections[n]+'</button>').join('')).join('')
$('crumb').innerHTML='<span>Workshop &nbsp; / &nbsp;</span>'+sections[page]
const actions={17:btn('+ Lokasi','siteNew()',true),4:btn('Ekspor CSV','invExport()')+btn('+ Barang','invNew()',true),16:btn('+ Karyawan','hrAdd()',true),0:btn('Pilih skenario','choose()')+btn('+ Prospek','addLead()',true),11:btn('+ Prospek','addLead()',true),14:btn('+ SPPT','newProperty()',true),15:btn('+ Aset','addAsset()',true),7:btn('Unduh jurnal CSV','downloadCSV()'),9:btn('Pilih skenario','choose()',true)}
const custom={17:siteView,4:invView,0:home,11:crm,12:coa,13:taxesView,14:sppt,15:assets,16:hrView}
let title='<div class="row title"><div><h1>'+(page?sections[page]:'Ringkasan usaha')+'</h1><small>'+(!page?fmt(date())+' · '+$('role').value+' · Data simulasi':page===4?'Dua gudang · Nilai rata-rata bergerak':page<=8?'Kanopi Rina · '+s.i+' dari 24 tahap utama':'Workshop Sakira · Data simulasi')+'</small></div><div class=actions>'+(actions[page]||btn('Pilih skenario','choose()'))+'</div></div>'
let d=calc()
let body=custom[page]?custom[page]():page===9||page===10?view():'<div class=cols><div>'+task()+view()+(page===3?invPurchases():'')+([1,2,3,6,7,8,15].includes(page)?siteShortcut():'')+(page===2?box('Proyek draf CRM',s.leads.map((c,n)=>c.state===2?line('PRJ-'+(n+101),esc(c.name+' · '+c.need)):'').join('')||'Belum ada proyek tambahan.'):'')+'</div><div>'+context()+'</div></div>'
$('app').innerHTML=title+body
if(page===12)filterCoa('')
if($('chat'))$('chat').scrollTop=$('chat').scrollHeight
try{localStorage.setItem(key,JSON.stringify(s))}catch{$('crumb').textContent='Mode sementara'}
}
$('role').innerHTML=roles.map(r=>'<option>'+r+'</option>').join('')
try{s=JSON.parse(localStorage.getItem(key))}catch{}
if(s?.leads)go(0);else start(13)

if(location.hash==='#hr'){$('role').value='HR';go(16)}

if(location.hash==='#inventory')go(4)

if(location.hash==='#onsite')go(17)
