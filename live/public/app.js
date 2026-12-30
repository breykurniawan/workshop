// Auto-isi nama kontak & nomor telepon dari pelanggan master yang dipilih pada form lead.
(function () {
  'use strict';

  function initCustomerAutofill() {
    var customerSelect = document.querySelector('select[name="customer_id"]');
    var contactInput = document.querySelector('input[name="contact_person"]');
    var phoneInput = document.querySelector('input[name="phone"]');
    if (!customerSelect || !contactInput || !phoneInput) return;

    var lastContact = '';
    var lastPhone = '';

    function fill() {
      var opt = customerSelect.options[customerSelect.selectedIndex];
      var contact = opt ? (opt.dataset.contact || '') : '';
      var phone = opt ? (opt.dataset.phone || '') : '';
      // Perbarui bila field masih kosong atau masih berisi nilai hasil auto-isi sebelumnya.
      if (contact && (!contactInput.value || contactInput.value === lastContact)) contactInput.value = contact;
      if (phone && (!phoneInput.value || phoneInput.value === lastPhone)) phoneInput.value = phone;
      lastContact = contact;
      lastPhone = phone;
    }

    customerSelect.addEventListener('change', fill);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCustomerAutofill);
  } else {
    initCustomerAutofill();
  }
})();

// Perilaku kecil sisi klien: cegah submit ganda & konfirmasi aksi berisiko.
(function () {
  'use strict';

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    var confirmText = form.getAttribute('data-confirm');
    if (confirmText && !window.confirm(confirmText)) {
      event.preventDefault();
      return;
    }
    var submitter = event.submitter;
    if (submitter && submitter instanceof HTMLButtonElement) {
      // Tunda sedikit agar nilai tombol tetap terkirim sebelum dinonaktifkan.
      setTimeout(function () {
        submitter.disabled = true;
        submitter.textContent = 'Memproses…';
      }, 10);
    }
  });

  // Tombol cetak pada halaman dokumen (tanpa inline script agar lolos CSP).
  document.addEventListener('click', function (event) {
    var target = event.target;
    if (target instanceof HTMLElement && target.matches('[data-print]')) {
      window.print();
    }
  });

  const question = document.getElementById('project-question');
  if (question) question.addEventListener('change', () => {
    document.getElementById('project-answer').textContent = question.value;
  });

  const menu = document.querySelector('#side-menu');
  if (menu) {
    const toggle = document.querySelector('.mobile-menu');
    const compact = matchMedia('(max-width: 960px)');
    function drawer(open) {
      document.body.classList.toggle('menu-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      document.querySelector('main').inert = open;
      if (open) menu.querySelector('.module-link.active, .brand').focus();
      else toggle.focus();
    }
    toggle.onclick = () => drawer(true);
    document.querySelector('.veil').onclick = () => drawer(false);
    compact.addEventListener('change', () => drawer(false));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.body.classList.contains('menu-open')) drawer(false);
    });
    const dialog = document.querySelector('#menu-dialog');
    const input = dialog.querySelector('input');
    const results = dialog.querySelector('.search-results');
    const links = Array.from(document.querySelector('#menu-catalog').content.querySelectorAll('.nav-link'));
    let timer, request;
    function filter() {
      clearTimeout(timer);
      request?.abort();
      const query = input.value.trim().toLowerCase();
      results.replaceChildren();
      links.forEach(link => {
        const group = link.dataset.group;
        if (!(group + ' ' + link.textContent).toLowerCase().includes(query)) return;
        const row = link.cloneNode(true);
        row.className = 'search-result';
        row.removeAttribute('aria-current');
        const label = document.createElement('small');
        label.textContent = group;
        row.append(label);
        results.append(row);
      });
      const empty = !results.childElementCount;
      if (empty) results.textContent = query.length < 2 ? 'Menu tidak ditemukan.' : 'Mencari dokumen…';
      if (query.length >= 2) timer = setTimeout(async () => {
        const controller = new AbortController();
        request = controller;
        try {
          const response = await fetch('/search/documents?q=' + encodeURIComponent(query), { signal: controller.signal });
          if (!response.ok) throw new Error();
          const docs = await response.json();
          if (controller.signal.aborted) return;
          if (empty) results.textContent = docs.length ? '' : 'Tidak ada hasil.';
          for (const doc of docs) {
            const row = document.createElement('a');
            row.href = doc.href;
            row.className = 'search-result';
            row.textContent = doc.label;
            const category = document.createElement('small');
            category.textContent = doc.category;
            row.append(category);
            results.append(row);
          }
        } catch {
          if (!controller.signal.aborted) results.append('Pencarian dokumen tidak tersedia.');
        }
      }, 200);
      results.scrollTop = 0;
    }
    function search() {
      if (document.body.classList.contains('menu-open')) drawer(false);
      input.value = '';
      filter();
      dialog.showModal();
      input.focus();
    }
    document.querySelector('.menu-search').onclick = search;
    dialog.onclose = () => { clearTimeout(timer); request?.abort(); };
    dialog.querySelector('button').onclick = () => dialog.close();
    input.oninput = filter;
    input.onkeydown = e => {
      if (e.key === 'Enter') results.querySelector('a')?.click();
    };
    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!document.querySelector('dialog[open]')) search();
      }
    });
  }

  // Sembunyikan flash sukses setelah 9 detik agar tidak menutupi konten.
  document.addEventListener('DOMContentLoaded', function () {
    // Pastikan menu aktif (kelompok yang terbuka & link aktif) terlihat di sidebar.
    var activeLink = document.querySelector('.module-link.active');
    if (activeLink && typeof activeLink.scrollIntoView === 'function') {
      activeLink.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    var flash = document.querySelector('.flash-ok');
    if (flash) {
      setTimeout(function () {
        flash.style.transition = 'opacity .4s';
        flash.style.opacity = '0';
        setTimeout(function () { flash.remove(); }, 450);
      }, 9000);
    }
  });
})();

// Auto-hitung subtotal upah tenaga kerja langsung pada form estimasi proyek.
(function () {
  'use strict';

  function formatRupiah(n) {
    var neg = n < 0;
    var abs = Math.round(Math.abs(n));
    var s = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '−' : '') + 'Rp ' + s;
  }

  function initLaborSubtotal() {
    var rows = document.querySelectorAll('[data-labor-row]');
    if (!rows.length) return;

    function recalc(row) {
      var rate = Number(row.getAttribute('data-rate')) || 0;
      var peopleEl = row.querySelector('input[name^="labor_people_"]');
      var daysEl = row.querySelector('input[name^="labor_days_"]');
      var cell = row.querySelector('[data-labor-subtotal]');
      var people = peopleEl ? Number(peopleEl.value) : 0;
      var days = daysEl ? Number(daysEl.value) : 0;
      if (!isFinite(people) || people < 0) people = 0;
      if (!isFinite(days) || days < 0) days = 0;
      if (cell) cell.textContent = formatRupiah(people * days * rate);
    }

    Array.prototype.forEach.call(rows, function (row) {
      recalc(row);
      row.addEventListener('input', function (event) {
        var t = event.target;
        if (t && t.type === 'number') {
          var cb = row.querySelector('input[name="labor_id"]');
          if (cb && !cb.checked) cb.checked = true;
        }
        recalc(row);
      });
      var cb = row.querySelector('input[name="labor_id"]');
      if (cb) cb.addEventListener('change', function () { recalc(row); });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLaborSubtotal);
  } else {
    initLaborSubtotal();
  }
})();

// Auto-hitung subtotal consumable pada form estimasi proyek.
(function () {
  'use strict';

  function formatRupiah(n) {
    var neg = n < 0;
    var abs = Math.round(Math.abs(n));
    var s = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '−' : '') + 'Rp ' + s;
  }

  function initConsumableSubtotal() {
    var rows = document.querySelectorAll('[data-cons-row]');
    if (!rows.length) return;

    function recalc(row) {
      var cost = Number(row.getAttribute('data-cost')) || 0;
      var qtyEl = row.querySelector('input[name^="cons_qty_"]');
      var costEl = row.querySelector('input[name^="cons_cost_"]');
      var cell = row.querySelector('[data-cons-subtotal]');
      var qty = qtyEl ? Number(qtyEl.value) : 0;
      var costVal = costEl ? Number(costEl.value) : 0;
      if (!isFinite(qty) || qty < 0) qty = 0;
      if (!isFinite(costVal) || costVal < 0) costVal = 0;
      if (cell) cell.textContent = formatRupiah(qty * costVal);
    }

    Array.prototype.forEach.call(rows, function (row) {
      recalc(row);
      row.addEventListener('input', function (event) {
        var t = event.target;
        if (t && t.type === 'number') {
          var cb = row.querySelector('input[name="cons_id"]');
          if (cb && !cb.checked) cb.checked = true;
        }
        recalc(row);
      });
      var cb = row.querySelector('input[name="cons_id"]');
      if (cb) cb.addEventListener('change', function () { recalc(row); });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initConsumableSubtotal);
  } else {
    initConsumableSubtotal();
  }
})();

// Auto-hitung subtotal estimasi pada form pembuatan PO dari Purchase Request.
(function () {
  'use strict';

  function formatRupiah(n) {
    var neg = n < 0;
    var abs = Math.round(Math.abs(n));
    var s = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '−' : '') + 'Rp ' + s;
  }

  function initPoEstimate() {
    var summary = document.getElementById('po-estimate-summary');
    var subtotalEl = document.getElementById('po-estimate-subtotal');
    var ppnEl = document.getElementById('po-estimate-ppn');
    var totalEl = document.getElementById('po-estimate-total');
    var ppnRateInput = document.querySelector('input[name="ppn_rate"]');
    if (!summary || !subtotalEl) return;

    function recalc() {
      var rows = document.querySelectorAll('[data-po-row]');
      var ppnRate = ppnRateInput ? Number(ppnRateInput.value) || 0 : 0;
      var subtotal = 0;
      Array.prototype.forEach.call(rows, function (row) {
        var qty = Number(row.getAttribute('data-qty')) || 0;
        var priceEl = row.querySelector('input[name^="price_"]');
        var cell = row.querySelector('[data-po-subtotal]');
        var price = priceEl ? Number(priceEl.value) || 0 : 0;
        var sub = Math.round(qty * price);
        subtotal += sub;
        if (cell) cell.textContent = formatRupiah(sub);
      });
      var ppn = Math.round((subtotal * ppnRate) / 100);
      var total = subtotal + ppn;
      if (subtotalEl) subtotalEl.textContent = formatRupiah(subtotal);
      if (ppnEl) ppnEl.textContent = formatRupiah(ppn);
      if (totalEl) totalEl.textContent = formatRupiah(total);
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-po-row] input[type="number"]'), function (el) {
      el.addEventListener('input', recalc);
    });
    if (ppnRateInput) ppnRateInput.addEventListener('input', recalc);
    recalc();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPoEstimate);
  } else {
    initPoEstimate();
  }
})();

// Ringkasan total biaya langsung (Material + Upah + Consumable) — update real-time
(function () {
  'use strict';

  function formatRupiah(n) {
    var neg = n < 0;
    var abs = Math.round(Math.abs(n));
    var s = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '−' : '') + 'Rp ' + s;
  }

  function parseRupiahText(text) {
    // "Rp 1.234.567" -> 1234567
    return Number(String(text || '').replace(/[^0-9\-]/g, '')) || 0;
  }

  function initEstimateSummary() {
    var summaryEl = document.getElementById('estimate-summary');
    if (!summaryEl) return;

    var totalMaterialEl = document.getElementById('total-material');
    var totalLaborEl = document.getElementById('total-labor');
    var totalConsumableEl = document.getElementById('total-consumable');
    var totalDirectEl = document.getElementById('total-direct-cost');

    // Section 5 preview elements (Ringkasan Total dengan PPN & PPh 23)
    var previewMaterialEl = document.getElementById('preview-material');
    var previewLaborEl = document.getElementById('preview-labor');
    var previewConsumableEl = document.getElementById('preview-consumable');
    var previewOverheadEl = document.getElementById('preview-overhead');
    var previewOverheadPctEl = document.getElementById('preview-overhead-pct');
    var previewHppEl = document.getElementById('preview-hpp');
    var previewPpnEl = document.getElementById('preview-ppn');
    var previewPphEl = document.getElementById('preview-pph');
    var previewTotalEl = document.getElementById('preview-total');
    var previewDppEl = document.getElementById('preview-dpp');
    var overheadInput = document.querySelector('input[name="overhead_percent"]');
    var marginInput = document.querySelector('input[name="margin_percent"]');
    var discountInput = document.querySelector('input[name="discount_percent"]');

    function recalcAll() {
      // Material: sum of bom_qty_ * bom_cost_ for each BOM row
      var materialSum = 0;
      var bomQtyInputs = document.querySelectorAll('input[name^="bom_qty_"]');
      Array.prototype.forEach.call(bomQtyInputs, function (qtyEl) {
        var id = qtyEl.name.replace('bom_qty_', '');
        var costEl = document.querySelector('input[name="bom_cost_' + id + '"]');
        var qty = Number(qtyEl.value) || 0;
        var cost = Number(costEl?.value) || 0;
        if (qty > 0 && cost > 0) materialSum += qty * cost;
      });

      // Labor: sum of data-labor-subtotal cells
      var laborSum = 0;
      var laborCells = document.querySelectorAll('[data-labor-subtotal]');
      Array.prototype.forEach.call(laborCells, function (cell) {
        laborSum += parseRupiahText(cell.textContent);
      });

      // Consumable: sum of data-cons-subtotal cells
      var consSum = 0;
      var consCells = document.querySelectorAll('[data-cons-subtotal]');
      Array.prototype.forEach.call(consCells, function (cell) {
        consSum += parseRupiahText(cell.textContent);
      });

      var directSum = materialSum + laborSum + consSum;

      if (totalMaterialEl) totalMaterialEl.textContent = formatRupiah(materialSum);
      if (totalLaborEl) totalLaborEl.textContent = formatRupiah(laborSum);
      if (totalConsumableEl) totalConsumableEl.textContent = formatRupiah(consSum);
      if (totalDirectEl) totalDirectEl.textContent = formatRupiah(directSum);

      // Section 5: overhead, HPP, harga jual, PPN/PPh 23, total dan DPP
      var ppnRate = 11;
      var pphRate = 2;

      var overheadPct = overheadInput ? Number(overheadInput.value) || 0 : 5;
      var marginPct = marginInput ? Number(marginInput.value) || 0 : 0;
      var discountPct = discountInput ? Number(discountInput.value) || 0 : 0;

      var overheadCost = Math.round(directSum * (overheadPct / 100));
      var hpp = directSum + overheadCost;

      // price = ceil(HPP / (1 - margin/100) / 1000) * 1000
      var price = 0;
      if (hpp > 0 && marginPct < 100) {
        price = Math.ceil(hpp / (1 - marginPct / 100) / 1000) * 1000;
      }

      var discountAmount = Math.round(price * (discountPct / 100));
      var subtotalAfterDiscount = price - discountAmount;
      var ppn = Math.round(subtotalAfterDiscount * (ppnRate / 100));
      var pph = Math.round(subtotalAfterDiscount * (pphRate / 100));
      var total = subtotalAfterDiscount + ppn - pph;
      var dpp = Math.round(total / (1 + ppnRate / 100));

      if (previewMaterialEl) previewMaterialEl.textContent = formatRupiah(materialSum);
      if (previewLaborEl) previewLaborEl.textContent = formatRupiah(laborSum);
      if (previewConsumableEl) previewConsumableEl.textContent = formatRupiah(consSum);
      if (previewOverheadPctEl) previewOverheadPctEl.textContent = overheadPct;
      if (previewOverheadEl) previewOverheadEl.textContent = formatRupiah(overheadCost);
      if (previewHppEl) previewHppEl.textContent = formatRupiah(hpp);
      if (previewPpnEl) previewPpnEl.textContent = formatRupiah(ppn);
      if (previewPphEl) previewPphEl.textContent = formatRupiah(pph);
      if (previewTotalEl) previewTotalEl.textContent = formatRupiah(total);
      if (previewDppEl) previewDppEl.textContent = formatRupiah(dpp);
    }

    // Initial calculation
    recalcAll();

    // Listen for changes on all relevant inputs
    var form = summaryEl.closest('form');
    if (form) {
      form.addEventListener('input', function (e) {
        var t = e.target;
        if (t && t.type === 'number' && (
            t.name.startsWith('bom_qty_') ||
            t.name.startsWith('bom_cost_') ||
            t.name.startsWith('labor_people_') ||
            t.name.startsWith('labor_days_') ||
            t.name.startsWith('cons_qty_') ||
            t.name.startsWith('cons_cost_') ||
            t.name === 'overhead_percent' ||
            t.name === 'margin_percent' ||
            t.name === 'discount_percent'
        )) {
          recalcAll();
        }
      });

      // Also recalc when labor/cons checkboxes change (row enabled/disabled)
      form.addEventListener('change', function (e) {
        var t = e.target;
        if (t && (t.name === 'labor_id' || t.name === 'cons_id')) {
          recalcAll();
        }
      });

      // PPN/PPh toggle: show/hide fields and recalc values
      var toggleEl = document.getElementById('ppn-pph-toggle');
      if (toggleEl) {
        toggleEl.addEventListener('change', function () {
          togglePPNPPH();
          recalcAll();
        });
      }
      togglePPNPPH();
    }
  }

  // Toggle PPN & PPh 23 visibility
  function togglePPNPPH() {
    var toggle = document.getElementById('ppn-pph-toggle');
    var fields = document.getElementById('ppn-pph-fields');
    if (!toggle || !fields) return;
    fields.style.display = toggle.checked ? 'block' : 'none';
  }
  window.togglePPNPPH = togglePPNPPH;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEstimateSummary);
  } else {
    initEstimateSummary();
  }
})();

// Refresh the CRM view without triggering an IMAP import or interrupting reading.
(function () {
  if (location.pathname !== '/crm/mail') return;
  function panels(doc) {
    const sync = doc.querySelector('form[action="/crm/mail/sync"]')?.closest('section');
    const inbox = sync?.nextElementSibling;
    return inbox?.matches('section.card') ? [sync, inbox] : null;
  }
  const current = panels(document);
  if (!current) return;
  const note = document.createElement('p');
  note.className = 'small muted';
  current[0].append(note);
  const ready = 'Tampilan diperbarui otomatis setiap 30 detik saat tab aktif.';
  note.textContent = ready;
  let busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const response = await fetch(location.href, {cache:'no-store', signal:AbortSignal.timeout(15000)});
      if (!response.ok || response.redirected) throw Error();
      const next = panels(new DOMParser().parseFromString(await response.text(), 'text/html'));
      if (!next) throw Error();
      current[0].querySelector('table').replaceWith(next[0].querySelector('table'));
      note.textContent = ready;
      if (current[1].isEqualNode(next[1])) return;
      if (current[1].querySelector('details[open]') || !window.getSelection().isCollapsed) {
        note.textContent = 'Daftar email akan diperbarui setelah pesan ditutup dan pilihan teks dilepas.';
        return;
      }
      current[1].replaceWith(next[1]);
      current[1] = next[1];
    } catch {
      note.textContent = 'Tampilan gagal diperbarui. Muat ulang untuk memeriksa sesi login.';
    } finally {
      busy = false;
    }
  }
  setInterval(refresh, 30000);
  document.addEventListener('visibilitychange', refresh);
})();
