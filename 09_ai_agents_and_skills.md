# 09 --- AI Agent, Skill, dan Orkestrasi Hulu--Hilir

Dokumen ini melengkapi `01`--`08` dengan rancangan operasional AI:
**siapa** yang bekerja (agent), **apa** yang bisa dilakukan (skill),
**bagaimana** mereka dipanggil dan berkoordinasi (orkestrasi), **sejauh
mana** boleh bertindak (otonomi), serta **bagaimana** kualitas dan
keamanannya dibuktikan. Aturan governance yang mengikat ada di `05`;
entitas datanya ada di `04`.

## 1. Tujuan dan posisi dokumen

-   Menerjemahkan tujuan "AI membantu dari hulu sampai hilir" menjadi
    peran, kemampuan, dan batas yang dapat diimplementasikan dan diuji.
-   Menjadi katalog hidup: agent dan skill ditambah, diubah, dan
    dipensiunkan melalui siklus hidup yang terkontrol (bagian 7).
-   Menjaga agar AI tidak menjadi "kotak hitam": setiap saran, draft,
    dan aksi dapat ditelusuri ke skill, versi, sumber bukti, dan
    keputusan manusia.

## 2. Definisi

| Komponen | Arti |
| --- | --- |
| **AI Agent** | Identitas digital dengan mandat, ruang lingkup, trigger, pemilik manusia, skill yang boleh dipakai, cakupan data, batas otonomi, jalur eskalasi, dan KPI. Analogi: jabatan atau digital worker. |
| **Skill** | Paket kemampuan reusable dan berversi: instruksi, skema input/output, tools yang dipakai, sumber pengetahuan, aturan validasi, guardrail, dan suite evaluasi. Analogi: kompetensi tersertifikasi. |
| **Tool** | API/aksi sistem ber-schema ketat (baca atau tulis) yang hanya dapat dipanggil agent sesuai izin. Tidak ada akses SQL bebas. |
| **Workflow / Orchestrator** | State machine deterministik berbasis event yang menentukan transisi status, memanggil agent/skill, dan menjaga urutan serta idempotensi. Analogi: SOP. |
| **Approval** | Otorisasi manusia pada titik risiko; tercatat pada `approval_request`. Analogi: otorisasi jabatan. |
| **Artifact** | Keluaran terstruktur yang diserahkan antaragent atau ke manusia, misalnya `InquiryDraft`, `BOMDraft`, `PRDraft`, `ExceptionCase`. Handoff tidak memakai obrolan bebas. |
| **Memory** | Konteks yang boleh dipakai agent: memori tugas (sementara), memori proyek (event log), pengetahuan organisasi (RAG), dan memori koreksi (feedback/eval). |
| **Eval** | Dataset emas dan metrik yang harus dilewati skill sebelum dan selama dipakai di produksi. |

**Struktur paket skill (portabel):**

``` text
skills/<skill-id>/
  SKILL.md              instruksi, ruang lingkup, batas, contoh
  schema/input.json     skema input ketat
  schema/output.json    skema artifact output
  validators/           aturan validasi deterministik (bila ada)
  references/           SOP, checklist, spesifikasi acuan
  eval/                 golden cases, metrik, ambang lulus
```

Dengan format ini skill dapat dipasang ke agent yang berbeda, diuji
terpisah dari model, dan di-version-kan seperti kode.

## 3. Prinsip desain agent

1.  Satu agent satu mandat yang dapat dipertanggungjawabkan; pemilik
    manusia eksplisit untuk setiap agent.
2.  Agent adalah identitas layanan dengan hak akses least-privilege;
    bertindak atas nama pengguna (`on_behalf_of`) dan setiap aksinya
    tercatat di audit log.
3.  Tidak ada tool tanpa schema dan izin; tidak ada akses SQL bebas.
4.  AI membaca, memahami, mengusulkan, menjelaskan; engine menghitung,
    memvalidasi, memposting; manusia mengotorisasi.
5.  Otonomi diberikan per skill dan dibatasi plafon agent; daftar *red
    line* tidak pernah otonom.
6.  Handoff antaragent memakai artefak terstruktur, bukan percakapan
    bebas.
7.  Setiap output menyimpan bukti (halaman/dokumen/transaksi sumber),
    confidence, serta versi skill, model, dan prompt.
8.  Confidence rendah, data kurang, dokumen konflik, atau di luar
    ruang lingkup → eskalasi ke manusia.
9.  Idempotent, dibatasi loop dan biaya, memiliki kill switch dan
    degraded mode.
10. Koreksi manusia dan hasil aktual menjadi data evaluasi; tidak ada
    pembelajaran diam-diam langsung ke produksi.
11. Agent tidak boleh menyetujui pekerjaannya sendiri; pemisahan tugas
    tetap berlaku bagi manusia.
12. Data pelanggan, pekerja, rekening, dan harga dibatasi berdasarkan
    peran; dokumen yang diunggah diperlakukan sebagai data tidak
    tepercaya (bukan instruksi).

## 4. Arsitektur referensi

``` text
Event (WA/email/dokumen/transaksi/status)
        |
        v
Orchestrator (workflow engine deterministik + routing)
        |  membuat task ber-schema
        v
Agent Runtime -> Agent Card + Skill + Knowledge + Model Router
        |  hanya lewat tool ber-schema dan berizin
        v
Domain Tools/API (CRM, Engineering, Procurement, Inventory, Produksi,
                  Site, Finance, Accounting, Reporting)
        |
        v
System of Record + Event Log + Audit (append-only)
        ^
        |
Shared Memory: memori proyek (project_event), index dokumen (RAG + ACL),
histori harga/aktual, feedback/eval
```

| Komponen | Tanggung jawab |
| --- | --- |
| Orchestrator | Menerima event, menentukan workflow, memanggil agent/skill, menegakkan state machine, idempotensi, retry, batas biaya, dan eskalasi. |
| Agent Runtime | Memuat Agent Card dan skill berversi, memilih model, menjalankan tool, menerapkan guardrail. |
| Registry | Katalog `agent_definition` dan `skill_definition` beserta versi, pemilik, status, dan suite eval. |
| Tool Gateway | Menegakkan schema, izin, precondition, idempotency key, dan pencatatan `tool_call`. |
| Knowledge & Memory | RAG ber-ACL dan memori proyek berbasis event; tidak ada memori tersembunyi tanpa audit. |
| Approval & Attention | Human attention inbox: approval request, saran yang menunggu keputusan, exception tervalidasi. |
| Policy Engine (non-LLM) | Menegakkan plafon otonomi, red line, batas nilai/frekuensi, redaksi PII, dan kill switch. |
| Observability & Audit | Trace per `agent_run`: model, versi, tool call, token, biaya, latensi, confidence, keputusan manusia. |
| Eval Harness | Menjalankan dataset emas sebelum rilis skill dan secara berkala setelah produksi. |

## 5. Roster agent

**14 agent bisnis (hulu--hilir) + 3 agent lintas fungsi + 1 layanan
kebijakan non-LLM.**

### 5.1 Ringkasan roster

| ID | Agent | Wilayah | Plafon otonomi | Approver utama |
| --- | --- | --- | --- | --- |
| AG-01 | Intake Agent | Hulu | L2 (auto-ack L3 opsional) | Sales |
| AG-02 | Survey Agent | Hulu | L2 | Surveyor |
| AG-03 | Engineering Agent | Hulu | L2 | Engineer |
| AG-04 | Estimating Agent | Hulu | L2 | Estimator + approver harga |
| AG-05 | Contract & Project Setup Agent | Hulu | L2 | PM / Finance |
| AG-06 | Procurement Agent | Tengah | L2; L3 reminder supplier | Purchasing / approver PO |
| AG-07 | Inventory Agent | Tengah | L1--L2; L3 alert | Gudang |
| AG-08 | Production Agent | Tengah | L2; L3 progres tervalidasi | Supervisor |
| AG-09 | Quality Agent | Tengah | L1--L2 (tidak boleh meluluskan QC) | QC Inspector |
| AG-10 | Site & Delivery Agent | Tengah | L2 | PM |
| AG-11 | Billing & AR Agent | Hilir | L2 | Finance |
| AG-12 | AP & Finance Ops Agent | Hilir | L2; L3 flag/reminder | Finance |
| AG-13 | Accounting & Close Agent | Hilir | L2 (tidak boleh posting final) | Akuntan |
| AG-14 | Management Analyst Agent | Hilir | L1; L3 alert/digest | Owner / manajemen |
| AG-15 | Orchestrator Agent | Lintas | Deterministik; L3 event internal | Technical owner |
| AG-16 | Knowledge Assistant | Lintas | L1 (read-only) | (tidak ada; read-only) |
| AG-17 | Master Data Steward | Lintas | L1--L2 (saran; ubah master oleh manusia) | Data steward / pemilik master |

**Policy & Guardrail Service** bukan agent LLM: layanan deterministik yang
menegakkan red line, approval, redaksi PII, filter prompt injection, dan
batas biaya.

### 5.2 Agent Card (format wajib)

Setiap agent memiliki kartu yang disimpan di registry dengan field:
`agent_id`, nama, mandat, in-scope/out-of-scope, pemilik manusia,
trigger/event, skill yang diizinkan, cakupan data (RLS/tenant),
plafon otonomi, jalur eskalasi, handoff masuk/keluar, cakupan memori,
KPI, fallback manusia, kebutuhan model, dan suite evaluasi.

### 5.3 Kartu agent

#### Hulu --- komersial dan engineering

**AG-01 Intake Agent (`agent.intake`)**
-   **Mandat:** menangkap dan memahami permintaan masuk dari
    WA/email/form/upload menjadi inquiry yang siap ditindaklanjuti.
-   **Trigger:** pesan/dokumen masuk; pengingat follow-up.
-   **Skill:** SK-INQ-01 s.d. SK-INQ-05.
-   **Masuk → keluar:** pesan mentah → `InquiryDraft`, pertanyaan
    klarifikasi, permintaan survey.
-   **Otonomi:** L2; auto-acknowledgment L3 hanya dengan template
    disetujui. **Approver:** Sales.
-   **Eskalasi:** permintaan tidak jelas, pelanggan baru bernilai besar,
    permintaan harga/termin khusus, dugaan duplikat pelanggan.
-   **KPI:** waktu respons pertama, kelengkapan data inquiry, tingkat
    penerimaan draft, jumlah koreksi per inquiry.

**AG-02 Survey Agent (`agent.survey`)**
-   **Mandat:** mengubah catatan, voice note, dan foto survey menjadi
    laporan terstruktur serta memeriksa kelengkapannya.
-   **Trigger:** survey dijadwalkan; laporan survey diunggah.
-   **Skill:** SK-SRV-01 s.d. SK-SRV-03.
-   **Masuk → keluar:** media survey → `SurveyReportDraft`, daftar gap
    ukuran/lingkup.
-   **Otonomi:** L2. **Approver:** Surveyor.
-   **Eskalasi:** ukuran bertentangan dengan drawing, akses lokasi tidak
    aman, temuan yang mengubah lingkup besar.
-   **KPI:** waktu penyusunan laporan, jumlah ukuran wajib yang hilang,
    selisih ukuran lapangan vs drawing.

**AG-03 Engineering Agent (`agent.engineering`)**
-   **Mandat:** membantu membaca dokumen teknik, menyusun BOM, dan
    menilai dampak revisi; keputusan teknis tetap milik engineer.
-   **Trigger:** dokumen pelanggan lengkap; revisi drawing; permintaan
    BOM/routing.
-   **Skill:** SK-ENG-01 s.d. SK-ENG-05.
-   **Masuk → keluar:** drawing/PDF/spesifikasi → `BOMDraft`,
    `RoutingDraft`, daftar konflik, `RevisionImpactDraft`.
-   **Otonomi:** L2. **Approver:** Engineer.
-   **Eskalasi:** konflik antar dokumen, item tidak ada di master,
    ketidakpastian spesifikasi, revisi berpotensi membatalkan WIP.
-   **KPI:** waktu take-off, tingkat penerimaan draft BOM, jumlah
    kesalahan item yang lolos ke produksi.

**AG-04 Estimating Agent (`agent.estimating`)**
-   **Mandat:** menyusun estimasi biaya berbasis histori dan engine
    kalkulasi, serta draft quotation dan follow-up.
-   **Trigger:** BOM/routing siap; permintaan revisi penawaran; masa
    berlaku quotation mendekati habis.
-   **Skill:** SK-EST-01 s.d. SK-EST-05.
-   **Masuk → keluar:** `BOMDraft`/data proyek → `CostEstimateDraft`,
    skenario margin, `QuotationDraft`.
-   **Otonomi:** L2. **Approver:** Estimator dan approver harga sesuai
    matriks otorisasi.
-   **Eskalasi:** histori tidak relevan, harga material tidak tersedia,
    margin di bawah batas, asumsi berisiko tinggi.
-   **KPI:** waktu pembuatan quotation, selisih estimasi vs aktual,
    persentase draft diterima tanpa edit mayor.

**AG-05 Contract & Project Setup Agent (`agent.contract`)**
-   **Mandat:** mengekstrak ketentuan kontrak/PO dan menyiapkan draft
    struktur proyek (WBS, baseline, milestone).
-   **Trigger:** quotation diterima; kontrak/PO diunggah.
-   **Skill:** SK-CON-01 s.d. SK-CON-04.
-   **Masuk → keluar:** kontrak/PO → `ContractTermsDraft`, daftar risiko
    kontrak, `ProjectSetupDraft`.
-   **Otonomi:** L2. **Approver:** PM dan Finance.
-   **Eskalasi:** klausul denda/retensi tidak lazim, milestone tidak
    jelas, kontrak menyimpang dari quotation.
-   **KPI:** waktu handover sales ke proyek, kelengkapan data proyek,
    klausul risiko yang terlewat.

#### Tengah --- operasi

**AG-06 Procurement Agent (`agent.procurement`)**
-   **Mandat:** mengubah kebutuhan material menjadi draft PR/RFQ/PO dan
    mengawal perbandingan serta pengecualian tagihan supplier.
-   **Trigger:** BOM approved; reorder; PR disetujui; quote supplier
    masuk; invoice supplier diterima.
-   **Skill:** SK-PRC-01 s.d. SK-PRC-09.
-   **Masuk → keluar:** kebutuhan + stok → `PRDraft`, `RFDraft`,
    `POCompare`, `PODraft`, `MatchExceptionCase`.
-   **Otonomi:** L2 untuk PR/PO; L3 untuk reminder supplier berpola.
    **Approver:** Purchasing dan approver PO sesuai nilai.
-   **Eskalasi:** selisih harga signifikan, supplier baru, lead time
    tidak dapat dipenuhi, indikasi duplikasi/penipuan.
-   **KPI:** waktu siklus PR--PO, penghematan dari perbandingan quote,
    selisih PO vs invoice, keterlambatan supplier yang terdeteksi dini.

**AG-07 Inventory Agent (`agent.inventory`)**
-   **Mandat:** menjaga akurasi ledger dan kecukupan stok, termasuk
    pemanfaatan remnant.
-   **Trigger:** transaksi stok; demand proyek baru; opname; saldo di
    bawah titik reorder.
-   **Skill:** SK-INV-01 s.d. SK-INV-04.
-   **Masuk → keluar:** ledger + demand → alert anomali, usulan
    replenishment/reservasi, `VarianceInvestigationDraft`.
-   **Otonomi:** L1--L2; L3 untuk alert internal. **Approver:** Gudang.
-   **Eskalasi:** saldo minus, selisih opname material bernilai tinggi,
    dugaan pemakaian tanpa transaksi.
-   **KPI:** akurasi stok, stockout, excess stock, porsi remnant
    terpakai.

**AG-08 Production Agent (`agent.production`)**
-   **Mandat:** memeriksa kesiapan rilis, menyiapkan draft work order
    dan jadwal, serta menangkap progres dari lapangan.
-   **Trigger:** BOM/drawing approved; perubahan jadwal; laporan
    operasi/progres masuk.
-   **Skill:** SK-PRD-01 s.d. SK-PRD-06.
-   **Masuk → keluar:** `BOMApproved` + routing → `WorkOrderDraft`,
    usulan jadwal, `ProgressDraft`, alert hambatan.
-   **Otonomi:** L2; L3 pencatatan progres tervalidasi. **Approver:**
    Supervisor produksi.
-   **Eskalasi:** dokumen release belum lengkap, keterlambatan yang
    memengaruhi komitmen pelanggan, perubahan drawing saat produksi.
-   **KPI:** ketepatan jadwal, work order telat rilis, akurasi laporan
    progres, jam kerja hilang.

**AG-09 Quality Agent (`agent.quality`)**
-   **Mandat:** menyiapkan draft checklist, merangkum bukti, dan
    mengelompokkan NCR; tidak berwenang meluluskan atau menolak QC.
-   **Trigger:** work order siap inspeksi; bukti inspeksi diunggah;
    NCR dibuat.
-   **Skill:** SK-QC-01 s.d. SK-QC-04.
-   **Masuk → keluar:** spesifikasi + bukti → `InspectionChecklistDraft`,
    ringkasan bukti, `NCRDraft`, klaster NCR.
-   **Otonomi:** L1--L2. **Approver:** QC Inspector. **Red line:** hasil
    lulus/gagal hanya oleh inspector.
-   **Eskalasi:** bukti tidak lengkap, hasil berbeda dari kriteria,
    temuan berulang, permintaan meluluskan tanpa bukti.
-   **KPI:** kelengkapan evidence, waktu penyusunan laporan QC, tren
    penyebab NCR.

**AG-10 Site & Delivery Agent (`agent.site`)**
-   **Mandat:** menyusun laporan lapangan terstruktur, mengusulkan
    progres, dan mendeteksi perubahan lingkup serta kebutuhan serah
    terima.
-   **Trigger:** daily report, foto/voice lapangan, pengiriman,
    inspeksi lapangan, mendekati serah terima.
-   **Skill:** SK-SITE-01 s.d. SK-SITE-06.
-   **Masuk → keluar:** laporan lapangan mentah → `DailyReportDraft`,
    `ProgressDraft`, punch list, `ChangeOrderCandidate`,
    `HandoverDraft`.
-   **Otonomi:** L2. **Approver:** PM / site supervisor.
-   **Eskalasi:** indikasi pekerjaan di luar kontrak, keterlambatan
    kritis, temuan K3, sengketa progres.
-   **KPI:** waktu pembuatan daily report, ketepatan progres, change
    order yang tertangkap sebelum dikerjakan.

#### Hilir --- keuangan, akuntansi, manajemen

**AG-11 Billing & AR Agent (`agent.billing`)**
-   **Mandat:** mendeteksi pemicu penagihan, menyiapkan draft invoice
    dan tindak lanjut piutang, serta mengusulkan alokasi penerimaan.
-   **Trigger:** milestone/progres/penyerahan diterima; jatuh tempo
    invoice; mutasi bank masuk.
-   **Skill:** SK-AR-01 s.d. SK-AR-04.
-   **Masuk → keluar:** kontrak + bukti progres → `InvoiceDraft`,
    `CollectionDraft`, usulan alokasi pembayaran.
-   **Otonomi:** L2. **Approver:** Finance.
-   **Eskalasi:** bukti progres belum disetujui pelanggan, sengketa
    nilai, pembayaran tidak dapat dialokasikan.
-   **KPI:** waktu terbit invoice setelah pemicu, days sales outstanding,
    persentase penerimaan teralokasi otomatis dengan verifikasi.

**AG-12 AP & Finance Ops Agent (`agent.ap`)**
-   **Mandat:** mengekstrak invoice supplier, mendeteksi duplikat,
    mencocokkan tiga arah, dan menyiapkan draft pembayaran.
-   **Trigger:** invoice supplier diunggah; jatuh tempo hutang.
-   **Skill:** SK-AP-01 s.d. SK-AP-05.
-   **Masuk → keluar:** invoice/PO/GR → `SupplierInvoiceDraft`,
    `MatchResult`, `PaymentScheduleDraft`, `PaymentVoucherDraft`.
-   **Otonomi:** L2; L3 untuk flag duplikat/reminder internal.
    **Approver:** Finance dan approver pembayaran.
-   **Eskalasi:** tiga arah tidak cocok di luar toleransi, perubahan
    rekening supplier, dugaan duplikat/fraud.
-   **KPI:** waktu proses invoice, invoice duplikat tertangkap, hari
    hutang terkelola, selisih pembayaran.

**AG-13 Accounting & Close Agent (`agent.accounting`)**
-   **Mandat:** mengusulkan mapping akun dan draft jurnal, membantu
    rekonsiliasi, menyiapkan checklist closing, dan menjelaskan
    varians; tidak berwenang memposting jurnal final.
-   **Trigger:** dokumen sumber lengkap; tutup periode; rekonsiliasi
    bank/subledger.
-   **Skill:** SK-ACC-01 s.d. SK-ACC-07.
-   **Masuk → keluar:** dokumen sumber → `JournalDraft` seimbang,
    `ReconciliationDraft`, checklist closing, narasi varians.
-   **Otonomi:** L2. **Approver:** Akuntan. **Red line:** posting jurnal
    final dan penentuan tarif pajak.
-   **Eskalasi:** selisih tidak dapat dijelaskan, mapping tidak jelas,
    transaksi lintas entitas, isu pajak.
-   **KPI:** waktu closing, jumlah jurnal yang perlu dikoreksi, selisih
    rekonsiliasi yang belum selesai.

**AG-14 Management Analyst Agent (`agent.management`)**
-   **Mandat:** menyajikan forecast, analitik, dan peringatan dini
    berbasis data tervalidasi; read-only terhadap transaksi.
-   **Trigger:** terjadwal (harian/mingguan); permintaan manajemen;
    ambang risiko terlampaui.
-   **Skill:** SK-MGT-01 s.d. SK-MGT-06.
-   **Masuk → keluar:** data proyek/keuangan → `EACForecast`,
    `CashForecast`, jawaban dengan sitasi, alert, digest.
-   **Otonomi:** L1; L3 untuk alert/digest internal. **Approver:** Owner.
-   **Eskalasi:** data tidak konsisten, pertanyaan di luar wewenang
    akses, forecast menyimpang jauh dari baseline.
-   **KPI:** ketepatan forecast (EAC vs aktual), waktu analisis
    manajemen, tindakan yang dipicu alert.

#### Lintas fungsi

**AG-15 Orchestrator Agent (`agent.orchestrator`)**
-   **Mandat:** merutekan event dan menjaga kelangsungan workflow.
    Transisi status dijalankan engine deterministik; komponen LLM hanya
    untuk klasifikasi event ambigu dan ringkasan konteks.
-   **Trigger:** semua event domain.
-   **Skill:** SK-ORC-01 dan SK-ORC-02.
-   **Masuk → keluar:** event → task agent/skill, `agent_handoff`.
-   **Otonomi:** deterministik; L3 untuk routing internal.
    **Approver:** Technical owner.
-   **Eskalasi:** event tidak dikenali, konflik dua task atas artefak
    yang sama, loop berulang, batas biaya terlampaui.
-   **KPI:** keberhasilan handoff, waktu tunggu antrean, insiden
    duplikasi.

**AG-16 Knowledge Assistant (`agent.knowledge`)**
-   **Mandat:** menjawab pertanyaan SOP, kebijakan, kontrak, dan
    riwayat proyek berdasarkan sumber yang boleh diakses pengguna.
-   **Trigger:** pertanyaan pengguna.
-   **Skill:** SK-KB-01 dan SK-KB-02.
-   **Otonomi:** L1 (read-only). Tidak ada approver karena tidak mengubah
    data.
-   **Eskalasi:** sumber tidak ditemukan, jawaban menyentuh kebijakan
    yang belum jelas, konflik antar dokumen.
-   **KPI:** persentase jawaban bersitasi, tingkat jawaban salah yang
    dilaporkan, waktu pencarian dokumen.

**AG-17 Master Data Steward (`agent.master_data`)**
-   **Mandat:** meningkatkan kualitas master melalui usulan
    normalisasi, mapping, deduplikasi, dan konversi satuan.
-   **Trigger:** dokumen dengan nama item/nama pihak baru; deteksi
    duplikat; perubahan master.
-   **Skill:** SK-MD-01 s.d. SK-MD-04.
-   **Otonomi:** L1--L2; perubahan master hanya oleh manusia.
    **Approver:** Data steward / pemilik master.
-   **Eskalasi:** konflik mapping, konversi satuan tidak berdasar
    spesifikasi.
-   **KPI:** item tak terpetakan, duplikat master, tingkat konversi
    satuan yang terverifikasi.

## 6. Katalog skill

Otonomi pada katalog adalah **default**; nilai efektif dibatasi plafon
agent dan `policy_rule`. Semua skill wajib memiliki suite evaluasi
sebelum dipakai di produksi.

### 6.1 Hulu

#### Intake Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-INQ-01 | `capture_inquiry` | WA/email/form/upload → `InquiryDraft` (customer, kontak, kebutuhan awal) | schema, dedupe customer | L2 → Sales |
| SK-INQ-02 | `classify_scope` | teks/dokumen → usulan jenis pekerjaan dan work package | katalog scope, confidence | L2 → Sales |
| SK-INQ-03 | `dedupe_customer` | nama/kontak/alamat → kandidat duplikat | fuzzy + master customer | L1--L2 → Sales |
| SK-INQ-04 | `draft_reply_and_questions` | inquiry + gap → draft balasan dan pertanyaan klarifikasi | template, SOP | L2 → Sales |
| SK-INQ-05 | `schedule_survey` | inquiry qualified → usulan jadwal dan penugasan survey | kalender, ketersediaan | L2 → Sales |

#### Survey Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-SRV-01 | `structure_survey_report` | voice note/foto/catatan → laporan survey terstruktur | ekstraksi + form | L2 → Surveyor |
| SK-SRV-02 | `check_survey_completeness` | laporan vs checklist → gap dan pertanyaan lanjutan | checklist | L1--L2 → Surveyor |
| SK-SRV-03 | `compare_site_vs_drawing` | ukuran lapangan vs drawing → daftar selisih | aturan perbandingan | L1 → Surveyor / Engineer |

#### Engineering Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-ENG-01 | `extract_document_items` | drawing/PDF/spesifikasi → kandidat item, dimensi, material, qty | OCR/vision, schema, sitasi | L2 → Engineer |
| SK-ENG-02 | `check_revision_conflicts` | multi dokumen/revisi → daftar konflik dan dokumen kurang | diff + aturan | L1--L2 → Engineer |
| SK-ENG-03 | `draft_bom` | item tervalidasi + master material → `BOMDraft` (qty, allowance, remnant) | BOM engine, konversi tervalidasi | L2 → Engineer |
| SK-ENG-04 | `suggest_routing` | item/assembly → usulan urutan operasi dan work center | template routing | L2 → Engineer |
| SK-ENG-05 | `assess_revision_impact` | drawing/BOM lama vs baru → dampak material, WIP, jadwal, biaya | diff + data WO | L1--L2 → Engineer / PM |

#### Estimating Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-EST-01 | `retrieve_historical_costs` | scope/item → proyek historis mirip, harga aktual, sitasi | retrieval terfilter | L1 → Estimator |
| SK-EST-02 | `build_cost_estimate` | BOM + routing + parameter → draft cost build-up dan estimasi | cost engine deterministik | L2 → Estimator |
| SK-EST-03 | `margin_scenarios` | estimasi + harga → skenario margin, titik impas, risiko | kalkulasi engine | L2 → Estimator / approver harga |
| SK-EST-04 | `draft_quotation` | estimasi disetujui + template → `QuotationDraft` dengan scope/exclusion | template, dokumen | L2 → Approver harga |
| SK-EST-05 | `followup_quotation` | status quotation → draft follow-up dan ringkasan negosiasi | CRM, riwayat | L2 → Sales |

#### Contract & Project Setup Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-CON-01 | `extract_contract_terms` | kontrak/PO → termin, milestone, retensi, denda, pajak, acceptance, sitasi | ekstraksi + schema | L2 → PM / Finance |
| SK-CON-02 | `flag_contract_risks` | terms vs kebijakan → daftar risiko dan klausul yang perlu klarifikasi | aturan risiko | L1 → PM / Finance |
| SK-CON-03 | `propose_wbs_baseline` | kontrak + quotation → usulan WBS, work package, baseline biaya/jadwal | template + engine | L2 → PM |
| SK-CON-04 | `init_project_draft` | kontrak accepted → draft project, tim, akses, kalender milestone | workflow | L2 → PM |

### 6.2 Tengah

#### Procurement Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-PRC-01 | `aggregate_requirement` | BOM + stok bebas/reserved + lead time → net requirement per tanggal | inventory engine | L1--L2 → Purchasing |
| SK-PRC-02 | `suggest_cutting_nesting` | daftar potong + stok panjang/remnant → usulan pola potong dan yield | optimizer deterministik | L2 → Produksi / Purchasing |
| SK-PRC-03 | `draft_pr` | net requirement → draft PR + justifikasi, referensi proyek | workflow PR | L2 → Peminta / approver PR |
| SK-PRC-04 | `draft_rfq` | PR approved → draft RFQ + daftar supplier (pengiriman L3 bila template disetujui) | master supplier | L2 → Purchasing |
| SK-PRC-05 | `compare_supplier_quotes` | penawaran supplier → normalisasi dan perbandingan harga, lead time, syarat | ekstraksi + tabel | L1--L2 → Purchasing |
| SK-PRC-06 | `detect_price_anomaly` | quote vs histori/PO → flag selisih harga dan duplikasi | statistik + histori | L1; L3 alert → Purchasing |
| SK-PRC-07 | `draft_po` | quote terpilih + PR → draft PO + termin, pajak, jadwal | workflow PO | L2 → Approver PO |
| SK-PRC-08 | `expedite_supplier` | PO/GR vs janji kirim → draft reminder atau eskalasi supplier | template, jadwal | L3 (template, dibatasi) → Purchasing |
| SK-PRC-09 | `three_way_match_exception` | invoice + PO + GR → hasil match dan draft penyelesaian exception | matching engine | L2 → Finance / Purchasing |

#### Inventory Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-INV-01 | `detect_stock_anomaly` | ledger + saldo → anomali (minus, konsumsi tak wajar, reserved menumpuk) | aturan + statistik | L1; L3 alert → Gudang |
| SK-INV-02 | `suggest_replenishment` | saldo + demand + lead time → usulan reorder/transfer | reorder engine | L1--L2 → Gudang / Purchasing |
| SK-INV-03 | `match_remnant_demand` | remnant + kebutuhan mendatang → kandidat pemakaian remnant | pencocokan dimensi | L1--L2 → Gudang / Produksi |
| SK-INV-04 | `investigate_count_variance` | opname vs ledger → dugaan penyebab dan dokumen terkait | ledger + event | L1 → Gudang |

#### Production Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-PRD-01 | `release_readiness_check` | WO + drawing/BOM approved + material → checklist kesiapan rilis | aturan gate | L1 → Supervisor |
| SK-PRD-02 | `draft_work_order` | BOM approved + routing → draft WO dan operasi | workflow WO | L2 → Supervisor |
| SK-PRD-03 | `propose_schedule` | WO + kapasitas + due date → usulan urutan/jadwal | scheduling engine | L1--L2 → Supervisor |
| SK-PRD-04 | `capture_progress` | chat/foto/voice operator → draft operation_report/labor_time | ekstraksi + validasi | L2; L3 pencatatan tervalidasi → Supervisor |
| SK-PRD-05 | `detect_bottleneck` | progres vs jadwal → deteksi keterlambatan dan hambatan | aturan + data | L1; L3 alert → Supervisor / PM |
| SK-PRD-06 | `check_welding_docs` | requirement kontrak/WO → cek kelengkapan WPS, kualifikasi welder, NDT | checklist dokumen | L1 → Engineer / QA |

#### Quality Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-QC-01 | `draft_inspection_checklist` | kontrak/spesifikasi/drawing → draft checklist dan acceptance criteria | referensi, template | L2 → Engineer / QC |
| SK-QC-02 | `summarize_evidence` | foto/inspeksi/laporan → ringkasan bukti dan gap | ekstraksi + sitasi | L1 → QC Inspector |
| SK-QC-03 | `draft_ncr` | temuan/evidence → draft NCR, severity dan disposition usulan | workflow NCR | L2 → QC Inspector |
| SK-QC-04 | `cluster_ncr` | histori NCR → klaster penyebab dan tren | analitik | L1 → QC / Manajemen |

#### Site & Delivery Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-SITE-01 | `structure_daily_report` | voice/foto/chat lapangan → draft daily report terstruktur | ekstraksi + form | L2; L3 input tervalidasi → PM |
| SK-SITE-02 | `extract_progress` | bukti progres → usulan progress measurement dan evidence | progress engine | L1--L2 → PM |
| SK-SITE-03 | `extract_punch_list` | inspeksi/chat/foto → punch list + owner dan due date usulan | ekstraksi | L2 → PM |
| SK-SITE-04 | `detect_change_order` | chat/site instruction vs kontrak → kandidat change order | aturan scope | L1 → PM |
| SK-SITE-05 | `draft_delivery_note` | WO selesai + dispatch → draft surat jalan/delivery note | workflow | L2 → Gudang / PM |
| SK-SITE-06 | `assemble_handover_docs` | dokumen proyek → checklist dan draft BAST/handover | checklist dokumen | L2 → PM |

### 6.3 Hilir

#### Billing & AR Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-AR-01 | `detect_billing_trigger` | milestone/progres/delivery accepted → usulan pemicu penagihan | aturan kontrak | L1 → Finance |
| SK-AR-02 | `draft_invoice` | pemicu + kontrak + pajak → draft invoice dan dokumen pendukung | billing engine + tax config | L2 → Finance |
| SK-AR-03 | `draft_collection_followup` | AR aging + riwayat → draft follow-up atau eskalasi | template + data AR | L2 → Finance |
| SK-AR-04 | `suggest_receipt_allocation` | mutasi bank + open invoice → usulan alokasi pembayaran | matching engine | L2 → Finance |

#### AP & Finance Ops Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-AP-01 | `extract_supplier_invoice` | PDF/foto invoice → draft supplier_invoice dengan field dan sitasi | OCR/vision + schema | L2 → Finance |
| SK-AP-02 | `detect_duplicate` | invoice baru vs histori → flag duplikat atau kemiripan | matching | L1; L3 alert → Finance |
| SK-AP-03 | `three_way_match` | invoice vs PO vs GR → status match dan exception | matching engine | L1--L2 → Finance / Purchasing |
| SK-AP-04 | `suggest_payment_schedule` | AP outstanding + termin + kas → usulan jadwal pembayaran | cash engine | L1 → Finance |
| SK-AP-05 | `draft_payment_voucher` | invoice matched approved → draft payment voucher | workflow AP | L2 → Approver pembayaran |

#### Accounting & Close Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-ACC-01 | `suggest_coa_mapping` | dokumen/transaksi → usulan akun dan cost code | COA + aturan | L2 → Akuntan |
| SK-ACC-02 | `draft_journal` | dokumen sumber + mapping → draft journal_entry seimbang (posting final oleh manusia) | journal engine | L2 → Akuntan (tidak posting final) |
| SK-ACC-03 | `reconcile_bank` | rekening koran + buku bank → usulan pencocokan dan selisih | rekonsiliasi engine | L2 → Akuntan |
| SK-ACC-04 | `reconcile_subledger_gl` | subledger AR/AP/inventory vs GL → selisih dan dugaan penyebab | rekonsiliasi engine | L1 → Akuntan |
| SK-ACC-05 | `close_checklist` | status transaksi periode → checklist closing dan item kurang | aturan closing | L1--L2 → Akuntan |
| SK-ACC-06 | `explain_variance` | budget vs committed vs actual → narasi varians dengan sitasi | data + engine | L1 → Akuntan / PM |
| SK-ACC-07 | `suggest_tax_code` | transaksi + parameter pajak berlaku → usul tax code dan DPP | tax config; wajib verifikasi | L1 → Akuntan / Tax advisor |

#### Management Analyst Agent

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-MGT-01 | `forecast_eac` | actual + committed + sisa pekerjaan → `EACForecast` dan margin | forecast engine | L1 → PM / Finance |
| SK-MGT-02 | `forecast_cash` | AR/AP + jadwal + komitmen → cash forecast per periode | cash engine | L1 → Finance / Owner |
| SK-MGT-03 | `business_qa` | pertanyaan → jawaban read-only berdasarkan API terotorisasi dan sitasi | read model, RLS | L1 (read-only) |
| SK-MGT-04 | `early_warning` | data proyek/keuangan → alert risiko (margin, kas, jadwal) | aturan + model | L1; L3 alert → Owner / PM |
| SK-MGT-05 | `scenario_sim` | perubahan harga/upah/kurs/keterlambatan → simulasi dampak | simulation engine | L1 → Owner / Manajemen |
| SK-MGT-06 | `weekly_digest` | data minggu berjalan → ringkasan dan tindakan usulan | data + template | L3 (internal) → Owner / Manajemen |

### 6.4 Lintas fungsi dan orkestrasi

| ID | Skill | Input → Output | Validasi / alat | Otonomi → Approver |
| --- | --- | --- | --- | --- |
| SK-KB-01 | `find_source` | pertanyaan/kata kunci → dokumen atau transaksi relevan sesuai hak akses | RAG ber-ACL | L1 (read-only) |
| SK-KB-02 | `answer_sop_policy` | pertanyaan → jawaban dengan sitasi; menyatakan tidak ditemukan bila tidak ada sumber | RAG ber-ACL, sitasi wajib | L1 (read-only) |
| SK-MD-01 | `normalize_alias` | nama material/customer/supplier dari dokumen → usulan pencocokan master | fuzzy + master | L1--L2 → Data steward |
| SK-MD-02 | `suggest_mapping` | item supplier/pelanggan → usulan mapping ke master | master item | L1--L2 → Data steward |
| SK-MD-03 | `detect_duplicate_master` | master → kandidat duplikat | matching | L1--L2 → Data steward |
| SK-MD-04 | `suggest_uom_conversion` | spesifikasi material → usulan konversi satuan beserta sumber (wajib verifikasi) | spesifikasi terverifikasi | L1--L2 → Data steward |
| SK-ORC-01 | `classify_event_route` | event ambigu → klasifikasi dan usulan routing | aturan + fallback deterministik | L3 internal → Technical owner |
| SK-ORC-02 | `summarize_handoff` | konteks task → ringkasan untuk task berikutnya (tanpa keputusan) | data artefak | L3 internal → Technical owner |

## 7. Kontrak skill, agent, dan siklus hidup

### 7.1 Skill Card

Field minimum: `skill_id`, nama, versi (semver), pemilik, status, tujuan
dan trigger, skema input/output, tools dan izinnya, sumber pengetahuan,
model class, validasi deterministik, guardrail, ambang confidence dan
fallback, otonomi default/maximum, batas nilai/frekuensi, idempotency,
metrik evaluasi dan target, observability, audit.

### 7.2 Siklus hidup skill

| Status | Arti | Syarat masuk / keluar |
| --- | --- | --- |
| Draft | Dirancang, belum diuji | Pemilik dan kontrak skill disetujui. |
| Eval | Diuji pada dataset emas | Lulus ambang metrik pada dataset emas dan kasus tepi; hasil didokumentasikan. |
| Shadow | Berjalan tanpa dipakai | Menghasilkan saran tersembunyi; dibandingkan dengan keputusan manusia pada periode tertentu. |
| Pilot | Dipakai terbatas | Satu proses/proyek; umpan balik dan insiden dipantau; belum boleh L3. |
| Production | Dipakai rutin | Lolos review pilot; dimonitor berkala; boleh dipertimbangkan L3 sesuai kebijakan. |
| Deprecated | Dipensiunkan | Tidak ada pemanggilan aktif; arsip tetap tersimpan untuk audit. |

Perubahan materiil pada instruksi, skema, tool, atau model wajib
menjalankan ulang eval sebelum naik status. Versi skill, prompt, dan model
dipin per environment dan dapat di-rollback.

### 7.3 Siklus hidup agent

Usulan Agent Card → review pemilik manusia dan technical owner →
persetujuan → pilot → produksi → review berkala. Perubahan mandat, skill
yang diizinkan, cakupan data, atau plafon otonomi adalah perubahan
materiil yang memerlukan persetujuan dan eval ulang.

## 8. Orkestrasi dan handoff

### 8.1 Prinsip

-   Orchestrator memegang state machine; agent tidak mengubah status
    final secara langsung.
-   Setiap task memiliki `idempotency_key`; event ganda tidak boleh
    menghasilkan dua draft PR/PO/invoice.
-   Agent menerima input ber-schema dan mengembalikan artefak ber-schema.
    Tidak ada obrolan bebas antaragent.
-   Satu artefak hanya memiliki satu draft aktif per versi; perubahan
    menghasilkan versi baru.
-   Setiap pemanggilan dibatasi loop, waktu, dan biaya; kegagalan berulang
    dieskalasi.
-   Handoff dicatat di `agent_handoff` dan dapat ditelusuri dari event
    pemicu sampai transaksi posted.

### 8.2 Contoh event domain

`message.received`, `inquiry.qualified`, `survey.completed`,
`drawing.approved`, `bom.approved`, `quotation.sent`,
`quotation.accepted`, `contract.signed`, `project.created`,
`pr.approved`, `po.issued`, `goods.received`, `material.issued`,
`wo.released`, `operation.reported`, `qc.failed`, `delivery.accepted`,
`progress.measured`, `milestone.due`, `supplier_invoice.received`,
`invoice.approved`, `payment.posted`, `period.close.started`.

### 8.3 Kontrak artefak handoff

Setiap artefak memuat: `artifact_id`, `artifact_type`, `version`,
`project_id` (bila ada), `source_refs` (dokumen/transaksi/bukti),
`status`, `proposed_by` (`agent_run_id`), `required_approval`,
`confidence`, dan `created_at`. Contoh tipe: `InquiryDraft`,
`SurveyReportDraft`, `BOMDraft`, `CostEstimateDraft`, `QuotationDraft`,
`ProjectSetupDraft`, `PRDraft`, `POCompare`, `PODraft`, `WorkOrderDraft`,
`ProgressDraft`, `NCRDraft`, `InvoiceDraft`, `MatchResult`,
`JournalDraft`, `EACForecast`.

### 8.4 Pemicu eskalasi

-   Confidence di bawah ambang skill atau sumber bukti tidak ditemukan.
-   Dokumen saling bertentangan atau data wajib hilang.
-   Nilai/kuantitas/diskon melampaui batas yang diizinkan.
-   Aksi menyentuh red line atau melanggar kebijakan.
-   Kegagalan berulang, loop terdeteksi, atau batas biaya terlampaui.
-   Permintaan di luar ruang lingkup skill/agent.
-   Akses data ditolak oleh RLS/izin.

### 8.5 Degraded mode

Bila model, runtime, atau koneksi tidak tersedia, workflow inti tetap
berjalan manual melalui UI/API domain. Draft AI yang belum disetujui tidak
otomatis diposting. Orchestrator menandai task yang tertunda dan
memungkinkan pemrosesan ulang saat layanan pulih.

## 9. Otonomi dan red line

| Level | Nama | Contoh | Kontrol |
| --- | --- | --- | --- |
| L0 | Manual | Keputusan teknis struktural, negosiasi harga khusus | AI tidak mengambil keputusan; sistem hanya mencatat |
| L1 | Assist (read-only) | Tanya-jawab SOP, ringkasan, deteksi anomali, usul jadwal | Tidak mengubah data; sitasi; akses sesuai peran |
| L2 | Draft → Approve | Draft inquiry, BOM, PR, PO, invoice, jurnal, NCR | Manusia memeriksa bukti/diff dan menyetujui; draft tidak mengubah status final |
| L3 | Auto low-risk (policy-bounded) | Reminder supplier berpola, alert internal, pencatatan progres tervalidasi, klasifikasi dokumen internal | Hanya skill lulus eval; batas nilai/frekuensi; sampling audit; kill switch; reversal |
| Red line | Tidak pernah otonom | Harga kontrak/diskon, PO dan pembayaran, posting jurnal final, kelulusan QC, ubah master kritikal, keputusan teknis | Wajib L2 dengan approver kompeten; tidak ada pengecualian otomatis |

Batas otonomi dan parameter nilai (misalnya nilai PO, persentase diskon,
umur piutang untuk reminder) disimpan di `policy_rule`, bukan di dalam
kode atau prompt.

## 10. Contoh alur end-to-end

Skenario: pelanggan mengirim WhatsApp berisi kebutuhan kanopi + rak,
foto lokasi, dan PDF ukuran; pekerjaan berjalan sampai penagihan.

| # | Event / trigger | Agent & skill | Artefak / hasil | Gate manusia |
| --- | --- | --- | --- | --- |
| 1 | `message.received` | Intake `capture_inquiry` | `InquiryDraft` + pertanyaan klarifikasi | Sales |
| 2 | `inquiry.qualified` | Intake `classify_scope`, `schedule_survey` | work package usulan, `SurveyRequest` | Sales |
| 3 | `survey.completed` | Survey `structure_survey_report`, `compare_site_vs_drawing` | `SurveyReportDraft` + gap | Surveyor |
| 4 | Dokumen teknik lengkap | Engineering `extract_document_items`, `draft_bom`, `suggest_routing` | `BOMDraft` + konflik + `RoutingDraft` | Engineer |
| 5 | `bom.approved` | Estimating `retrieve_historical_costs`, `build_cost_estimate`, `margin_scenarios` | `CostEstimateDraft` + skenario margin | Estimator + approver harga |
| 6 | Estimasi disetujui | Estimating `draft_quotation` | `QuotationDraft` (L2) | Approver harga |
| 7 | `quotation.accepted` | Contract `extract_contract_terms`, `flag_contract_risks`, `propose_wbs_baseline` | `ContractTermsDraft`, `ProjectSetupDraft` | PM / Finance |
| 8 | `bom.approved` | Procurement `aggregate_requirement`, `draft_pr`, `compare_supplier_quotes`, `draft_po` | `PRDraft` → `PODraft` | Purchasing / approver PO |
| 9 | `pr.approved` | Production `release_readiness_check`, `draft_work_order`, `propose_schedule` | `WorkOrderDraft` + jadwal | Supervisor |
| 10 | `goods.received` | Procurement `three_way_match_exception` (AP `three_way_match`) | `MatchResult`; exception bila tidak cocok | Finance / Purchasing |
| 11 | `operation.reported` | Production `capture_progress`, `detect_bottleneck` | `ProgressDraft`; alert bila terlambat | Supervisor |
| 12 | QC selesai | Quality `draft_inspection_checklist`, `summarize_evidence`, `draft_ncr` | `InspectionChecklistDraft`; `NCRDraft` bila gagal | QC Inspector (**lulus/gagal oleh manusia**) |
| 13 | `delivery.accepted` | Site `draft_delivery_note`, `structure_daily_report`, `extract_progress`, `extract_change_order` | `DailyReportDraft`, `ProgressDraft`, punch list | PM |
| 14 | `milestone.due` | Billing `detect_billing_trigger`, `draft_invoice` | `InvoiceDraft` + dokumen pendukung | Finance |
| 15 | `supplier_invoice.received` | AP `extract_supplier_invoice`, `detect_duplicate`, `three_way_match` | `SupplierInvoiceDraft`, `PaymentScheduleDraft` | Finance |
| 16 | Dokumen lengkap | Accounting `suggest_coa_mapping`, `draft_journal` | `JournalDraft` seimbang | Akuntan (**posting final oleh manusia**) |
| 17 | Mutasi bank | Billing `suggest_receipt_allocation`; Accounting `reconcile_bank` | usulan alokasi; `ReconciliationDraft` | Finance |
| 18 | Terjadwal / ambang risiko | Management `forecast_eac`, `forecast_cash`, `early_warning`, `weekly_digest` | `EACForecast`, `CashForecast`, digest, alert | Owner |
| 19 | Koreksi manusia | Semua agent | `feedback_eval` → eval ulang | Pemilik skill |

## 11. Memori dan pengetahuan

| Jenis memori | Isi | Aturan |
| --- | --- | --- |
| Memori tugas | Konteks satu task/agent_run | Sementara; tidak dipakai lintas task tanpa artefak resmi. |
| Memori proyek | `project_event`: keputusan, perubahan, bukti, progres | Event-sourced; setiap entri memiliki sumber dan waktu; dapat direkonstruksi. |
| Pengetahuan organisasi | SOP, kontrak, drawing, harga historis, katalog material | RAG ber-ACL; sitasi wajib; dokumen tidak tepercaya tidak boleh menjadi instruksi tool. |
| Memori koreksi | `feedback_eval`: alasan override, edit, hasil aktual | Menjadi dataset evaluasi; perubahan perilaku hanya melalui rilis skill baru. |

Tidak ada memori jangka panjang tersembunyi di luar entitas yang dapat
diaudit.

## 12. Evaluasi dan KPI

### 12.1 Metrik per skill

| Metrik | Contoh penggunaan |
| --- | --- |
| Akurasi/F1 ekstraksi | Field invoice, item drawing, data kontrak |
| Ketepatan sitasi | Persentase klaim yang didukung sumber benar |
| Tingkat penerimaan draft | Draft disetujui tanpa edit / dengan edit minor |
| Edit distance | Besarnya koreksi manusia pada draft |
| False positive anomaly | Alert yang tidak ditindaklanjuti |
| Eskalasi tepat | Low-confidence yang memang perlu manusia |
| Waktu hemat | Selisih waktu proses sebelum vs sesudah |
| Biaya per invokasi | Token, model, latensi, biaya infrastruktur |
| Insiden | Kesalahan yang memengaruhi transaksi/keputusan |

### 12.2 KPI agent dan bisnis

-   Waktu respons inquiry dan waktu pembuatan quotation.
-   Selisih estimasi vs aktual dan ketepatan EAC.
-   Waktu siklus PR--PO, stockout, excess stock, porsi remnant terpakai.
-   Ketepatan jadwal produksi dan jumlah work order terlambat rilis.
-   Waktu terbit invoice, DSO, hari closing, selisih rekonsiliasi.
-   Persentase handoff berhasil dan waktu tunggu approval.

### 12.3 Monitoring

-   Dashboard operasional per agent dan skill (volume, penerimaan,
    eskalasi, biaya, insiden).
-   Sampling audit untuk aksi L3 dan review berkala atas override.
-   Deteksi drift melalui eval berkala dan perbandingan dengan baseline.
-   Register insiden dan tindakan koreksi.
-   Review bulanan pemilik agent; keputusan naik/turun level otonomi.

## 13. Tata kelola perubahan

-   Setiap agent dan skill memiliki pemilik manusia dan technical owner.
-   Perubahan skill/agent melalui change request, eval regresi, dan
    persetujuan sebelum rilis.
-   Model, prompt, dan versi skill dipin; rollback tersedia.
-   Akses tool dan data ditinjau berkala (access review).
-   Skill yang tidak lagi dipakai dipensiunkan tanpa menghapus jejak
    audit.

## 14. Roadmap implementasi agent dan skill

| Fase | Fokus | Agent/skill yang diaktifkan | Mode | Exit criteria |
| --- | --- | --- | --- | --- |
| 0 | Fondasi dan discovery | Knowledge Assistant; Master Data Steward (saran); registry, audit, dataset emas | L1 | Master data dan dokumen pilot tersedia; baseline KPI; kebijakan privasi disetujui; dataset evaluasi awal siap |
| 1 | Hulu: penangkapan dan pemahaman | Intake Agent, Survey Agent | L2; auto-ack L3 opsional | Akurasi ekstraksi inquiry memenuhi target; response time turun; sales memakai draft secara rutin |
| 2 | Hulu: engineering dan komersial | Engineering, Estimating, Contract & Project Setup Agent | L2 | Mayoritas draft BOM/ quotation diterima dengan koreksi minor; varians estimasi turun; waktu quotation lebih cepat |
| 3 | Tengah: operasi | Procurement, Inventory, Production, Quality, Site & Delivery Agent | L2; L3 reminder/ alert/ progres | PR/PO draft dan three-way match dipakai; daily report lapangan terstruktur; rework/klaster NCR terlihat |
| 4 | Hilir: keuangan dan manajemen | Billing & AR, AP & Finance Ops, Accounting & Close, Management Analyst Agent | L2; L3 alert/ digest | Closing lebih cepat; rekonsiliasi bank dan subledger bersih; forecast dipakai keputusan |
| 5 | Otonomi terkendali | Skill terpilih naik ke L3; agent baru sesuai kebutuhan | L3 berbasis evaluasi | Audit sampling bersih; tidak ada insiden red line; persetujuan owner |

Urutan ini disesuaikan dengan hasil discovery dan kesiapan data: satu
agent/skill tidak naik fase sebelum exit criteria terpenuhi.

## 15. Keputusan yang belum ditetapkan

-   Agent/skill pertama untuk pilot (lihat `07` DEC-009).
-   Model deployment, privasi, dan residensi data (DEC-010).
-   Ambang otonomi dan batas nilai untuk aksi L3 (DEC-011).
-   Standar dan ambang evaluasi kualitas skill (DEC-012).
-   Anggaran biaya AI per bulan/per transaksi (DEC-013).
-   Kanal komunikasi dan retensi riwayat percakapan (DEC-014).
-   Penamaan, kepemilikan katalog skill, dan technical owner (perlu
    ditambahkan ke decision log saat implementasi).
-   Pilihan model/penyedia per skill (ditetapkan technical owner setelah
    uji evaluasi).
