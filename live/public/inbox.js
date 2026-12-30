(() => {
  const root = document.querySelector('.wi');
  if (!root) return;
  const el = id => document.getElementById('wi-'+id);
  const search = el('search'), filter = el('filter');
  const {user,conv} = root.dataset;
  const prefix = 'sakira.wa.'+user+'.';
  const read = (store,key) => {try{return window[store].getItem(prefix+key)}catch{return null}};
  function save(store,key,value){
    try {
      if(value) window[store].setItem(prefix+key,value);
      else window[store].removeItem(prefix+key);
      return true;
    } catch {return false}
  }
  function apply(){
    const term = search.value.trim().toLowerCase();
    let count = 0;
    for (const row of root.querySelectorAll('.wi-case')){
      row.hidden = Boolean((filter.value && row.dataset.state!==filter.value) ||
        !(row.textContent+' '+row.dataset.phone).toLowerCase().includes(term));
      if(!row.hidden) count++;
    }
    el('empty').hidden = count>0;
  }
  search.oninput = filter.onchange = apply;
  apply();
  if(!conv){
    setInterval(async()=>{
      if(document.hidden || search.value) return;
      try {
        const res=await fetch('/whatsapp',{cache:'no-store'});
        if(res.ok && (await res.text()).includes('data-conv="')) location.reload();
      } catch {}
    },15000);
    return;
  }
  const feed = root.querySelector('.wi-feed');
  feed.scrollTop = feed.scrollHeight;
  if (el('form')){
    const form = el('form'), box = form.querySelector('textarea'), key = 'draft.'+conv;
    if(form.dataset.sent==='true' && read('sessionStorage','sending')===conv){
      save('sessionStorage',key,'');
      save('sessionStorage','sending','');
    }
    box.value = read('sessionStorage',key) || '';
    box.oninput = () => {
      el('note').textContent=save('sessionStorage',key,box.value)?'':'Draf tidak dapat disimpan di tab ini.';
    };
    function insert(text){
      if(box.value.trim()){el('note').textContent='Kosongkan draf dahulu agar tulisan Anda tidak tertimpa.';return}
      box.value=text;box.oninput();box.focus();
    }
    el('template').onclick=()=>insert('Terima kasih sudah menghubungi Workshop Sakira. Kami akan memeriksa kebutuhan Anda dan segera mengabari Anda kembali.');
    el('clear').onclick=()=>{box.value='';box.oninput();box.focus()};
    if(el('copy')) el('copy').onclick=()=>insert(feed.querySelector('.wi-bubble:last-child .wi-text')?.textContent || '');
    form.addEventListener('submit',()=>save('sessionStorage','sending',conv));
  }
  function reminders(){
    for(const row of root.querySelectorAll('.wi-case')){
      const time = Number(read('localStorage','due.'+row.dataset.id));
      row.toggleAttribute('data-due',time>0 && time<=Date.now());
    }
    const due = Number(read('localStorage','due.'+conv));
    el('due').textContent=due?(due<=Date.now()?'Jatuh tempo · ':'')+new Date(due).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'}):'';
    el('remind').textContent=due?'Hapus pengingat':'Ingatkan besok · 09.00';
  }
  el('remind').onclick=()=>{
    const d=new Date();d.setDate(d.getDate()+1);d.setHours(9,0,0,0);
    const key='due.'+conv;
    if(save('localStorage',key,read('localStorage',key)?'':String(+d))) reminders();
    else el('due').textContent='Browser menolak penyimpanan.';
  };
  reminders();
  // Keep the recipient fixed, even if another contact becomes the newest chat.
  async function refresh(){
    if(document.hidden || document.querySelector('dialog[open]')) return;
    try{
      const res=await fetch('/whatsapp/'+conv,{cache:'no-store',signal:AbortSignal.timeout(9000)});
      if(!res.ok) throw Error();
      const next=new DOMParser().parseFromString(await res.text(),'text/html').querySelector('.wi');
      if(next?.dataset.user!==user || next.dataset.conv!==conv) throw Error();
      const list=root.querySelector('.wi-cases');
      const fresh=next.querySelector('.wi-cases');
      if(list.innerHTML!==fresh.innerHTML && !list.contains(document.activeElement)){
        const top=list.scrollTop;
        list.replaceWith(fresh);apply();fresh.scrollTop=top;
        root.querySelector('.wi-list h2 small').textContent=next.querySelector('.wi-list h2 small').textContent;
        for(const opt of filter.options) opt.textContent=next.querySelector('#wi-filter').options[opt.index].textContent;
      }
      const incoming=next.querySelector('.wi-feed');
      if(incoming.innerHTML!==feed.innerHTML && !feed.contains(document.activeElement)){
        const bottom=feed.scrollHeight-feed.scrollTop-feed.clientHeight<60;
        feed.replaceChildren(...incoming.childNodes);
        if(bottom) feed.scrollTop=feed.scrollHeight;
      }
      root.querySelector('.wi-chat > .wi-line').replaceWith(next.querySelector('.wi-chat > .wi-line'));
      if(el('copy') && next.querySelector('#wi-copy')) el('copy').hidden=next.querySelector('#wi-copy').hidden;
      el('live').textContent='Diperbarui '+new Date().toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});
      reminders();
    }catch{el('live').textContent='Pembaruan gagal. Muat ulang.'}
  }
  setInterval(refresh,15000);
})();
