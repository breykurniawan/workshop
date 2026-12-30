import type {APIRoute} from 'astro'
const field=(name:string,label:string,widget='string',options:Record<string,unknown>={})=>({name,label,widget,...options})
const title=field('title','Judul')
const description=field('description','Deskripsi','text')
const slug=field('slug','Alamat halaman','string',{pattern:['^[a-z0-9]+(-[a-z0-9]+)*$','Gunakan huruf kecil, angka, dan tanda hubung. Jangan ubah setelah tayang.']})
const phone=(key:string,label:string)=>field(key,label,'string',{pattern:['^62[0-9]{8,13}$','Gunakan format 628xxx']})
const file=(name:string,label:string,fields:ReturnType<typeof field>[],list=true)=>({
 name,label,file:'src/data/'+name+'.json',format:'json',
 fields:list?[field('items',label,'list',{min:1,...(name==='estimators'?{allow_add:false}:{}),summary:'{{fields.title}}',fields})]:fields
})
const seo=[field('seoTitle','Judul SEO tanpa nama brand','string',{required:false}),field('seoDescription','Deskripsi SEO','text',{required:false}),field('ogImage','Gambar saat dibagikan','image',{required:false})]
const hour=(key:string,label:string)=>field(key,label,'string',{pattern:['^([01][0-9]|2[0-3]):[0-5][0-9]$','Gunakan format 08:00 WIB tanpa tulisan WIB']})
const files=[
 file('estimators','Kalkulator biaya',[title,field('slug','Kode','hidden'),description,field('body','Panduan ukuran','text'),...seo]),
 file('site','Identitas dan kontak',[title,description,field('company','Nama perusahaan'),field('logo','Logo','image'),field('headline','Judul utama'),field('second','Baris kedua'),field('intro','Pengantar','text'),field('profile','Tentang kami','text'),phone('phone','WhatsApp utama'),phone('interior','WhatsApp interior'),field('address','Jalan dan kelurahan'),field('locality','Kecamatan dan kabupaten'),field('region','Provinsi'),field('postal','Kode pos','string',{pattern:['^[0-9]{5}$','Masukkan lima angka']}),field('placeId','Google Maps Place ID'),hour('weekdayOpen','Buka Senin–Jumat'),hour('weekdayClose','Tutup Senin–Jumat'),hour('satOpen','Buka Sabtu'),hour('satClose','Tutup Sabtu'),field('clients','Logo klien','image')],false),
 file('projects','Portofolio · tiga foto teratas menjadi banner',[title,slug,...seo,field('image','Foto','image'),field('category','Kategori'),field('description','Keterangan','text',{required:false})]),
 file('industry','Keterangan proyek industri',[field('items','Proyek','list',{min:6,max:6,allow_add:false,fields:[title,description,field('position','Posisi foto','hidden')]})],false),
 file('testimonials','Testimoni pelanggan',[field('items','Testimoni','list',{required:false,default:[],fields:[field('title','Nama tampilan'),field('quote','Ulasan','text'),field('approved','Pelanggan menyetujui publikasi','boolean',{default:false,required:false})]})],false),
 file('services','Layanan',[title,slug,...seo,description,field('body','Panduan layanan','text',{required:false}),field('brief','Persiapan penawaran','text',{required:false}),field('channel','Kontak','select',{options:['utama','interior']})]),
 file('products','Produk',[title,slug,...seo,description,field('system','Sistem'),field('kind','Filter','select',{options:['boltless','conventional','structural']})]),
 file('prices','Harga jual publik per m²',[title,field('price','Rupiah','number',{value_type:'int',min:1}),field('group','Jenis kalkulator','select',{options:['kanopi','pagar','mezzanine']})]),
 file('faq','Pertanyaan umum',[title,field('answer','Jawaban','text')]),
 file('area','Area layanan',[title,slug,...seo,description,field('body','Panduan survei','text')]),
 file('articles','Artikel',[title,slug,...seo,description,field('body','Isi artikel','text')])
]
export const GET:APIRoute=()=>{
 const repo=import.meta.env.CMS_REPO
 const auth=import.meta.env.CMS_AUTH_URL
 const local=import.meta.env.DEV
 const config=local||repo&&auth?{
 backend:{name:'github',repo:local?'local/sakira':repo,branch:'main',...(local?{}:{base_url:auth,auth_endpoint:'auth'})},
 ...(local?{local_backend:{url:'http://127.0.0.1:8082/api/v1'}}:{}),site_url:'https://workshopsakira.com',
 media_folder:'public/media',public_folder:'/media',
 collections:[{name:'website',label:'Website Sakira',editor:{preview:false},files}]
 }:{}
 return new Response(JSON.stringify(config,null,2),{headers:{'Content-Type':'application/yaml'}})
}
