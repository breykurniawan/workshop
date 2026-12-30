# Tahap 0 · Workshop Sakira · 26 Desember 2026 WIB

Audit lokal parsial. Sumber tersedia di `/Users/hsk/bengkel-las/workshop`. Git master tanpa commit, seluruh pohon kerja belum dilacak. Tidak ada baseline Git untuk membedakan perubahan lama. Pertahankan salinan kerja dan tinjau ignore sebelum commit. Tidak ada perubahan aplikasi atau transaksi bisnis dalam audit.

## Bukti dan batas pengujian

- `git rev-parse --show-toplevel`, `git status -sb`, `python3 ai-engine/scripts/preflight.py --root .`, sysctl dan df menunjukkan Apple M1, RAM 8 GiB, ruang bebas sekitar 273 GiB, Python 3.15.2, llama-server dan psql tersedia. nvidia-smi tidak ditemukan. MSI, VRAM dan SSD eksternal belum diverifikasi. pygount tidak tersedia, inventaris memakai berkas sumber dan registri rute.
- Aplikasi di `live/`, npm 12.2.3 dengan package-lock, Node 26.12.1, TypeScript/tsx, server HTTP Node, pg, Zod, Nodemailer. UI HTML dari server. `server/index.ts` juga mengaktifkan pemulihan WA, scheduler WA, IMAP dan pengingat CRM. Tidak menyalakan proses tersebut. Deployment tersedia untuk launchd, systemd dan deploy-windows.
- Mulai 21.38 WIB di live dengan NODE_ENV=test dan DATABASE_URL diarahkan ke loopback port 1. `npm run build` (tsc --noEmit) exit 0. `npm test` exit 0, 35 berkas, 196 tes, 1,73 detik. Mencakup agen, harga, billing, stok, HTTP/auth, UI, CRM, WA dan email. Build ini hanya memeriksa tipe.
- `node tests/prototype.cjs` pada salinan sementara HTML, JS dan CSS dengan Playwright exit 0 (Inventory, HR, onsite). Desktop 1360×900 dan pemeriksaan lebar 390×844. Skrip mencetak overflow tanpa assertion, sehingga kelulusan belum menjamin layout bebas overflow. Suite native CRM/legacy tidak dijalankan karena menyiapkan skema dan migrasi di cluster uji. Instruksi tahap ini melarang migrasi.
- GET loopback 3100/healthz, 8081/health dan 8081/v1/models ditolak ECONNREFUSED setelah pemeriksaan di luar sandbox. Port sesuai konfigurasi lokal. Health ERP memeriksa SELECT 1. Hasil awal ini sudah diperbarui di bagian pemulihan IMPLEMENTATION_STATUS.md. Tidak menyimpulkan layanan di mesin lain mati.

## PostgreSQL

Koneksi pg dari konfigurasi live, BEGIN READ ONLY, transaction_read_only=on, statement_timeout lokal 3 detik, katalog pg_class, pg_namespace, pg_extension dan pg_available_extensions, ROLLBACK. PostgreSQL 17.11 Homebrew. Selisih nama dua arah antara 79 tabel public dan CREATE TABLE dalam 13 berkas live/schema/001–013 kosong. Kesamaan kolom, constraint dan isi belum diuji. Angka historis 78 tabel sudah berbeda. Jumlah akun dan role tersimpan tidak diperiksa. Tidak membaca baris pelanggan atau transaksi.

Tidak ada schema ai, ekstensi vector belum tersedia maupun terpasang, 0 dari 79 tabel mengaktifkan RLS. Scope harus diverifikasi oleh backend. `live/scripts/migrate.ts` membaca SQL menurut nama dan membuka transaksi per berkas. Jangan menjalankan setup saat startup gateway.

## Peta modul

Path relatif terhadap live/src. Handler ada di server/modules, logika di services, engine, agents atau lib. Izin di bawah contoh untuk aksi terkait. Lampiran menghitung akses per rute.

| Modul dan handler | Logika | Tabel utama | Izin contoh |
|---|---|---|---|
| core, admin, akun dan audit | auth, password, audit, company-banks | users, roles, user_roles, sessions, settings, audit_log, company_bank_accounts | user:manage, settings:manage, audit:view |
| master dan katalog | master, docnum | customers, suppliers, items, labor_rates, warehouses, sequences | master:manage, stock:manage |
| crm, crm-inbox, identity, project-messages | crm-inbox, crm-reminders | crm_profiles, crm_followups, crm_escalations, crm_reminders, crm_project_messages, crm_drafts, crm_templates | lead:manage |
| mailbox dan pengiriman CRM | imap, mailer, crm-send, crm-documents | crm_mail, crm_mail_sync, crm_verified_addresses, crm_send_requests, crm_send_attempts, email_log | lead:manage |
| whatsapp dan jadwal | wa-gateway, wa-inbound, wa-ai, wa-store, wa-drafts, wa-scheduler | wa_contacts, wa_conversations, wa_messages, wa_drafts, wa_schedules, wa_schedule_runs | wa:inbox, wa:manage |
| sales, survei dan proyek | intake, survey, projects, engineering | leads, surveys, projects, bom_items | lead:create, survey:create, project:manage, bom:generate |
| RAB, penawaran dan kontrak | estimating, estimate, pricing, contract | estimates, estimate_lines, quotes, quote_items, project_termins | estimate:create, quote:approve, contract:activate |
| procurement | procurement, match.threeWayMatch | purchase_requests, purchase_orders, goods_receipts, supplier_invoices beserta tabel item | pr:approve, po:approve, gr:post, si:match |
| warehouse, produksi | stock, posting | stock_moves, work_orders, work_order_steps, work_order_materials, production_reports, production_activities, labor_logs | stock:manage, wo:manage, production:report |
| quality dan lapangan | quality, views/project | inspections, ncrs, site_reports, punch_items, basts | qc:manage, site:manage, bast:manage |
| billing, AR dan AP | billing, reports | invoices, payments, collection_actions, supplier_payments, direct_costs | invoice:create, payment:record, collection:manage, ap:pay |
| accounting dan manajemen | ledger, journal, posting, management, reports | accounts, journal_entries, journal_lines, accounting_periods, bank_reconciliations | journal:create, period:close, report:view |
| workshop, SDM, aset/upah, pajak, PBB | workshop, pencarian dokumen dan COA | workshop_records, accounts | user:manage untuk tulis SDM, journal:create untuk tiga register lain |

Pertahankan pembulatan harga, pencocokan PO–penerimaan–tagihan, mutasi stok, termin, posting dan perhitungan laba di ERP. PDF penawaran/invoice dihasilkan crm-documents. Belum ada bukti repositori SOP approved ber-ACL. Jangan mengindeks seluruh pencarian dokumen.

## API, akses dan kanal

`server/routes/index.ts` memuat 12 kelompok, 89 GET dan 118 POST, tanpa prefix /api. Health ditangani terpisah. `server/app.ts` memeriksa sesi, CSRF POST privat, kewajiban ganti sandi dan canOpen. Password scrypt, batas gagal 5 dan kunci 15 menit, cookie HttpOnly SameSite=Lax dengan Secure sesuai konfigurasi. Sesi default 7 hari, akun harus aktif. auth.ts mendefinisikan 43 izin dan 10 role. menu-access.ts menggabungkan akses menu dan izin aksi. Rute publik mencakup login dan webhook dengan secret di path. Jaga redaksi log proxy. Verifikasi pemilik objek tetap diperlukan setelah pemeriksaan rute.

Evolution dikonfigurasi, WAHA didukung. wa-inbound punya balasan otomatis untuk owner terverifikasi dan jalur draft. Pertahankan perilaku lama terpisah dari AI baru. IMAP untuk sinkronisasi, SMTP melalui mailer. crm-send mengunci permintaan berdasarkan dedupe_key dan mencatat attempt termasuk uncertain. Jangan retry otomatis saat hasil tidak pasti. Tidak ada uji kirim, sinkronisasi atau webhook eksternal.

`lib/ai-local.ts` memakai model terkonfigurasi, POST /v1/chat/completions lalu fallback /api/chat pada 404, timeout default 45 detik per percobaan, jeda 60 detik pada exception yang sampai ke wrapper. wa-ai menggabungkan aturan dan klasifikasi. Klien hanya memasang Content-Type. Parsing JSON dengan cast generik belum menjamin schema dan log invalid JSON dapat menyertakan 200 karakter keluaran. Prioritaskan redaksi serta validasi sebelum menambah trafik. Scheduler yang ada khusus kanal, belum ada bukti antrean training persisten.

## UI/UX

index.html memakai style.css dan modul JS terpisah. inbox-demo.html mengatur ulang kolom pada 1000 dan 690 px. Keduanya referensi prototipe. Integrasi live mengikuti server/ui.ts, menu-access.ts, public/app.{css,js} dan public/inbox.{css,js}. Pertahankan navigasi berbasis izin dan formulir CSRF. Uji fokus keyboard, layar kecil, empty/loading, akses ditolak, timeout dan pemulihan offline di staging. Jangan menampilkan angka simulasi sebagai status runtime.

## Lampiran akses deklaratif

Dihitung dari allRoutes dan canOpen dengan satu role per pengguna sintetis. Semua rute privat memiliki setidaknya satu role yang lolos. Pemeriksaan handler, kepemilikan, CSRF dan hasil HTTP tidak termasuk. Publik berarti tanpa sesi ERP.

| Metode | Path | Izin aksi | Role yang lolos menu dan aksi |
|---|---|---|---|
| GET | / | — | publik |
| GET | /login | — | publik |
| POST | /login | — | publik |
| POST | /logout | — | semua role |
| GET | /account | — | semua role |
| POST | /account/password | — | semua role |
| GET | /dashboard | — | semua role |
| GET | /hr | user:manage | owner |
| POST | /hr | user:manage | owner |
| GET | /assets | report:view | owner, finance, akuntan |
| POST | /assets | journal:create | owner, akuntan |
| GET | /tax | report:view | owner, finance, akuntan |
| POST | /tax | journal:create | owner, akuntan |
| GET | /pbb | report:view | owner, finance, akuntan |
| POST | /pbb | journal:create | owner, akuntan |
| GET | /search/documents | — | semua role |
| GET | /coa | report:view | owner, finance, akuntan |
| GET | /sites | — | owner, sales, engineer, supervisor, qc |
| GET | /customers | — | owner, finance, sales |
| GET | /customers/:id | — | owner, finance, sales |
| POST | /customers | master:manage | owner, sales |
| POST | /customers/:id | master:manage | owner, sales |
| GET | /suppliers | — | owner, finance, akuntan, purchasing |
| GET | /suppliers/:id | — | owner, finance, akuntan, purchasing |
| POST | /suppliers | master:manage | owner, purchasing |
| POST | /suppliers/:id | master:manage | owner, purchasing |
| GET | /items | — | owner, finance, akuntan, estimator, engineer, purchasing, gudang, supervisor |
| GET | /items/:id | — | owner, finance, akuntan, estimator, engineer, purchasing, gudang, supervisor |
| POST | /items | master:manage | owner, purchasing |
| POST | /items/:id | master:manage | owner, purchasing |
| POST | /items/:id/toggle | master:manage | owner, purchasing |
| GET | /labor-rates | — | owner, finance, akuntan, estimator, purchasing |
| GET | /labor-rates/:id | — | owner, finance, akuntan, estimator, purchasing |
| POST | /labor-rates | master:manage | owner, purchasing |
| POST | /labor-rates/:id | master:manage | owner, purchasing |
| GET | /warehouses | — | owner, finance, akuntan, purchasing, gudang |
| POST | /warehouses | master:manage | owner, purchasing |
| GET | /admin/users | user:manage | owner |
| POST | /admin/users | user:manage | owner |
| GET | /admin/users/:id | user:manage | owner |
| POST | /admin/users/:id | user:manage | owner |
| POST | /admin/users/:id/reset-password | user:manage | owner |
| GET | /admin/settings | settings:manage | owner |
| POST | /admin/settings | settings:manage | owner |
| POST | /admin/bank-accounts | settings:manage | owner |
| POST | /admin/bank-accounts/:id/update | settings:manage | owner |
| POST | /admin/bank-accounts/:id/default | settings:manage | owner |
| POST | /admin/bank-accounts/:id/delete | settings:manage | owner |
| GET | /admin/email-log | settings:manage | owner |
| GET | /audit | audit:view | owner, finance, akuntan |
| GET | /crm/mail | lead:manage | owner, sales |
| POST | /crm/mail/sync | lead:manage | owner, sales |
| GET | /crm/:id/messages | lead:manage | owner, sales |
| POST | /crm/:id/messages | lead:manage | owner, sales |
| GET | /crm/:id/identity | lead:manage | owner, sales |
| POST | /crm/:id/defer | lead:manage | owner, sales |
| POST | /crm/:id/wake | lead:manage | owner, sales |
| POST | /crm/:id/request-transfer | lead:manage | owner, sales |
| POST | /crm/:id/identity | lead:manage | owner, sales |
| GET | /crm | lead:manage | owner, sales |
| POST | /crm/:id/claim | lead:manage | owner, sales |
| POST | /crm/:id/schedule | lead:manage | owner, sales |
| POST | /crm/:id/assign | lead:manage | owner, sales |
| GET | /crm/templates | lead:manage | owner, sales |
| POST | /crm/templates/:code | lead:manage | owner, sales |
| GET | /crm/reminders | lead:manage | owner, sales |
| POST | /crm/reminders/:id/send | lead:manage | owner, sales |
| POST | /crm/reminders/:id/result | lead:manage | owner, sales |
| GET | /crm/:id/draft | lead:manage | owner, sales |
| POST | /crm/:id/draft/save | lead:manage | owner, sales |
| POST | /crm/:id/draft/template | lead:manage | owner, sales |
| POST | /crm/:id/draft/share | lead:manage | owner, sales |
| POST | /crm/:id/draft/adopt | lead:manage | owner, sales |
| POST | /crm/:id/draft/send | lead:manage | owner, sales |
| GET | /leads | — | owner, sales, engineer |
| POST | /leads | lead:create | owner, sales |
| GET | /leads/:id | — | owner, sales, engineer |
| POST | /leads/:id/qualify | lead:manage | owner, sales |
| POST | /leads/:id/lost | lead:manage | owner, sales |
| POST | /leads/:id/survey | survey:create | owner, sales, engineer |
| POST | /surveys/:id/approve | survey:approve | owner, sales, engineer |
| POST | /leads/:id/convert | lead:manage | owner, sales |
| GET | /projects | — | semua role |
| GET | /projects/:id | — | semua role |
| POST | /projects/:id/complete | project:manage | owner, sales, engineer, supervisor |
| POST | /projects/:id/work-mode | project:manage | owner, sales, engineer, supervisor |
| POST | /projects/:id/bom/generate | bom:generate | owner, engineer |
| POST | /projects/:id/bom/lines | bom:generate | owner, engineer |
| POST | /bom-lines/:id/delete | bom:generate | owner, engineer |
| POST | /projects/:id/bom/approve | bom:approve | owner, engineer |
| GET | /projects/:id/estimates/new | estimate:create | owner, estimator |
| POST | /projects/:id/estimates | estimate:create | owner, estimator |
| GET | /estimates/:id | — | owner, finance, akuntan, estimator |
| POST | /estimates/:id/quote | quote:create | owner, estimator |
| POST | /estimates/:id/reject | estimate:create | owner, estimator |
| GET | /quotes | — | owner, finance, akuntan, sales, estimator |
| GET | /quotes/:id | — | owner, finance, akuntan, sales, estimator |
| GET | /quotes/:id/print | — | owner, finance, akuntan, sales, estimator |
| POST | /quotes/:id/approve | quote:approve | owner |
| POST | /quotes/:id/reject | quote:approve | owner |
| POST | /quotes/:id/send | quote:send | owner, sales |
| POST | /quotes/:id/accept | quote:send | owner, sales |
| POST | /projects/:id/contract | contract:activate | owner, finance |
| POST | /projects/:id/invoices | invoice:create | owner, finance |
| GET | /procurement/pr | — | owner, purchasing |
| POST | /procurement/pr/agent | pr:create | owner, purchasing |
| GET | /procurement/pr/:id | — | owner, purchasing |
| POST | /procurement/pr/:id/approve | pr:approve | owner |
| POST | /procurement/pr/:id/reject | pr:approve | owner |
| POST | /projects/:id/pr | pr:create | owner, purchasing |
| GET | /procurement/po | — | owner, finance, akuntan, purchasing, gudang |
| POST | /procurement/po | po:create | owner, purchasing |
| GET | /procurement/po/:id | — | owner, finance, akuntan, purchasing, gudang |
| GET | /procurement/po/:id/print | — | owner, finance, akuntan, purchasing, gudang |
| POST | /procurement/po/:id/approve | po:approve | owner |
| POST | /procurement/po/:id/send | po:send | owner, purchasing |
| GET | /procurement/gr | — | owner, finance, akuntan, purchasing, gudang |
| GET | /procurement/gr/new | gr:create | owner, purchasing, gudang |
| POST | /procurement/gr | gr:create | owner, purchasing, gudang |
| GET | /procurement/gr/:id | — | owner, finance, akuntan, purchasing, gudang |
| POST | /procurement/gr/:id/post | gr:post | owner, gudang |
| GET | /procurement/supplier-invoices | — | owner, finance, akuntan, purchasing |
| GET | /procurement/supplier-invoices/new | si:create | owner, finance, purchasing |
| POST | /procurement/supplier-invoices | si:create | owner, finance, purchasing |
| GET | /procurement/supplier-invoices/:id | — | owner, finance, akuntan, purchasing |
| POST | /procurement/supplier-invoices/:id/match | si:match | owner, finance, akuntan |
| POST | /procurement/supplier-invoices/:id/approve | si:approve | owner, finance |
| POST | /procurement/supplier-invoices/:id/pay | ap:pay | owner, finance |
| GET | /inventory | — | owner, finance, akuntan, estimator, engineer, purchasing, gudang, supervisor |
| POST | /inventory/adjust | stock:manage | owner, gudang |
| GET | /inventory/moves | — | owner, finance, akuntan, estimator, engineer, purchasing, gudang, supervisor |
| GET | /work-orders | — | owner, engineer, gudang, supervisor, qc |
| POST | /projects/:id/work-orders | wo:manage | owner, engineer, supervisor |
| GET | /work-orders/:id | — | owner, engineer, gudang, supervisor, qc |
| POST | /work-orders/:id/release | wo:manage | owner, engineer, supervisor |
| POST | /work-orders/:id/steps/:stepId | [ 'production:report', 'wo:manage' ] | owner, engineer, supervisor |
| POST | /work-orders/:id/materials | [ 'production:report', 'wo:manage', 'stock:manage' ] | owner, engineer, gudang, supervisor |
| POST | /work-orders/:id/labor | [ 'production:report', 'wo:manage' ] | owner, engineer, supervisor |
| POST | /work-orders/:id/production-report | production:report | owner, supervisor |
| POST | /work-orders/:id/complete | wo:manage | owner, engineer, supervisor |
| GET | /qc | — | owner, engineer, supervisor, qc |
| GET | /qc/ncr | — | owner, engineer, supervisor, qc |
| POST | /qc/ncr/:id/start | qc:manage | owner, qc |
| POST | /qc/ncr/:id/close | qc:manage | owner, qc |
| GET | /qc/ncr/:id | — | owner, engineer, supervisor, qc |
| GET | /qc/:id | — | owner, engineer, supervisor, qc |
| POST | /projects/:id/inspections | qc:manage | owner, qc |
| POST | /qc/:id/result | qc:manage | owner, qc |
| POST | /qc/:id/ncr | qc:manage | owner, qc |
| GET | /site-reports | — | owner, sales, engineer, supervisor, qc |
| POST | /projects/:id/site-reports | site:manage | owner, supervisor |
| POST | /projects/:id/punch | bast:manage | owner, supervisor |
| POST | /punch/:id/close | bast:manage | owner, supervisor |
| GET | /bast | — | owner, finance, sales, supervisor, qc |
| POST | /projects/:id/bast | bast:manage | owner, supervisor |
| GET | /bast/:id | — | owner, finance, sales, supervisor, qc |
| GET | /bast/:id/print | — | owner, finance, sales, supervisor, qc |
| POST | /bast/:id/sign | bast:manage | owner, supervisor |
| POST | /projects/:id/material-issue | [ 'stock:manage', 'production:report' ] | owner, gudang, supervisor |
| POST | /projects/:id/costs | cost:create | owner, finance, supervisor |
| GET | /invoices | — | owner, finance, akuntan, sales |
| GET | /invoices/:id | — | owner, finance, akuntan, sales |
| GET | /invoices/:id/print | — | owner, finance, akuntan, sales |
| POST | /invoices/:id/issue | invoice:manage | owner, finance |
| POST | /invoices/:id/send-email | invoice:manage | owner, finance |
| POST | /invoices/:id/payments | payment:record | owner, finance |
| POST | /invoices/:id/collection | collection:manage | owner, finance, sales |
| GET | /finance/ar | — | owner, finance, akuntan, sales |
| GET | /finance/ap | — | owner, finance, akuntan |
| GET | /finance/payments | — | owner, finance, akuntan |
| GET | /finance/supplier-payments | — | owner, finance, akuntan |
| GET | /accounting/journals | — | owner, finance, akuntan |
| GET | /accounting/journals/new | journal:create | owner, akuntan |
| POST | /accounting/journals | journal:create | owner, akuntan |
| GET | /accounting/trial-balance | report:view | owner, finance, akuntan |
| GET | /accounting/income-statement | report:view | owner, finance, akuntan |
| GET | /accounting/cashflow | report:view | owner, finance, akuntan |
| GET | /accounting/periods | period:close | owner, akuntan |
| POST | /accounting/periods/close | period:close | owner, akuntan |
| POST | /accounting/periods/reopen | period:close | owner, akuntan |
| GET | /reports/projects | report:view | owner, finance, akuntan |
| GET | /reports/digest | report:view | owner, finance, akuntan |
| POST | /reports/digest/send | report:view | owner, finance, akuntan |
| POST | /webhooks/evolution/:secret | — | publik |
| POST | /webhooks/waha/:secret | — | publik |
| GET | /whatsapp/drafts | wa:inbox | owner, finance, sales |
| POST | /whatsapp/drafts/:id/approve | wa:inbox | owner, finance, sales |
| POST | /whatsapp/drafts/:id/reject | wa:inbox | owner, finance, sales |
| GET | /whatsapp/drafts/:id | wa:inbox | owner, finance, sales |
| GET | /whatsapp/kontak | wa:inbox | owner, finance, sales |
| POST | /whatsapp/kontak | wa:manage | owner |
| GET | /whatsapp/kontak/:id | wa:manage | owner |
| POST | /whatsapp/kontak/:id | wa:manage | owner |
| GET | /whatsapp/laporan | wa:manage | owner |
| GET | /whatsapp/laporan/pratinjau | wa:manage | owner |
| POST | /whatsapp/laporan/:id | wa:manage | owner |
| POST | /whatsapp/laporan/:id/run | wa:manage | owner |
| GET | /whatsapp/gateway | wa:manage | owner |
| GET | /whatsapp/gateway/qr | wa:manage | owner |
| POST | /whatsapp/gateway/test | wa:manage | owner |
| GET | /whatsapp | wa:inbox | owner, finance, sales |
| GET | /whatsapp/:id | wa:inbox | owner, finance, sales |
| POST | /whatsapp/:id/reply | wa:inbox | owner, finance, sales |
| POST | /whatsapp/:id/send-suggestion | wa:inbox | owner, finance, sales |
| POST | /whatsapp/:id/status | wa:inbox | owner, finance, sales |
| POST | /whatsapp/:id/assign | wa:inbox | owner, finance, sales |
| POST | /whatsapp/:id/toggle-ai | wa:manage | owner |
