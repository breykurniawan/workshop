import area from './data/area.json'
import services from './data/services.json'
import products from './data/products.json'
import projects from './data/projects.json'
import articles from './data/articles.json'
import estimators from './data/estimators.json'
type Entry={title:string;slug:string;description?:string;system?:string;channel?:string;category?:string;image?:string;body?:string;seoTitle?:string;seoDescription?:string;ogImage?:string;brief?:string}
export const groups:{path:string;label:string;items:Entry[]}[]=[
 {path:'layanan',label:'Layanan',items:services.items},
 {path:'produk',label:'Katalog material',items:products.items},
 {path:'portofolio',label:'Portofolio',items:projects.items},
 {path:'estimasi-biaya',label:'Kalkulator biaya',items:estimators.items},
 {path:'area',label:'Area survei dan pemasangan',items:area.items},
 {path:'artikel',label:'Artikel',items:articles.items}
]
