
document.querySelector('.clients').onclick=event=>{
 const dialog=document.getElementById('logos')
 dialog.querySelector('img').src=document.getElementById('clientSheet').src
 dialog.showModal()
 event.preventDefault()
}
document.querySelectorAll('#matFilters button').forEach(button=>{
 button.onclick=()=>{
  const type=button.dataset.type
  for(const item of button.parentElement.children)item.setAttribute('aria-pressed',item===button)
  for(const item of document.querySelectorAll('#products article'))item.hidden=type!=='all'&&type!==item.dataset.kind
 }
})

const works=Array.from(document.querySelectorAll('#gallery .card'),card=>[Number(card.dataset.id),card.textContent.trim(),card.dataset.category])
const count=Math.min(3,works.length)
const cards=new Map(Array.from(document.querySelectorAll('#gallery .card'),card=>[Number(card.dataset.id),card]))
const src=w=>cards.get(w[0]).querySelector('img').src
const wa=text=>document.querySelector('header .btn').href+'?text='+encodeURIComponent(text)
let hero=0,active=0,visible=works
function slide(step){
 hero=(hero+step+count)%count
 cover.src=src(works[hero])
 cover.alt=works[hero][1]
 caption.textContent='0'+(hero+1)+' / 0'+count+'　 '+cover.alt
}
function showPhoto(i){
 active=(i+visible.length)%visible.length
 const w=visible[active]
 titlePhoto.textContent=photo.alt=w[1]
 photo.src=src(w)
 ask.href=wa('Halo Sakira, saya tertarik dengan proyek '+w[1]+'. Bisa konsultasi?')
 document.getElementById('detailLink').href=cards.get(w[0]).dataset.link
 if(!viewer.open)viewer.showModal()
}
viewer.onkeydown=e=>{
 if(e.key==='ArrowLeft')showPhoto(active-1)
 if(e.key==='ArrowRight')showPhoto(active+1)
}
for(const category of ['Semua',...new Set(works.map(w=>w[2]))]){
 const b=document.createElement('button')
 b.className='chip'
 b.textContent=category
 filters.append(b)
 b.onclick=()=>{
  for(const item of filters.children)item.setAttribute('aria-pressed',item===b)
  visible=works.filter(w=>category==='Semua'||w[2]===category)
  gallery.replaceChildren(...visible.map((w,i)=>{
   const card=cards.get(w[0])
   card.onclick=()=>showPhoto(i)
   return card
  }))
 }
}
filters.firstChild.click()
