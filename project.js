
const $=id=>document.getElementById(id),rp=v=>'Rp'+Math.round(v).toLocaleString('id-ID'),esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),wa='WhatsApp',em='Email';
const sections=['Beranda','Kotak masuk','Proyek & RAB','Pembelian','Gudang','Produksi & QC','Lapangan','Keuangan','Laporan','Master & AI','Jejak audit'];
const phases=['Prospek','Survei','Penawaran','Kontrak','Pengadaan','Produksi','Serah terima','Pelunasan'];
// fase, menu, peran, bukti, tugas, tindakan, saran
const steps=[
[0,1,'Sales','LEAD-01','Tinjau permintaan Rina','Kualifikasi prospek','Pesan menyebut kanopi 4 × 6 m di Cibinong. Konfirmasi bahan dan lokasi sebelum survei.'],
[1,2,'Engineer → Sales','SRV-01','Verifikasi survei lapangan','Sahkan survei & konversi ke proyek','Cocokkan ukuran dengan bukti ukur. Atap Alderon sudah dikonfirmasi pelanggan.'],
[1,2,'Engineer','BOM-01','Periksa daftar material','Setujui BOM','Periksa profil, satuan dan potongan. Jumlah batang di contoh berasal dari data demonstrasi.'],
[2,2,'Estimator','EST-01','Susun RAB dan harga jual','Ajukan penawaran','Gunakan harga master dan biaya upah yang berlaku. Periksa margin sebelum mengajukan.'],
[2,2,'Owner','QUO-01','Tinjau penawaran versi 1','Setujui penawaran','Harga ini memakai margin atas harga jual. Dokumen yang disetujui akan dibekukan.'],
[2,1,'Sales','MSG-02','Kirim penawaran kepada Rina','Kirim penawaran','Rina meminta dokumen melalui email. Periksa alamat dan versi PDF.'],
[3,2,'Finance','KTR-01','Verifikasi penerimaan dan kontrak','Aktifkan kontrak','Bandingkan balasan pelanggan dengan nilai penawaran. Termin contoh 30% dan 70%.'],
[3,7,'Finance','INV-01','Terbitkan invoice DP','Terbitkan DP 30%','Rekening utama disalin ke invoice saat terbit.'],
[3,7,'Finance','PAY-01','Verifikasi mutasi bank untuk DP','Alokasikan DP','Bukti chat tidak cukup. Cocokkan nominal dan referensi rekening.'],
[4,3,'Purchasing','PR-01','Hitung kekurangan material','Reservasi & ajukan PR','Gunakan stok bebas terlebih dahulu. Pembelian hanya untuk kekurangan bersih.'],
[4,3,'Owner','APR-01','Periksa permintaan pembelian','Setujui PR','Periksa bahwa tidak ada PO lain yang memenuhi kebutuhan yang sama.'],
[4,3,'Purchasing → Owner','PO-01','Tinjau PO pemasok','Setujui PO contoh','Pemasok Baja Jaya, dua pengiriman. Harga sama dengan harga master.'],
[4,4,'Gudang','GR-01','Terima kiriman pertama','Bukukan 5 batang','Hitung fisik. Sisa pesanan tetap terbuka setelah penerimaan pertama.'],
[4,4,'Gudang','GR-02','Terima sisa pesanan','Bukukan 3 batang','Faktur 8 batang harus menunggu penerimaan lengkap pada skenario ini.'],
[4,3,'Finance','SI-01','Cocokkan faktur pemasok','Setujui faktur','Bandingkan kuantitas dan nilai pada PO, dua surat jalan dan faktur.'],
[4,7,'Finance','AP-01','Periksa pembayaran pemasok','Catat pembayaran','Cek bukti bank. Pembayaran mengurangi utang tanpa menambah biaya pekerjaan.'],
[5,5,'Supervisor + Gudang','WO-01','Kerjakan fabrikasi','Catat pemakaian & upah','Seluruh bahan telah dialokasikan. Selesaikan WO dan serahkan ke QC.'],
[5,5,'QC','QC-01','Periksa hasil fabrikasi','Lulus inspeksi','Periksa ukuran, sambungan dan finishing. Jika gagal, buka NCR dan lakukan inspeksi ulang.'],
[6,6,'Supervisor','SITE-01','Catat instalasi','Verifikasi instalasi','Fabrikasi telah disetujui QC. Periksa lokasi dan daftar pekerjaan tersisa.'],
[6,6,'Supervisor','BAST-01','Verifikasi serah terima','Catat tanda tangan BAST','Pastikan dua pihak telah menandatangani dan pekerjaan wajib telah selesai.'],
[7,7,'Finance','INV-02','Terbitkan invoice akhir','Terbitkan sisa 70%','Kurangi DP yang sudah ditagih dari kontrak.'],
[7,7,'Finance','PAY-02','Cocokkan pelunasan','Catat pelunasan','Verifikasi mutasi akhir dengan saldo invoice.'],
[7,8,'Akuntan','REC-01','Rekonsiliasi proyek','Setujui rekonsiliasi','Periksa saldo buku pembantu, bank, uang muka dan keseimbangan jurnal.'],
[7,8,'Owner','CLOSE-01','Tutup proyek','Tutup finansial','Pekerjaan sudah diserahterimakan. Pastikan tidak ada utang, retensi atau biaya tertunda.']
];
let s,page,timer;
function notify(t){$('toast').textContent=t;clearTimeout(timer);timer=setTimeout(()=>$('toast').textContent='',3600)}
function start(v){
s={i:0,margin:20,ncr:0,punch:false,logs:[],journal:[],messages:[[wa,'Bu Rina','Bisa hitungkan kanopi 4 × 6 m di Cibinong?']],channel:wa,draft:{},failed:false,reminder:false,notes:[],part:0,matched:true,subject:'Kanopi Cibinong',assigned:false};
entry('AWAL','Persediaan','Modal awal',2000000);entry('AWAL','Bank','Modal awal',5000000);
let target=Number(v);if(target===22)target=21;
while(s.i<target)commit();
if(target===17)rejectQC();

page=target&&target!==13?steps[s.i][1]:0;$('scenario').value=String(v);$('toast').textContent='';render()
}
function calc(){
const i=s.i,price=Math.ceil(8000000/(1-s.margin/100)/1000)*1000,dp=price*.3,last=price-dp,rec=i>13?8:i>12?5:0,stock=i>16?0:4+rec,cost=(i>16?8000000:0)+(s.ncr>=2?200000:0),ar=i===8?dp:i===21?last-s.part:0,ap=i===15?4000000:0,progress=i>=20?100:i>=19?90:i>=18?60:0;
return {i,price,dp,last,rec,stock,cost,ar,ap,progress,paid:(i>8?dp:0)+(i>21?last:s.part),billed:(i>7?dp:0)+(i>20?last:0),reserved:i>=10&&i<=16?stock:0}
}
function entry(ref,d,c,amount){s.journal.push([ref,d,c,amount])}
function balance(a){return s.journal.reduce((t,[,d,c,n])=>t+(d===a?n:0)-(c===a?n:0),0)}
function log(ref,role,what){s.logs.unshift([s.logs.length+1,ref,role,what])}
function commit(){
const {i,dp,last}=calc(),[, ,role,ref,,action]=steps[i];
if(i===0)s.assigned=true;if(i===1)s.reminder=false;
if(i===1)s.messages.push([wa,'Bu Rina','Atap Alderon, ukuran sudah dicek. Tolong kirim penawaran via email ke rina@example.invalid.']);
if(i===4){s.channel=em;s.subject='Penawaran QUO-01 • Kanopi Cibinong';s.draft[em]=s.draft[em]||'Selamat siang, Bu Rina. Berikut penawaran QUO-01 untuk kanopi di Cibinong. Silakan periksa rincian pada dokumen terlampir.'}
if(i===5){s.messages.push([s.channel,'Sales',s.draft[s.channel]+' · QUO-01-v1.pdf']);s.messages.push([s.channel,'Bu Rina','Saya setuju dengan QUO-01 versi 1 dan termin 30% / 70%.']);s.draft[s.channel]='';s.failed=false}
if(i===7)entry(ref,'Piutang','Uang muka',dp);
if(i===8)entry(ref,'Bank','Piutang',dp);
if(i===12||i===13)entry(ref,'Persediaan','Penerimaan belum difakturkan',i===12?2500000:1500000);
if(i===14)entry(ref,'Penerimaan belum difakturkan','Utang',4000000);
if(i===15)entry(ref,'Utang','Bank',4000000);
if(i===16){entry(ref,'Biaya bahan','Persediaan',6000000);entry(ref,'Biaya upah','Bank',2000000)}
if(i===17&&s.ncr===2)s.ncr=3;
if(i===19)entry(ref,'Uang muka','Pendapatan',dp);
if(i===20)entry(ref,'Piutang','Pendapatan',last);
if(i===21)entry(ref,'Bank','Piutang',last-s.part);
log(ref,role,i===17&&s.ncr===3?'Inspeksi ulang lulus · NCR ditutup':action);s.i++
}
function rejectQC(){s.ncr=1;log('NCR-01','QC','Finishing perlu diperbaiki');renderIfReady()}
function renderIfReady(){if(page!==undefined)render()}
function repair(){if(s.ncr!==1)return;s.ncr=2;entry('COST-01','Biaya perbaikan','Bank',200000);log('COST-01','Supervisor + Finance','Perbaikan dibayar • terkait NCR-01');render()}
function go(n){document.body.classList.remove('open');page=n;render();window.scrollTo(0,0)}
function next(){
let {i,ar,ap}=calc();
if(i>=steps.length)return;
if(i===9&&(s.transit||s.other))return notify('Kembalikan stok ke gudang utama sebelum reservasi.');
if(i===5)return sendMsg();
if(i===17&&s.ncr===1)return $('confirm')?.checked?repair():notify('Periksa bukti pembayaran dahulu.');
if(i===14&&!s.matched)return notify('Faktur berbeda dari PO. Minta koreksi dahulu.');
if(i===18&&s.punch)return notify('Selesaikan daftar pekerjaan tersisa.');
if(i>=22&&(ar||ap||balance('Penerimaan belum difakturkan')||balance('Uang muka')||balance('Piutang')||balance('Utang')))return notify('Masih ada saldo yang harus diperiksa.');
if($('confirm')&&!$('confirm').checked)return notify('Konfirmasi pemeriksaan bukti dahulu.');
commit();if(steps[s.i]?.[1]===4)invTab=6;go(steps[s.i]?.[1]??8)
}
function btn(title,fn,primary=false){return '<button class="'+(primary?'main':'')+'" onclick="'+fn+'">'+title+'</button>'}
function box(t,b,cls=''){return '<div class="box '+cls+'"><h3>'+t+'</h3>'+b+'</div>'}
function line(t,v){return '<div class="row line"><span>'+t+'</span><b>'+v+'</b></div>'}
function metrics(a){return '<div class=metrics>'+a.map(([k,v])=>'<div class=box><small>'+k+'</small><div class=num>'+v+'</div></div>').join('')+'</div>'}
function table(head,rows){return '<div class=scroll><table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
function hint(t){return $('ai').checked?'<div class=hint><b>✦ Asisten lokal · simulasi</b><br>'+t+'</div>':'<div class=hint>Mode manual · Gunakan data dan prosedur kerja di bawah.</div>'}
function check(t){return '<label><input id=confirm type=checkbox> '+t+'</label>'}
function assistantPanel(){
if(!$('ai').checked)return '';
const {i,stock,reserved,cost,ar,ap,price,billed}=calc();
const answers=[
[i===24?'Semua tugas selesai. Lihat rekonsiliasi REC-01.':steps[i][2]+' perlu menangani '+steps[i][3]+'. '+steps[i][6],steps[i]?.[1]??8],
['Fisik '+stock+' batang, reservasi '+reserved+' batang. '+(i<10?'Kebutuhan contoh 12 batang, kekurangan 8 batang.':i<=16?'Sisa PO '+(i<12?'belum dipesan':8-calc().rec+' batang')+'.':'12 batang sudah dipakai untuk WO-01.')+' Sumber · kartu stok.',4],
['Piutang '+rp(ar)+', utang '+rp(ap)+'. '+(i>=7?'DPP belum ditagih '+rp(price-billed)+'.':'Kontrak belum aktif.')+' Sumber · alokasi invoice.',7],
[i<20?'Biaya sementara '+rp(cost)+'. Margin akhir belum tersedia sampai BAST.':'Laba '+rp(price-cost)+' dari kontrak '+rp(price)+'. '+(s.ncr?'COST-01 menambah Rp200.000 untuk perbaikan.':'Biaya sesuai EST-01.'),8]
];
const a=answers[s.ask??0];
return box('✦ Tanya proyek · simulasi','<select aria-label="Pertanyaan proyek" onchange="s.ask=+this.value;render()">'+['Apa tugas berikutnya?','Berapa sisa bahan?','Berapa sisa tagihan?','Bagaimana margin proyek?'].map((q,n)=>'<option value='+n+((s.ask??0)===n?' selected':'')+'>'+q+'</option>').join('')+'</select><div class=hint>'+a[0]+'</div>'+btn('Buka '+sections[a[1]],'go('+a[1]+')'))
}
function context(){
const {i,price,dp,ar,ap,stock,progress,cost,rec}=calc();
return assistantPanel()+box('Rina · Cibinong',line('Pekerjaan','Kanopi 24 m²')+line('Proyek',i>1?'SK-026':'Calon proyek')+line('Kontrak',i>6?rp(price):'Belum aktif')+line('Progres fisik',progress+'%')+'<progress max=100 value='+progress+'></progress>'+line('Serah terima',i>19?'Ditandatangani':'Menunggu')+line('Status finansial',i===24?'Ditutup':i>6?'Terbuka':'Pra-kontrak'))+
box('Jejak terakhir',s.logs.slice(0,3).map(([n,r,u,a])=>'<div class=line><small>'+r+' · '+u+'</small><br>'+a+'</div>').join('')||'Pesan WA diterima')+btn('Lihat seluruh audit','go(10)')}
function detail(){
const {i,price,dp,last,ar}=calc();
return [
'MSG-01 · WhatsApp · Nomor kontak Rina terverifikasi dalam simulasi.',
'Bukti ukur SRV-01 · 4 m × 6 m · Alderon · akses pemasangan dikonfirmasi.',
'BOM contoh · 12 batang profil × Rp500.000. Kuantitas ini hanya untuk simulasi.',
'<label>Margin (%) <input id=margin type=number min=1 max=60 value="'+s.margin+'" onchange="margin(this.value)"></label>'+line('Harga jual',rp(price)),
line('Nilai sebelum pajak',rp(price))+line('Laba rencana',rp(price-8000000)),
'QUO-01-v1.pdf',
'Bukti MSG-02 · Rina menyetujui QUO-01 v1. DPP '+rp(price)+'.',
line('Rekening contoh','Bank ••1234')+line('DP',rp(dp)),
line('Mutasi BK-01',rp(dp)),
'12 dibutuhkan − 4 tersedia = 8 batang. Nilai PR Rp4.000.000.',
'PR-01 · 8 batang × Rp500.000 · sumber BOM-01.',
'PR-01 disetujui · Baja Jaya · 8 batang · Rp4.000.000.',
'Surat jalan SJ-01 · 5 batang layak diterima.',
'Surat jalan SJ-02 · 3 batang layak diterima.',
'PO 8 · Diterima 8 · Faktur '+(s.matched?'8 · Cocok':'9 · Selisih 1')+'<br>'+btn(s.matched?'Simulasi faktur 9 batang':'Terima faktur koreksi','s.matched=!s.matched;render()'),
'Mutasi BK-02 · Baja Jaya · Rp4.000.000.',
'WO-01 · Keluar 12 batang senilai Rp6.000.000. Upah dibayar Rp2.000.000.',
s.ncr===1?'NCR-01 terbuka · Finishing perlu diulang. Bukti biaya COST-01 Rp200.000.':s.ncr===2?'Perbaikan selesai. Inspeksi ulang diperlukan. Biaya sudah dibukukan.':'Checklist dimensi, sambungan dan finishing.',
'Instalasi 30% dari bobot proyek. '+btn(s.punch?'Tutup punch list':'Tambahkan punch list','togglePunch()')+(s.punch?'<div class=warn>Perapihan cat belum selesai.</div>':''),
'BAST-01 · Bukti tanda tangan Rina dan supervisor. Bobot akhir 10%.',
line('Sisa DPP',rp(last)),
line('Sisa piutang',rp(ar))+(s.part?'Pembayaran sebagian sudah dicatat.':btn('Simulasikan bayar sebagian Rp1 juta','partial()')),
'Bandingkan transaksi dengan buku besar di bawah. Pastikan seluruh komitmen selesai.',
'REC-01 selesai. Retensi dan komitmen terbuka nihil.'
][i]
}
function margin(v){const m=Number(v);if(m>=1&&m<=60&&Number.isInteger(m))s.margin=m;else notify('Gunakan margin bulat 1–60% untuk demo.');render()}
function togglePunch(){s.punch=!s.punch;log('PUNCH-01','Supervisor',s.punch?'Perapihan cat diperlukan':'Perapihan selesai');render()}
function partial(){if(s.i!==21||s.part)return;s.part=1000000;entry('PAY-02A','Bank','Piutang',s.part);log('PAY-02A','Finance','Pembayaran sebagian Rp1 juta');render()}
function task(){
const t=steps[s.i];if(!t)return box('✓ Proyek selesai','Seluruh tahap telah tercatat. '+btn('Mulai dari pesan','resetDemo(0)'));
const [phase,menu,role,ref,title,act,tip]=t,i=s.i;
const here=menu===page;
let body='<div class=row><span class=eyebrow>'+role+'</span><span class=pill>'+ref+'</span></div><h2 style="margin-top:12px">'+(i===17&&s.ncr===1?'Tindak lanjuti NCR':title)+'</h2>'+hint(tip);
if(!here)return box('Tugas berikutnya',body+btn('Buka '+sections[menu]+' →','go('+menu+')',true));
if(i===5)return box('Tugas aktif',body+'Gunakan kolom balasan di bawah untuk mengirim PDF simulasi.');
let verify=[1,2,4,6,8,10,11,12,13,14,15,16,17,18,19,21,22,23].includes(i);
return box('Tugas aktif',body+'<div class=line>'+detail()+'</div>'+(verify?check(i===17&&s.ncr===1?'Bukti perbaikan dan pembayaran sudah diperiksa':'Data dan bukti sudah diperiksa'):'')+'<div class=actions>'+btn(i===17&&s.ncr===1?'Catat biaya & inspeksi ulang':act,'next()',true)+(i===17&&!s.ncr?btn('Gagal · buka NCR','rejectQC()'):'')+'</div>')
}
function sendMsg(){
const text=(s.draft[s.channel]||'').trim();
if(!text||(s.channel===em&&!s.subject.trim()))return notify('Lengkapi pesan dan subjek email.');
if($('failure').checked){s.failed=true;log('OUT','Sales',s.channel+' gagal · draf dipertahankan');render();return}
if(s.i===5){commit();go(2);return}
s.messages.push([s.channel,'Sales',text]);s.draft[s.channel]='';s.failed=false;log('OUT','Sales','Balasan '+s.channel+' diterima penyedia simulasi');render()
}
function suggest(){if(s.draft[s.channel])return notify('Kosongkan draf sebelum memakai templat.');s.draft[s.channel]=s.i===5?'Bu Rina, berikut penawaran QUO-01 untuk ditinjau.':s.i<2?'Bu Rina, boleh konfirmasi jenis atap dan mengirim foto lokasi pemasangan?':s.i>=20?'Bu Rina, apakah dokumen serah terima sudah diterima?':'Bu Rina, apakah ada informasi tambahan mengenai proyek kanopi di Cibinong?';render()}
function inbox(){
return box('Rina • '+(s.assigned?'Sales':'Belum ditugaskan'),'<div class=chat id=chat>'+s.messages.map(([ch,u,t])=>'<div class="msg '+(u==='Sales'?'out':'')+'"><small>'+ch+' · '+u+'</small><br>'+esc(t)+'</div>').join('')+'</div>'+
(s.failed?'<div class=warn>Pengiriman gagal. Periksa tujuan sebelum mengulangi.</div>':'')+
'<div class=actions>'+btn('WhatsApp','s.channel=wa;render()',s.channel===wa)+btn('Email','s.channel=em;render()',s.channel===em)+'</div><p>'+(s.channel===wa?'Rina · +62 8XX 0000':'rina@example.invalid<br><input aria-label="Subjek" value="'+esc(s.subject)+'" oninput="s.subject=this.value">')+'</p>'+
(s.i===5?'<span class=pill>PDF · QUO-01-v1 · '+rp(calc().price)+'</span>':'')+
'<textarea aria-label="Pesan" placeholder="Ketik balasan…" oninput="s.draft[s.channel]=this.value">'+esc(s.draft[s.channel]||'')+'</textarea><label><input type=checkbox id=failure> Simulasi pengiriman gagal</label><div class=actions>'+btn($('ai').checked?'✦ Saran balasan':'Templat','suggest()')+btn('Kirim '+s.channel+(s.i===5?' + PDF':''),'sendMsg()',true)+btn(s.reminder?'Batalkan pengingat':'Ingatkan besok 09.00','s.reminder=!s.reminder;render()')+'</div>')}
function finance(){
const {ar,ap,billed,paid,dp,last,i}=calc();
return box('Tagihan dan alokasi',line('DP · INV-01',i<8?'Belum terbit':i===8?rp(dp):'Lunas')+line('Akhir · INV-02',i<21?'Belum terbit':ar?rp(ar):'Lunas')+line('Ditagih',rp(billed))+line('Diterima',rp(paid))+line('Utang pemasok Rina',rp(ap))+line('Utang pemasok site',rp(siteOutstanding()))+line('Saldo bank contoh',rp(balance('Bank'))))+
box('Jurnal berpasangan',table(['Bukti','Debit','Kredit','Nilai per sisi'],s.journal.map(([r,d,c,n])=>[r,d,c,rp(n)]))+line('Total tiap sisi',rp(s.journal.reduce((a,r)=>a+r[3],0))))}
function view(){
const {i,price,progress,ar,ap,stock,reserved,cost,rec,billed}=calc();
switch(page){
case 0:return box('Alur proyek',phases.map((p,n)=>'<div class="row line"><div><small>0'+(n+1)+'</small> '+p+'</div>'+btn(i===24||steps[i][0]>n?'✓ Selesai':steps[i][0]===n?'Lanjutkan →':'Lihat','go('+(i<24&&steps[i][0]===n?steps[i][1]:[1,2,2,7,3,5,6,7][n])+')')+'</div>').join(''))+box('Perlu perhatian',s.failed?'Pengiriman gagal':s.reminder?'Rina · besok 09.00':s.ncr===1?'NCR-01 terbuka':s.punch?'Perapihan cat':s.i===24?'Tidak ada tugas terbuka':'Lanjutkan tugas aktif di atas.');
case 1:return inbox();
case 2:return box('Dasar estimasi · contoh',line('Lokasi','Cibinong')+line('Ukuran','4 × 6 m')+line('Material · 12 batang',rp(6000000))+line('Upah',rp(2000000))+line('HPP',rp(8000000))+line('Margin target',s.margin+'%')+line(i>4?'QUO-01 · disetujui':'Simulasi harga',rp(price))+line('Status kontrak',i>6?'Aktif':'Belum aktif')+btn('Buka riwayat pelanggan','go(1)'));
case 3:return box('Baja Jaya · profil contoh',line('Permintaan',i>9?'8 batang':'Belum dibuat')+line('PO-01',i>11?'Rp4.000.000':'Belum disetujui')+line('Barang diterima',rec+' batang')+line('Sisa PO',i>11?8-rec:'—')+line('Faktur',i>15?'Lunas':i>14?'Disetujui':rec<8?'Tahan hingga lengkap':s.matched?'Cocok':'Selisih')+btn('Buka gudang','go(4)'));
case 4:return box('Gudang utama · batang',line('Awal',4)+line('Penerimaan',rec)+line('Keluar',i>16?12:0)+line('Fisik',stock)+line('Reservasi',reserved)+line('Bebas',stock-reserved)+line('Nilai buku',rp(balance('Persediaan')))+btn('Periksa PO','go(3)'));
case 5:return box('Papan produksi',line('WO-01',i>16?'Fabrikasi selesai':i===16?'Siap':'Menunggu')+line('QC',i>17?'Lulus':s.ncr?'Gagal':'Menunggu')+line('NCR-01',['Tidak ada','Terbuka','Inspeksi ulang','Ditutup'][s.ncr])+line('Perbaikan',rp(s.ncr>=2?200000:0))+line('Biaya aktual',rp(cost)));
case 6:return box('Bobot progres terverifikasi',line('Fabrikasi dan QC',i>=18?'60 / 60':'0 / 60')+line('Instalasi',i>=19?'30 / 30':'0 / 30')+line('Serah terima',i>=20?'10 / 10':'0 / 10')+line('Punch list',s.punch?'1 terbuka':'0 terbuka')+'<progress max=100 value='+progress+'></progress>');
case 7:return finance();
case 8:return box('Laba proyek',line('DPP kontrak',i>6?rp(price):'—')+line('Belum ditagih',i>6?rp(price-billed):'—')+line('Biaya aktual',rp(cost))+line('Laba akhir',i>=20?rp(price-cost):'Menunggu BAST')+line('Margin akhir',i>=20?((price-cost)*100/price).toFixed(1)+'%':'Belum final')+hint(i<20?'Periksa transaksi biaya dan bukti progres sebelum menyimpulkan laba.':s.ncr?'COST-01 menambah biaya Rp200.000. Penutupan NCR tidak memposting biaya lagi.':'Biaya sesuai rencana. Tidak ada pekerjaan ulang.'))+box('Neraca saldo',table(['Akun','Debit','Kredit'],[...new Set(s.journal.flatMap(r=>r.slice(1,3)))].map(a=>[a,rp(Math.max(0,balance(a))),rp(Math.max(0,-balance(a)))]))+btn('Lihat bukti jurnal','go(7)'));
case 9:return box('Data acuan demo',line('Pelanggan','Rina')+line('Pemasok','Baja Jaya')+line('Profil / batang',rp(500000))+line('Rekening','Bank ••1234')+line('Pajak & retensi','0 · contoh')+line('Peran','10 · bergantian'))+box('Profil AI yang diusulkan',line('Model','qwen3.5-4b-64k:latest')+line('Perangkat','M1 · 8 GB')+line('Konteks uji','2.048 token')+line('Pekerja','1')+line('Koneksi nyata','Tidak aktif')+'<p>Asisten demo memakai aturan dan teks contoh. Gunakan sakelar di atas untuk mode manual.</p>');
case 10:return box('Aktivitas · terbaru dahulu',s.logs.length?table(['#','Sumber','Peran','Kegiatan'],s.logs):'Belum ada tindakan.')+finance()
}}
