// Data contoh per skenario. Harga historis dibekukan saat kehadiran disimpan.
let hrTab=0
const hrTabs=['Karyawan','Absensi & lembur','Cuti & izin','Penggajian']
function initHR(){
  hrTab=0
  s.hr={
    people:[['Bima Saputra','Welder',200000],['Dewi Lestari','Administrasi',175000],['Fajar Nugraha','Fitter',180000],['Yuni Putri','QC',190000]].map(([name,job,rate],i)=>({name,job,rate,ot:30000,office:i===1,active:true})),
    shifts:[{id:0,date:date(),rate:200000,ot:30000,hours:2,approved:false},{id:1,office:true,date:date(),rate:175000,ot:30000,hours:0,approved:true}],
    leaves:[{id:2,date:date(1),reason:'Keperluan keluarga',state:0}],runs:[]
  }
}
function hrOpen(tab){hrTab=tab;go(16)}
function hrName(id){return esc(s.hr.people[id].name)}
function hrID(n){return 'SK-'+String(n+1).padStart(3,'0')}
function hrTotal(rows){return rows.reduce((a,r)=>a+r.rate+r.ot*r.hours,0)}
function hrSummary(){
  const h=s.hr
  const a=[
    ['Karyawan aktif',h.people.filter(p=>p.active).length,'Lihat direktori'],
    ['Hadir hari ini',h.shifts.filter(t=>t.date===date()).length,'Termasuk belum disahkan'],
    ['Pengajuan cuti',h.leaves.filter(l=>!l.state).length,'Menunggu keputusan'],
    ['Utang gaji',rp(Math.abs(balance('Utang gaji'))),'Disetujui, belum dibayar']
  ]
  return '<div class=metrics>'+a.map(([t,v,d],n)=>'<button class=stat onclick="hrOpen('+n+')"><div class=row>'+t+'<span class=iconbox>'+icon([16,10,11,7][n])+'</span></div><div class=num>'+v+'</div><small>'+d+' ↗</small></button>').join('')+'</div>'
}
function hrHome(){
  const h=s.hr
  return hrSummary()+'<div class=grid>'+box('Absensi hari ini',hrAttendance(true))+
    box('Prioritas HR',queue(10,h.shifts.filter(t=>!t.approved).length+' absensi belum sah','Periksa lembur dan tanggal','hrOpen(1)')+queue(11,'Pengajuan cuti','Cek benturan dengan absensi','hrOpen(2)')+queue(7,'Penggajian','Tinjau upah dan slip pembayaran','hrOpen(3)'))+'</div>'
}
function hrView(){
  return hrSummary()+siteShortcut()+'<div class=forms>'+hrTabs.map((t,n)=>btn(t,'hrOpen('+n+')',n===hrTab)).join('')+'</div>'+[hrDirectory,hrAttendance,hrLeaveList,hrPayroll][hrTab]()
}
function hrDirectory(){
  return box('Direktori karyawan',table(['ID','Nama','Jabatan','Upah / hari','Lembur / jam','Status',''],s.hr.people.map((p,n)=>[hrID(n),hrName(n),esc(p.job),rp(p.rate),rp(p.ot),badge(p.active?'Aktif':'Nonaktif',!p.active),link('Detail','hrDetail('+n+')')])))
}
function hrDetail(n){
  const h=s.hr,p=h.people[n]
  openModal(hrName(n),line('ID',hrID(n))+line('Jabatan',esc(p.job))+line('Kategori',p.office?'Administrasi':'Produksi')+line('Hari hadir',h.shifts.filter(r=>r.id===n).length)+line('Cuti disetujui',h.leaves.filter(r=>r.id===n&&r.state===1).length)+line('Upah harian',rp(p.rate))+'<div class=actions>'+btn('Edit','hrAdd('+n+')')+btn(p.active?'Nonaktifkan':'Aktifkan','hrToggle('+n+')')+'</div>')
}
function hrToggle(n){
  const h=s.hr,p=h.people[n]
  if(p.active&&h.leaves.some(l=>l.id===n&&!l.state))return notify('Putuskan pengajuan cuti dahulu.')
  p.active=!p.active
  saved(hrID(n),'HR',p.active?'Aktif kembali':'Karyawan dinonaktifkan')
}
function hrAdd(n=-1){
  const p=s.hr.people[n]||{}
  form(n<0?'Karyawan baru':'Edit karyawan',field('person','Nama karyawan',p.name)+field('job','Jabatan',p.job)+
    '<label>Kelompok biaya<select id=group><option>Produksi</option><option '+(p.office?'selected':'')+'>Administrasi</option></select></label>'+
    field('rate','Tarif harian (Rp)',p.rate||180000,'number')+field('ot','Tarif lembur per jam (Rp)',p.ot||30000,'number')+
    '<small>Tarif contoh. Perubahan hanya berlaku untuk absensi baru.</small>','hrSave('+n+')')
}
function hrSave(n){
  const people=s.hr.people
  if(!val('person')||!val('job'))return fail('Nama dan jabatan wajib diisi.')
  if(n<0)n=people.length
  people[n]={name:val('person'),job:val('job'),rate:+val('rate'),ot:+val('ot'),office:$('group').selectedIndex===1,active:people[n]?.active??true}
  hrTab=0
  saved(hrID(n),'HR','Profil disimpan · '+people[n].name)
}
function hrPick(leave){
  const options=s.hr.people.map((p,n)=>p.active?'<option value="'+n+'">'+hrID(n)+' · '+hrName(n)+'</option>':'').join('')
  if(!options)return notify('Tambahkan karyawan aktif dahulu.')
  form(leave?'Ajukan cuti / izin':'Catat kehadiran','<label>Karyawan<select id=staff>'+options+'</select></label>'+field('workday','Tanggal',date(),'date')+
    (leave?field('reason','Alasan'):'<label>Jam lembur<input id=extra type=number min=0 max=12 step=0.5 value=0 required></label>'),'hrRecord('+leave+')')
  if(!leave)$('workday').max=date()
}
function hrRecord(leave){
  const h=s.hr,id=+val('staff'),day=val('workday'),p=h.people[id]
  if(siteBusy(id,day))return fail('Pekerja sedang ditugaskan di site. Gunakan laporan mandor.')
  const same=r=>r.id===id&&r.date===day
  if(h.shifts.some(same)||h.leaves.some(l=>same(l)&&l.state!==2))return fail('Tanggal tersebut sudah memiliki absensi atau cuti.')
  if(leave){
    if(!val('reason'))return fail('Isi alasan cuti.')
    h.leaves.push({id,date:day,state:0,reason:val('reason')})
  }else{
    h.shifts.push({id,date:day,rate:p.rate,ot:p.ot,hours:+val('extra'),office:p.office,approved:false})
  }
  saved(hrID(id),'HR',(leave?'Pengajuan cuti ':'Hadir ')+day)
}
function hrAttendance(today=false){
  const rows=s.hr.shifts.map((r,n)=>[r,n]).filter(([r])=>!today||r.date===date()).reverse().map(([r,n])=>[fmt(r.date),hrName(r.id)+(r.site?' · '+r.site:''),r.hours+' jam',r.run?badge('PAY-'+r.run):r.approved?badge('Disahkan'):btn('Sahkan','hrConfirm('+n+')')])
  const t=rows.length?table(['Tanggal','Karyawan','Lembur','Status'],rows):'Belum ada kehadiran.'
  return today?t:box('Absensi harian',btn('+ Kehadiran','hrPick(false)',true)+t+'<p class=hint>Supervisor mengesahkan jam lembur sebelum penggajian. Absensi ini terpisah dari upah borongan WO-01.</p>')
}
function hrConfirm(n){
  const r=s.hr.shifts[n]
  if(r.approved)return
  r.approved=true
  saved(hrID(r.id),'Supervisor','Absensi disahkan · '+r.date)
}
function hrLeaveList(){
  return box('Pengajuan satu hari',btn('+ Cuti / izin','hrPick(true)',true)+table(['Tanggal','Nama','Alasan','Keputusan'],s.hr.leaves.map((l,n)=>[fmt(l.date),hrName(l.id),esc(l.reason),l.state?badge(l.state===1?'Disetujui':'Ditolak',l.state===2):btn('Setujui','hrDecide('+n+',1)')+link('Tolak','hrDecide('+n+',2)')]))+'<p class=hint>Pengajuan terbuka atau disetujui memblokir absensi pada tanggal yang sama. Demo tidak menghitung hak cuti berbayar.</p>')
}
function hrDecide(n,state){
  const l=s.hr.leaves[n]
  if(l.state)return
  l.state=state
  saved(hrID(l.id),'HR','Cuti '+l.date+(state===1?' disetujui':' ditolak'))
}
function hrPayroll(){
  const h=s.hr,rows=h.shifts.filter(r=>!r.run&&r.approved)
  const months=[...new Set(rows.map(r=>r.date.slice(0,7)))].sort()
  return box('Upah harian siap diproses',months.length?table(['Bulan','Hari orang','Total',''],months.map(m=>{
    const list=rows.filter(r=>r.date.startsWith(m))
    return [m,list.length,rp(hrTotal(list)),btn('Tinjau','hrPreview('+months.indexOf(m)+')',true)]
  })):'Belum ada absensi sah yang belum diproses.')+
    box('Daftar penggajian',h.runs.length?table(['Referensi','Bulan','Nominal','Status','Slip'],h.runs.map((r,i)=>['PAY-'+(i+1),r.month,rp(r.total),r.paid?badge('Lunas'):btn('Bayar','hrPay('+i+')'),link('Lihat','hrSlip('+i+')')])):'Belum ada pembayaran.')+
    box('Upah proyek terpisah',line('WO-01 · Borongan',s.i>16?'Lunas · Rp2.000.000':'Rencana · Rp2.000.000')+'<small>Sudah ditangani oleh proses WO. Tidak masuk perhitungan upah harian HR.</small>')+
    hint('Hanya absensi sah yang belum diproses masuk ke batch. Nilai demo = upah harian + jam lembur × tarif. Pajak, BPJS dan potongan lain belum dihitung.')
}
function hrLines(rows){
  return table(['Karyawan','Hari','Upah','Lembur','Total'],[...new Set(rows.map(r=>r.id))].map(id=>{
    const list=rows.filter(r=>r.id===id),base=list.reduce((a,r)=>a+r.rate,0)
    return [esc(list[0].name||s.hr.people[id].name),list.length,rp(base),rp(hrTotal(list)-base),rp(hrTotal(list))]
  }))+line('Total',rp(hrTotal(rows)))
}
function hrPending(){return s.hr.shifts.filter(r=>!r.run&&r.approved)}
function hrPreview(index){
  const ready=hrPending(),month=[...new Set(ready.map(r=>r.date.slice(0,7)))].sort()[index]
  const rows=ready.filter(r=>r.date.startsWith(month))
  openModal('Verifikasi · '+month,hrLines(rows)+'<p>Persetujuan mencatat beban dan utang gaji. Pembayaran dilakukan terpisah.</p>'+btn('Setujui & bukukan','hrPost('+index+')',true))
}
function hrPost(index){
  const h=s.hr,ready=hrPending(),month=[...new Set(ready.map(r=>r.date.slice(0,7)))].sort()[index]
  const rows=ready.filter(r=>r.date.startsWith(month))
  if(!rows.length)return
  const no=h.runs.length+1,ref='PAY-'+no,group={}
  for(const r of rows){
    const account=r.site?'WIP fabrikasi':r.office?'Gaji administrasi':'Upah harian'
    const ot=r.site||r.office?account:'Lembur produksi'
    group[account]=(group[account]||0)+r.rate
    group[ot]=(group[ot]||0)+r.ot*r.hours
    r.run=no
  }
  for(const [account,amount] of Object.entries(group))if(amount)entry(ref,account,'Utang gaji',amount)
  h.runs.push({month,total:hrTotal(rows),paid:false,rows:rows.map(r=>({...r,name:s.hr.people[r.id].name}))})
  saved(ref,'HR','Penggajian disetujui · '+month)
}
function hrPay(n){
  const r=s.hr.runs[n]
  form('Pembayaran PAY-'+(n+1),line('Total',rp(r.total))+line('Saldo bank',rp(balance('Bank')))+field('evidence','Nomor bukti pembayaran simulasi'),'hrPaid('+n+')','Catat pembayaran')
}
function hrPaid(n){
  const h=s.hr,r=h.runs[n],ref='PAY-'+(n+1)
  if(r.paid)return
  if(!val('evidence')||h.runs.some(x=>x.proof===val('evidence')))return fail('Bukti wajib diisi dan harus unik.')
  if(balance('Bank')<r.total)return fail('Saldo bank tidak cukup.')
  r.paid=true;r.proof=val('evidence')
  entry(ref+'-B','Utang gaji','Bank',r.total)
  saved(ref,'Finance','Gaji dibayar · '+r.proof)
}
function hrSlip(n,id=-1){
  const r=s.hr.runs[n]
  const ids=[...new Set(r.rows.map(t=>t.id))]
  const picker='<select class=hrPicker aria-label="Pilih karyawan" onchange="hrSlip('+n+',+this.value)"><option value="-1">Semua karyawan</option>'+ids.map(i=>'<option value="'+i+'" '+(i===id?'selected':'')+'>'+esc(r.rows.find(t=>t.id===i).name)+'</option>').join('')+'</select>'
  const rows=r.rows.filter(t=>id===-1||t.id===id)
  openModal('Slip upah · '+r.month,picker+hrLines(rows)+line('Bukti pembayaran',esc(r.proof||'Belum dibayar'))+'<p>Workshop Sakira · PAY-'+(n+1)+' · Simulasi sebelum potongan</p>'+btn(id===-1?'Cetak rekap':'Cetak slip','window.print()'))
}
