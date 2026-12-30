import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const read=p=>fs.readFileSync(p,'utf8')
const data=k=>JSON.parse(read('src/data/'+k+'.json'))
const home=read('dist/index.html')
test('Konten dan alamat halaman',()=>{
 for(const key of ['services','products','projects','articles','prices','faq']){
  const rows=data(key).items
  assert.ok(rows.length)
  const used=new Set()
  for(const row of rows){
   assert.ok(row.title.trim())
   if(key==='prices'){assert.ok(Number.isSafeInteger(row.price)&&row.price>0);continue}
   if(key==='faq')continue
   assert.match(row.slug,/^[a-z0-9]+(-[a-z0-9]+)*$/)
   assert.ok(!used.has(row.slug));used.add(row.slug)
  }
 }
 for(const key of ['phone','interior'])assert.match(data('site')[key],/^62\d{8,13}$/)
})
test('Aset, tautan lokal, metadata dan sitemap',()=>{
 const sitemap=read('dist/sitemap.xml')
 for(const file of fs.readdirSync('dist',{recursive:true}).filter(p=>p.endsWith('.html'))){
  const html=read('dist/'+file)
  if(!file.startsWith('admin/')){
   assert.ok(sitemap.includes('https://workshopsakira.com/'+file.replace('index.html','')))
   assert.ok(html.includes('rel="canonical"'))
   JSON.parse(html.match(/application\/ld\+json"[^>]*>(.*?)<\/script>/s)[1])
  }
  for(const [,p] of html.matchAll(/(?:href|src|data-link)="(\/[^"#?]*)/g)){
   assert.ok(fs.existsSync('dist'+decodeURI(p)+(p.endsWith('/')?'index.html':'')),file+' '+p)
  }
 }
 assert.equal((home.match(/class="card"/g)||[]).length,data('projects').items.length)
 assert.equal((home.match(/data-kind="/g)||[]).length,data('products').items.length)
 assert.ok(!read('dist/admin/config.yml').includes('local_backend'))
})
test('Konfigurasi Decap lokal sesuai dengan semua kolom JSON',async()=>{
 const source=read('src/pages/admin/config.yml.ts').replaceAll('import.meta.env.DEV','true').replaceAll(/import.meta.env.CMS_[A-Z_]+/g,'undefined')
 const {stripTypeScriptTypes}=await import('node:module')
 const config=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'))
 const settings=await config.GET().json()
 assert.equal(settings.local_backend.url,'http://127.0.0.1:8082/api/v1')
 for(const file of settings.collections[0].files){
  const json=JSON.parse(read(file.file))
  const fields=file.fields[0].fields??file.fields
  for(const record of json.items??[json]){
   for(const f of fields)if(f.required!==false)assert.ok(f.name in record,f.name)
   for(const k of Object.keys(record))assert.ok(fields.some(f=>f.name===k),file.name+" "+k)
  }
 }
})
test('Filter, galeri dan RAB pada DOM simulasi',()=>{
 function element(){return {children:[],dataset:{},append(item){this.children.push(item);this.firstChild=this.children[0]},replaceChildren(...items){this.children=items},click(){this.onclick()},setAttribute(){},querySelector(){return {src:'image'}}}}
 const elements=Object.fromEntries([...home.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],element()]))
 const cards=data('projects').items.map((p,i)=>({...element(),textContent:p.title,dataset:{id:i,category:p.category}}))
 const buttons=['all','boltless','conventional','structural'].map(type=>({dataset:{type},setAttribute(){}}))
 buttons.forEach(b=>b.parentElement={children:buttons})
 const products=data('products').items.map(p=>({dataset:{kind:p.kind}}))
 const document={createElement:element,getElementById:id=>elements[id],querySelector:element,querySelectorAll:q=>q.includes('gallery')?cards:q.includes('matFilters')?buttons:products}
 const input=value=>({value})
 elements.calc.elements={long:input(6),wide:input(3),qty:input(1),place:input(''),job:{value:550000,selectedOptions:[{text:'Kanopi',dataset:{vertical:'false'}}]}}
 elements.calc.checkValidity=()=>true
 const context=vm.createContext({...elements,document})
 vm.runInContext(read('public/home.js'),context)
 vm.runInContext(read('public/estimator.js'),context)
 buttons[1].onclick()
 assert.equal(products.filter(p=>!p.hidden).length,products.filter(p=>p.dataset.kind==='boltless').length)
 elements.filters.children[1].click()
 assert.equal(elements.gallery.children.length,cards.filter(c=>c.dataset.category===cards[0].dataset.category).length)
 const add=()=>elements.calc.onsubmit({preventDefault(){}})
 add();elements.calc.elements.qty.value=2;add()
 assert.ok(context.rabCsv().endsWith('29700000'))
 elements.lines.children[0].firstChild.click()
 assert.ok(context.rabCsv().endsWith('19800000'))
 elements.calc.elements.long.value=0
 assert.equal(context.current(),null)
})

test('SEO halaman publik dan penawaran layanan',()=>{
 const titles=new Set(), descriptions=new Set()
 const urls=[...read('dist/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1])
 for(const url of urls){
  const path=new URL(url).pathname
  const html=read('dist'+path+'index.html')
  assert.ok(html.includes('rel="canonical" href="'+url+'"'),path)
  assert.ok(html.includes('property="og:url" content="'+url+'"'),path)
  assert.equal((html.match(/<h1\b/g)||[]).length,1,path)
  const title=html.match(/<title>(.*?)<\/title>/s)[1]
  const description=html.match(/name="description" content="([^"]+)"/)[1]
  assert.ok(!titles.has(title)&&!descriptions.has(description),path)
  titles.add(title)
  descriptions.add(description)
  const graph=JSON.parse(html.match(/application\/ld\+json"[^>]*>(.*?)<\/script>/s)[1])['@graph']
  const find=type=>graph.find(n=>n['@type']===type)
  if(path!=='/')assert.equal(find('BreadcrumbList').itemListElement.at(-1).item,url)
  if(/^\/layanan\/[^/]+\/$/.test(path)){
   assert.equal(find('Service').provider['@id'],find('LocalBusiness')['@id'])
   assert.ok(html.includes('Lokasi%20proyek'),path)
  }
 }
})

test('Kalkulator khusus memakai tarif CMS dan ukuran sesuai kategori',()=>{
 for(const [group,path,area] of [['kanopi','estimasi-biaya/kanopi',15],['pagar','estimasi-biaya/pagar',6],['mezzanine','layanan/mezzanine',18]]){
  const html=read('dist/'+path+'/index.html')
  const options=[...html.matchAll(/<option value="(\d+)" data-vertical="(true|false)">([^<]+)/g)]
  const expected=data('prices').items.filter(x=>x.group===group)
  assert.deepEqual(options.map(m=>Number(m[1])),expected.map(x=>x.price))
  assert.ok(html.includes('src="/estimator.js?v=20261224-7"')&&!html.includes('src="/home.js"'))
  const elements=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],{replaceChildren(){}}]))
  const inputs=Object.fromEntries([...html.matchAll(/<input[^>]*name="(long|wide|qty)"[^>]*value="([^"]+)"/g)].map(m=>[m[1],{value:m[2]}]))
  const [,value,vertical,text]=options[0]
  elements.calc.elements={...inputs,place:{value:'Bogor'},job:{value,selectedOptions:[{text,dataset:{vertical}}]}}
  elements.calc.checkValidity=()=>true
  const context=vm.createContext({document:{getElementById:id=>elements[id]}})
  vm.runInContext(read('public/estimator.js'),context)
  assert.equal(elements.dimension.textContent,group==='pagar'?'Tinggi':'Lebar')
  assert.equal(context.current()[5],area*expected[0].price)
 }
})

test('Alamat, jam dan Place ID sama di profil, rute dan data terstruktur',()=>{
 const site=data('site')
 const html=read('dist/lokasi/index.html')
 const business=JSON.parse(html.match(/application\/ld\+json"[^>]*>(.*?)<\/script>/s)[1])['@graph'].find(n=>n['@type']==='LocalBusiness')
 assert.equal(business.address.postalCode,site.postal)
 assert.equal(business.telephone,'+'+site.phone)
 assert.equal(new URL(business.hasMap).searchParams.get('query_place_id'),site.placeId)
 assert.ok(site.placeId.trim()&&home.includes('href="/lokasi/"'))
 for(const [i,entry] of business.openingHoursSpecification.entries()){
  assert.equal(entry.dayOfWeek.length,i===0?5:1)
  assert.ok(entry.opens<entry.closes && html.includes(entry.opens+'–'+entry.closes))
 }
 for(const page of [home,html]){
  assert.ok(page.includes('destination_place_id='+site.placeId))
  assert.ok(page.includes('query_place_id='+site.placeId))
  assert.ok(page.includes(site.address))
 }
})
