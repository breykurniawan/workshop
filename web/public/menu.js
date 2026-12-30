{
const menu=document.getElementById('menu'),links=document.getElementById('links')
function toggleMenu(open){
 links.classList.toggle('open',open)
 menu.setAttribute('aria-expanded',open)
}
menu.onclick=()=>toggleMenu(!links.classList.contains('open'))
links.onclick=()=>toggleMenu(false)
document.addEventListener('keydown',e=>{if(e.key==='Escape')toggleMenu(false)})
}
// Supply GA4 on production pages without an existing Google tag.
if (typeof window !== 'undefined' &&
    ['workshopsakira.com','www.workshopsakira.com'].includes(window.location.hostname) &&
    !document.querySelector('script[src*="googletagmanager.com/gtm.js"],script[src*="googletagmanager.com/gtag/js"]') &&
    typeof window.gtag !== 'function') {
 const id='G-VW4XTQ7SZ2'
 window.dataLayer=window.dataLayer||[]
 window.gtag=function(){window.dataLayer.push(arguments)}
 window.gtag('js',new Date())
 window.gtag('config',id)
 const tag=document.createElement('script')
 tag.async=true
 tag.src='https://www.googletagmanager.com/gtag/js?id='+id
 document.head.append(tag)
}
