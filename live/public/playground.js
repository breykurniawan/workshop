(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('lab'), fields = form.elements, log = $('labLog'), notice = $('labNotice');
  const examples = {
    chat:'Buat draf balasan singkat untuk calon pelanggan yang ingin kanopi 4 × 6 meter. Tanyakan informasi yang kurang.',
    intent:'Berapa sisa piutang pelanggan yang jatuh tempo minggu ini?',
    extract:'Pagar besi hollow panjang 8 meter dan lebar 1,5 meter.'
  };
  const votes = new Map();
  function score() {
    const yes = [...votes.values()].filter(Boolean).length;
    $('score').textContent = yes+' benar · '+(votes.size-yes)+' salah';
  }
  function node(tag, text, parent) {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function state(online, text) {
    $('labState').textContent = text;
    $('labState').dataset.online = String(online);
    $('runLab').disabled = !online;
  }
  async function check() {
    $('checkLab').disabled = true;
    state(false,'Memeriksa…');
    try {
      const r = await fetch('/ai/playground/status',{redirect:'error',signal:AbortSignal.timeout(7000)});
      if (!r.ok) throw Error();
      const data = await r.json();
      fields.model.replaceChildren(new Option(data.model_version,data.model_version));
      state(true,'● Online');
      notice.textContent = 'Setiap pesan diuji terpisah.';
    } catch {
      state(false,'● Offline');
      notice.textContent = 'Periksa gateway, model, atau sesi login lalu cek ulang.';
    } finally { $('checkLab').disabled = false; }
  }
  $('checkLab').onclick = check;
  fields.temperature.oninput = () => { $('tempValue').value = fields.temperature.value; };
  form.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    fields.mode.value = b.dataset.mode;
    fields.message.value = examples[b.dataset.mode];
    fields.message.focus();
  });
  $('clearLab').onclick = () => {
    log.replaceChildren($('welcome'));
    $('welcome').hidden = false;
    fields.message.value = '';
    votes.clear();
    score();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    event.stopPropagation();
    if ($('runLab').disabled || !fields.message.value.trim()) return;
    const body = new URLSearchParams(new FormData(form));
    const mode = fields.mode.selectedOptions[0].text;
    const controls = [...form.querySelectorAll('button,select,input,textarea')];
    controls.forEach(el => el.disabled = true);
    notice.textContent = 'Model sedang menjawab…';
    try {
      const r = await fetch(form.action,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(68000)});
      if (r.status === 429) { notice.textContent='Model sibuk. Coba lagi sebentar.'; return; }
      if (r.status === 422) { notice.textContent='Periksa pesan dan batas token.'; return; }
      if (!r.ok) throw Error();
      const data = await r.json();
      $('welcome').hidden = true;
      const turn = node('article','',log);
      node('div',body.get('message'),turn).className='lab-question';
      node('strong',mode+' · Draf AI',turn);
      let answer = data.answer;
      if (body.get('mode') !== 'chat') {
        try { answer = JSON.stringify(JSON.parse(answer), null, 2); }
        catch { node('p','Format JSON tidak valid. Periksa jawaban mentah.',turn); }
      }
      node('pre',answer,turn);
      const seconds = data.elapsed_ms/1000;
      const metrics = [data.model_version, seconds.toFixed(2)+' dtk'];
      if (data.completion_tokens != null) metrics.push(data.completion_tokens+' token', (data.completion_tokens/seconds).toFixed(1)+' token/dtk total');
      node('small',metrics.join(' · '),turn);
      const row = node('div','',turn);
      for (const label of ['Benar','Salah']) {
        const b = node('button',label,row);
        b.type='button';
        b.setAttribute('aria-pressed','false');
        b.onclick = () => {
          votes.set(data.request_id,label==='Benar');
          for (const item of row.children) item.setAttribute('aria-pressed', String(item===b));
          score();
        };
      }
      fields.message.value = '';
      notice.textContent = 'Periksa draf sebelum digunakan.';
      log.scrollTop = log.scrollHeight;
    } catch {
      state(false,'● Perlu dicek');
      notice.textContent = 'Jawaban tidak tersedia atau terpotong. Cek ulang, lalu coba pesan lebih singkat atau tambah batas token.';
    } finally {
      controls.forEach(el => el.disabled=false);
      $('runLab').disabled = $('labState').dataset.online !== 'true';
      fields.message.focus({preventScroll:true});
    }
  };
  check();
})();
