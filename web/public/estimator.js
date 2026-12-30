const elRab=id=>document.getElementById(id)
const calc=elRab('calc'),dimension=elRab('dimension'),rate=elRab('rate'),price=elRab('price')
const rabLink=text=>document.querySelector('header .btn').href+'?text='+encodeURIComponent(text)
const {job,long,wide,place,qty}=calc.elements
const rupiah=n=>'Rp'+Math.round(n).toLocaleString('id-ID')
const items=[]
const el=id=>document.getElementById(id)
function current(){
 const area=Number((long.value*wide.value*qty.value).toFixed(4))
 const amount=Math.round(area*job.value)
 if(!calc.checkValidity()||!Number.isSafeInteger(amount)||amount<=0)return null
 return [job.selectedOptions[0].text,long.value+' × '+wide.value+' m × '+qty.value+' unit',area,'m²',Number(job.value),amount]
}
function estimate(){
 dimension.textContent=job.selectedOptions[0].dataset.vertical==='true'?'Tinggi':'Lebar'
 const row=current()
 rate.textContent=row?row[2].toLocaleString('id-ID',{maximumFractionDigits:4})+' m² × '+rupiah(row[4])+'/m²':'Periksa ukuran dan jumlah'
 price.value=row?rupiah(row[5]):'—'
 el('site').textContent='Lokasi: '+(place.value.trim()||'belum ditentukan')
}
const line=row=>row[0]+' · '+row[1]+' · '+row[2]+' m² × '+rupiah(row[4])+' = '+rupiah(row[5])
function refresh(){
 el('lines').replaceChildren(...items.map((row,i)=>{
  const li=document.createElement('li'),remove=document.createElement('button')
  li.textContent=line(row)+' '
  remove.textContent='Hapus'
  remove.type='button'
  remove.onclick=()=>{items.splice(i,1);refresh()}
  li.append(remove)
  return li
 }))
 el('total').textContent=items.length?'Total estimasi '+rupiah(items.reduce((sum,r)=>sum+r[5],0)):'Belum ada pekerjaan.'
 for(const id of ['csv','printRab','sendRab'])el(id).disabled=!items.length
}
// Use the existing Google tag. Never forward form values or WhatsApp URLs.
function trackRab(name,format){
 if(typeof window==='undefined'||!items.length)return
 try{
  const params={send_to:'G-VW4XTQ7SZ2'}
  if(format)params.file_format=format
  if(typeof window.gtag==='function')window.gtag('event',name,params)
  else if(Array.isArray(window.dataLayer)){
   function queue(){window.dataLayer.push(arguments)}
   queue('event',name,params)
  }
 }catch{/* Analytics must never prevent a quote or export. */}
}
calc.oninput=estimate
calc.onsubmit=e=>{
 e.preventDefault()
 const row=current()
 if(row){items.push(row);refresh();trackRab("rab_calculate")}
}
el('sendRab').onclick=()=>{trackRab("rab_whatsapp");window.open(rabLink(['Halo Sakira, mohon konfirmasi simulasi awal berikut (tarif belum dikonfirmasi):',el('site').textContent,...items.map(line),el('total').textContent].join('\n')),'_blank','noopener')}
el('printRab').onclick=()=>{trackRab('rab_print');window.print()}
function rabCsv(){
 const rows=[['NO','ITEM PEKERJAAN','SPESIFIKASI','VOLUME','SATUAN','HARGA SATUAN (Rp)','JUMLAH (Rp)'],...items.map((row,i)=>[i+1,...row]),['','TOTAL SIMULASI (tarif belum dikonfirmasi)','','','','',items.reduce((sum,r)=>sum+r[5],0)]]
 return rows.map(r=>r.map(v=>typeof v==='number'?String(v).replace('.',','):'"'+v.replaceAll('"','""')+'"').join(';')).join('\r\n')
}
el('csv').onclick=()=>{
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob(['\uFEFF',rabCsv()],{type:'text/csv;charset=utf-8'}))
 a.download='Estimasi-Sakira.csv'
 a.click()
 trackRab('rab_download','csv')
 setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
estimate()
refresh()
