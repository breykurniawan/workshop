# Rencana Implementasi & Pilot — AI Business Management System

**Versi:** 0.3 (berikut blueprint `09_ai_agents_and_skills.md` dan simulasi `simulasi/index.html`)  
**Tanggal:** 21 Desember 2026  
**Status:** Rencana pilot, belum build  
**Bahasa:** Indonesia  
**Scope:** Bengkel las & konstruksi baja (factory + site), hulu–hilir end-to-end

---

## 1. Tujuan pilot

Membuktikan bahwa AI dapat bertindak sebagai antarmuka utama dan orkestrator dari inquiry sampai akuntansi & manajemen, dengan manusia tetap memegang otorisasi pada titik risiko (red line), sebelum dirolout ke seluruh operasional.

**Hasil yang diharapkan setelah pilot (8–12 minggu):**

- Minimal 1 proyek nyata selesai siklus penuh (inquiry → BAST → tagihan → penerimaan → jurnal → closing) dengan AI sebagai draft engine.
- 0 incident pembayaran atau posting jurnal tanpa persetujuan manusia (red line terpelihara).
- Setiap draft AI memiliki jejak audit (agent_run_id, versi skill, sitasi dokumen, approver).
- Waktu pembuatan quotation dan voucher pembayaran menurun vs proses manual (target setuju setuju tim pilot).

---

## 2. Stack teknis (disarankan untuk pilot)

| Lapisan | Pilihan pilot | Alasan |
|---------|---------------|--------|
| Bahasa | TypeScript / Node.js | Tim lokal familiar, ekosistem AI/agent matang |
| Frontend | Next.js (App Router) + Tailwind | Mirip simulasi HTML, cepat build UI admin & dashboard |
| AI / LLM | Model melalui API (OpenRouter / Azure OpenAI / lokal) + function calling | Pilot pakai satu vendor dulu; Hindari vendor lock-in awal |
| Database | PostgreSQL | Sumber kebenaran deterministik (kontrak, PO, invoice, jurnal, master data) |
| Orchestrasi | Temporal.io atau in-house job queue (BullMQ) | Handoff agent–agent, retry, dan status step secara andal |
| Audit log | Append-only tabel di Postgres | Setiap aksi AI dan manusia tercatat, tidak bisa diubah |
| Hosting pilot | VPS atau cloud region Indonesia (Jakarta) | Latensi dan kepatuhan data pelanggan lokal |
| Integrasi | Email (SMTP/IMAP), WhatsApp Business API (optional), Excel/PDF import | Inquiry awal sering lewat WA dan email; bukan harus integrasi penuh day satu |

**Tidak ada dependensi eksternal di simulasi; pilot nyata butuh koneksi internet untuk LLM API.**

---

## 3. Arsitektur singkat (pilot)

```
[User / Sales / PM / Finance]
        |
[Next.js Frontend]  <-- UI gate: Setujui / Ubah / Tolak, Katalog, Panduan
        |
[API Layer (Node/TS)]  <-- Auth, ACL, validasi red line
        |
[Orchestrator]  <-- Status 24 langkah, handoff antar agent, timer L3
        |
+----------------+----------------+----------------+
|                |                |                |
[Agent Intake] [Agent Estimating] [Agent Billing]   ... (17 agent)
|                |                |                |
[Skill engine deterministik]  <-- HPP, margin, PPN, 3-way match, jurnal, varians
        |
[PostgreSQL + Audit Log]  <-- Sistem kebenaran + jejak setiap run
```

**Prinsip utama:** LLM hanya menghasilkan *draft* dan *rekomendasi*. Perhitungan uang (margin, PPN, DPP, 3-way match, varians HPP) dikerjakan oleh **engine deterministik**, bukan model bahasa. Setiap draft harus lolos `policy.check()` sebelum gate manusia.

---

## 4. Scope MVP pilot (langkah 1–8 dari 24 di simulasi)

Pilot tidak langsung mencakup semua 24 langkah. Mulai dengan 8 langkah pertama (komersial & engineering) yang risiko pembayaran masih rendah dan nilai cepat terasa:

| No | Langkah (simulasi) | Agent | Gate | Catatan pilot |
|----|--------------------|-------|------|---------------|
| 1 | Penangkapan inquiry | AG-01 Intake | Human (L2) | Capture WA/email, buat lead |
| 2 | Kualifikasi scope | AG-02 Survey | Human (L2) | Konfirmasi lokasi, waktu survey |
| 3 | Laporan survey | AG-02 Survey | Human (L2) | Hasil survey diinput engineer |
| 4 | Draft BOM & routing | AG-03 Engineering | Human (L2) | BOM harus mencakup angkur & pelat tapak (pelajaran simulasi) |
| 5 | Estimasi biaya | AG-04 Estimating | Human (L2) | Margin dihitung engine; override dicatat |
| 6 | Draft quotation | AG-04 Estimating + AG-05 Contract | Human (L2) | Validitas, PPN, exclusion dicantumkan |
| 7 | Kontrak & risiko | AG-05 Contract | Human (L2) | Harga & diskon kontrak = red line, tidak otonom |
| 8 | Invoice DP | AG-11 Billing | Human (L2) | DP 30%, jatuh tempo 7 hari |

Langkah 9–24 (pengadaan, produksi, lapangan, penagihan, akuntansi, manajemen) dimasukkan ke **fase 2** setelah pilot fase 1 stabil.

**Red line yang tetap dilepas ke manusia di pilot:** harga/diskon kontrak, PO & pembayaran, posting jurnal final, QC pass/fail, master data kritis, keputusan teknis.

---

## 5. Roadmap implementasi (12 minggu)

### Fase 1 — Fondasi (Minggu 1–2)
- Setup repo, CI, PostgreSQL, audit log tabel.
- Auth & role-based access (Sales, Estimator, Engineer, Purchasing, Gudang, Supervisor, QC, Finance, Akuntan, Owner).
- Implementasi Agent Orchestrator untuk 8 langkah MVP dengan status step.
- Sinkronisasi data master: pelanggan, supplier, item/BOM, harga standard, rekening bank.

### Fase 2 — Agent komersial & engineering (Minggu 3–6)
- AG-01 Intake: parsing inquiry WA/email → lead draft.
- AG-02 Survey: jadwal & laporan survey.
- AG-03 Engineering: draft BOM & routing (engine hitung berat, estimasi konsumsi baja).
- AG-04 Estimating: engine HPP + margin, draft harga.
- AG-05 Contract: draft kontrak, verifikasi red line harga/diskon.
- AG-11 Billing: draft invoice DP, jatuh tempo.
- Setiap agent produce draft + sitasi, gate manusia sebelum lanjut.

### Fase 3 — Uji coba internal & simulasi (Minggu 7)
- Jalankan simulasi HTML sebagai acuan perilaku agent.
- Uji skenario konservatif, degradasi, kill switch di staging.
- Tim pilih 1 proyek internal (atau proyek kecil nyata) sebagai kasus pilot.

### Fase 4 — Pilot nyata (Minggu 8–10)
- Jalankan 8 langkah MVP pada 1–2 proyek nyata.
- Setiap draft AI ditinjau manusia sebelum disetujui.
- Catat waktu, override, penolakan, dan jejak audit.

### Fase 5 — Evaluasi & keputusan rollout (Minggu 11–12)
- Bandingkan pilot vs proses manual (waktu, error, kepuasan).
- Keputusan Go/No-Go untuk fase 2 (langkah 9–24).
- Dokumentasi SOP & pelatihan tim.

---

## 6. Kriteria keberhasilan pilot (Go/No-Go)

| Kritis | Target | Pengukur |
|--------|--------|----------|
| Red line terpelihara | 0 pelanggaran | Audit log: tidak ada posting/pembayaran tanpa approver manusia |
| Jejak audit lengkap | 100% draft AI | Setiap draft punya agent_run_id, versi skill, sitasa, approver |
| Waktu quotation | ≤ 50% dari manual | Bandingkan pembuatan quotation pilot vs history manual |
| Akurasi draft HPP | ±5% vs kalkulasi manual | Bandingkan draft AG-04 vs spreadsheet estimator |
| Kepuasan tim pilot | ≥ 4/5 | Survei singkat setelah pilot |
| Uptime agent | ≥ 95% | Log orchestrator, tidak ada langkah stuck > 1 hari tanpa alasan |

Jika semua kriteris terpenuhi → lanjut Fase 2. Jika ada red line terlampaui → hentikan dan perbaiki kontrol sebelum lanjut.

---

## 7. Risiko & mitigasi (pilot)

| Risiko | Dampak | Mitigasi pilot |
|--------|--------|----------------|
| LLM menghasilkan harga salah | Kerugian komersial | Semua harga melalui engine deterministik; LLM hanya narasi |
| Pembayaran tanpa persetujuan | Keuangan | Red line: pembayaran hanya via human gate; agen tidak akses perbankan |
| Data pelanggan bocor | Kepatuhan | Pilot gunakan data fiktif/anonym; hosting di Indonesia, enkripsi simpan |
| Agent stuck / antrian menumpuk | Operasi | Orchestrator punya timeout & alert; kill switch untuk jeda paksa |
| User melewatkan gate | Integritas data | ACL ketat di API layer; frontend tidak bypass policy |
| Master data tidak akurat | HPP & PO salah | Pilot mulai dengan master data kecil yang divalidasi manual dulu |

---

## 8. Struktur tim pilot (kecil, cross-fungsi)

| Peran | Orang | Tanggung jawab |
|-------|-------|----------------|
| Product Owner | Owner / Manajemen bengkel | Prioritas fitur, keputusan Go/No-Go |
| Tech Lead | Developer / IT | Arsitektur, orchestrasi, database |
| AI Engineer | Developer atau konsultan | Prompt, agent skill, engine deterministik |
| Domain Expert | Estimator / Engineer / Finance | Validasi draft, SOP, red line |
| QA / Tester | Admin atau staff operasional | Uji skenario, laporan bug |

---

## 9. Langkah konkret pertama (Minggu ini)

1. **Buat repo** untuk implementasi pilot (pisah dari dokumen blueprint).
2. **Siapkan database PostgreSQL** dengan tabel awal: `leads`, `projects`, `bom_items`, `quotes`, `invoices`, `audit_log`, `users`, `roles`.
3. **Implementasi engine deterministik kecil:** fungsi hitung HPP, margin, PPN, DPP (mirip simulasi `estimate`: `enginePrice = ceil(HPP / (1 − margin/100) / 1000) * 1000`).
4. **Implementasi AG-01 Intake sederhana:** form inquiry → draft lead, simpan ke DB, tampilkan di UI gate.
5. **Jadwalkan rapat kickoff pilot** (45 menit) dengan Owner, Estimator, Engineer, Finance, dan Tech Land untuk memilih 1 proyek pilot dan men-set target waktu quotation.

---

## 10. Dokumen pendukung

- `09_ai_agents_and_skills.md` — roster 17 agent, 81 skill, otonomi, red line, alur 24 langkah (sumber kebenaran rancangan)
- `simulasi/index.html` + `simulasi/README.md` — simulasi interaktif untuk uji perilaku sebelum build
- `05_ai_use_cases_and_governance.md` — use case & tata kelola AI
- `10_rencana_implementasi_dan_pilot.md` — dokumen ini (rencana pilot)

---

Setuju melanjutkan dengan pembuatan repo pilot dan engine deterministik menurut rencana di atas? Saya dapat membantu menyiapkan struktur folder awal dan kode engine HPP/margin pertama jika Anda setuju.