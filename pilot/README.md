# Pilot — AI Business Management System (Bengkel Las & Konstruksi Baja)

Repo implementasi pilot untuk blueprint v0.3 (`09_ai_agents_and_skills.md`) dan simulasi (`simulasi/index.html`).

**Stack:** TypeScript / Node.js, PostgreSQL, Zod (validasi), Vitest (uji), pg (ORM minimal)

**Arsitektur:** Server-side rendered (tidak perlu Next.js install) menggunakan `http` native, sesi server-side, RBAC berbasis permission, engine deterministik untuk semua perhitungan uang.

---

## Struktur

```
pilot/
├── README.md
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── .env.example
├── schema/
│   ├── 001_init.sql         # skema PostgreSQL awal (roles, users, 11 tabel)
│   └── 002_system.sql       # migrasi tambahan (sessions, surveys, projects, quotes, invoices, indexes)
├── src/
│   ├── engine/
│   │   ├── pricing.ts       # engine deterministik: HPP, margin, PPN, DPP
│   │   ├── pricing.test.ts  # uji engine (angka sesuai simulasi)
│   │   └── billing.ts       # engine invoice: computeInvoiceAmount, addDays, isOverdue
│   │   └── billing.test.ts  # uji invoice arithmetic
│   ├── agents/
│   │   ├── intake.ts        # AG-01 Intake Agent (draft lead dari WhatsApp/form)
│   │   ├── intake.test.ts
│   │   ├── survey.ts        # AG-02 Survey Agent (laporan lapangan)
│   │   ├── survey.test.ts
│   │   ├── engineering.ts   # AG-03 Engineering Agent (draft BOM + routing)
│   │   ├── engineering.test.ts
│   │   ├── estimating.ts    # AG-04 Estimating Agent (draft quote dari HPP + margin)
│   │   ├── estimating.test.ts
│   │   ├── contract.ts      # AG-05 Contract Agent (draft kontrak dari quote approved)
│   │   └── contract.test.ts
│   ├── lib/
│   │   ├── db.ts            # koneksi PostgreSQL (pg) + query helper
│   │   ├── password.ts      # scrypt hash/verify untuk login
│   │   └── audit.ts         # catatan audit append-only
│   └── types/
│       └── index.ts         # tipe bersama (SessionUser, InvoiceAmountInput, dll)
├── src/server/
│   ├── app.ts               # semua route + handler, server entry
│   ├── auth.ts              # login/logout/session/RBAC
│   │   └── role-permission matrix
│   ├── http.ts              # helpers: rupiah, format tanggal, flash
│   ├── pages.ts             # HTML rendering: layout, sidebar, halaman-lengkap
│   ├── ui.ts                # komponen UI: badges, callouts, form elements
│   └── index.ts             # createServer + static serving
├── public/
│   ├── app.css              # tema hangat, sidebar responsif
│   └── app.js               # double-submit guard, flash timeout
└── scripts/
    └── seed.ts              # seed 10 users (semua role), 3 customers, 3 suppliers, 9 items
```

---

## Fitur Utama

### 1. Workflow Lengkap (1–8)
- **Inquiry → Lead** (draft dari WhatsApp/form)
- **Qualify** (validasi lead)
- **Survey** (laporan lapangan → approved human)
- **BOM Generation** (AG-03: daftar bahan + routing produksi, status draft → approved)
- **Estimate/Quote** (AG-04: HPP + margin → quote pending_approval)
- **Owner Approval** (hanya Owner yang bisa approve quote, red line harga/diskon)
- **Sales Send & Accept** (sales mengirim quote, pelanggan menerima/accept)
- **Contract Activation** (finance merekat kontrak, project menjadi active)
- **Invoice DP** (finance membuat invoice DP, cek cumulative DPP ≤ DPP kontrak, kirim → bayar)

### 2. RBAC & Pisahan Tugas
- **sales**: lead:create/manage, survey:create/approve, quote:send, master:manage
- **estimator**: quote:create
- **engineer**: survey approve, bom:generate/approve
- **finance**: contract:activate, invoice:create/manage, audit:view
- **akuntan**: audit:view
- **purchasing**: master:manage
- **owner**: quote:approve + semua action; *separation of duties: creator cannot approve own quote*

### 3. Engine Deterministik (Semua uang dihitung di sini, bukan LLM)
- `computeInvoiceAmount({dpp, percent, ppnRate?})` → subtotal, ppn, total
- `addDays(date, days)` → tanggal jatuh tempo
- `isOverdue(dueDate, status, today)` → cek terlambat
- Semua perhitungan dibulatkan ke ribuan sesuai simulasi

### 4. Audit Trail Append-only
Setiap perubahan disimpan di `audit_log` dengan: `agent_run_id`, `skill_version`, `citations`, `approver`, `entityType`, `entityId`, `newValues`.

### 5. Operasi Manual/Turun-tempos
Jika sistem mati, data bisa diakses langsung via PostgreSQL. Human tetap pemegang otorisasi akhir (harga, kontrak, pembayaran).

---

## Akun Demo

| Username | Role | Password |
|----------|------|----------|
| `andi.owner` | Owner (semua izin) | `pilot123` |
| `budi.sales` | Sales | `pilot123` |
| `siti.estimator` | Estimator | `pilot123` |
| `bambang.engineer` | Engineer | `pilot123` |
| `dewi.finance` | Finance | `pilot123` |
| `rina.akuntan` | Akuntan | `pilot123` |
| `joko.purchasing` | Purchasing | `pilot123` |
| `agus.gudang` | Gudang/Supplier | `pilot123` |
| `hendra.supervisor` | Supervisor | `pilot123` |
| `sari.qc` | QC Inspector | `pilot123` |

---

## Instalasi & Menjalankan

### Persyaratan
- PostgreSQL sudah running lokal (port 5432)
- Node.js 22+ (untuk tsx)

### Langkah-langkah

```bash
# 1. Salin .env dan isi DATABASE_URL
cp .env.example .env

# 2. Buat database dan jalankan migrasi
# .env: DATABASE_URL="postgresql://pilot:pilot@localhost:5432/bengkel_pilot"
export DATABASE_URL="postgresql://pilot:pilot@localhost:5432/bengkel_pilot"
psql "$DATABASE_URL" -f schema/001_init.sql   # skema awal
psql "$DATABASE_URL" -f schema/002_system.sql  # migrasi sistem (sessions, surveys, projects, quotes, invoices)

# 3. Seed data (10 users, 3 customers, 3 suppliers, 9 items)
npm run db:seed   # tsx scripts/seed.ts

# 4. Install dependensi ( hanya sekali )
npm install

# 5. Jalankan typecheck & uji
npm run typecheck   # tsc --noEmit
npm test           # vitest run — 36 test lulus

# 6. Jalankan server
npm run start      # tsx src/server/index.ts
# atau untuk development:
npm run dev        # tsx watch src/server/index.ts
```

Server akan berjalan di `http://127.0.0.1:3000` (atur dengan env `HOST` dan `PORT`).

---

## Alur End-to-End (Simulasi Langkah 1–8)

1. **Login** sebagai `budi.sales` di `http://127.0.0.1:3000/login`
2. **Create Lead** dari WhatsApp: kontak person + no telp + teks inquiry
3. **Qualify Lead** → status berubah menjadi `qualified`
4. **Create Survey** (AG-02): structure_type, dimensions (lebar, panjang, tinggi), notes
5. **Approve Survey** (human gate, sales/owner)
6. **Convert Lead to Project** → project dibuat dengan nama dari inquiry text, status `draft`
7. **Generate BOM** (AG-03): 4 bahan (spandek, baja WF, pelat tapak, angkur) otomatis, status `draft` → di-approve oleh engineer
8. **Create Estimate/Quote** (AG-04): HPP, margin_percent, validity_days, exclusions
9. **Owner Approves Quote** → status berubah `approved` (red line: harga & diskon)
10. **Sales Send & Accept Quote** → status `accepted`, dicatat `accepted_at`
11. **Finance Create Contract** → project status jadi `active`, kontrak dicatat
12. **Finance Create Invoice DP** (30% dari DPP): `invoice_type=dp`, `percent=30`, `due_days=7`
    - Sistem menghitung: subtotal = round(223989000 × 30/100) = 67196700, PPN = round(67196700 × 11/100) = 7391637, Total = 74588337
    - Cek cumulative DPP ≤ DPP kontrak
13. **Send Invoice** → status `sent`, `sent_at` dicatat
14. **Pay Invoice** → status `paid`, `paid_amount` dicatat, `paid_at` dicatat
15. **Verify Audit Log** → semua langkah tercatat dengan `agent_run_id`, `skill_version`, `approver`

---

## Catatan Keamanan

- Password semua akun demo: `pilot123` (digunakan scrypt hash di `src/lib/password.ts`)
- Cookie `las_sid` memiliki `HttpOnly`, `SameSite=Lax`
- RBAC diimplementasi di server: client tidak bisa memanggil endpoint yang tidak diizinkan
- Setiap transaksi uang (invoice, contract) melalui engine deterministik, tidak melalui LLM
- Audit log mencatat semua perubahan dengan identitas actor (human/agent)

---

## Skrip Tersedia (package.json)

```json
{
  "scripts": {
    "dev": "tsx watch src/server/index.ts",
    "start": "tsx src/server/index.ts",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "db:setup": "psql \"$DATABASE_URL\" -f schema/001_init.sql",
    "db:migrate": "psql \"$DATABASE_URL\" -f schema/001_init.sql && psql \"$DATABASE_URL\" -f schema/002_system.sql",
    "db:seed": "tsx scripts/seed.ts",
    "db:reset": "psql \"$DATABASE_URL\" -c \"DROP SCHEMA public CASCADE; CREATE SCHEMA public;\" && npm run db:migrate && npm run db:seed"
  }
}
```