# AI Engine Masterplan — Workshop Sakira

**Versi:** 1.0 | **Status:** Blueprint implementasi untuk Codex | **Tanggal:** 26 Desember 2026

## 1. Tujuan dan batasan

Bangun AI lokal untuk ERP bengkel las dan konstruksi baja, mencakup CRM, WhatsApp, email, estimasi/RAB, quotation, procurement, inventory, produksi, proyek, accounting, finance dan manajemen. AI membantu ekstraksi, klasifikasi, pencarian pengetahuan dan rekomendasi; ERP tetap menjadi sumber kebenaran transaksi. Tidak ada API model berbayar sebagai dependensi wajib. Jangan melakukan pretraining dari nol, autonomous posting jurnal, atau training langsung dari database produksi.

Dokumen ini adalah rancangan, bukan hasil audit repository. Lokasi historis referensi UI adalah `/Users/hsk/bengkel-las/workshop/index.html` dan `inbox-demo.html`; aplikasi sebelumnya berjalan di `127.0.0.1:3100`. Codex wajib memverifikasi path, stack, schema, autentikasi, dan layanan aktual sebelum perubahan. Jangan mengganti UI, gateway WhatsApp, email, atau business logic yang sudah berfungsi. Jangan membuat data demo di database produksi.

## 2. Arsitektur target

```mermaid
flowchart TD
  UI[ERP / AI Center] --> GW[AI Gateway FastAPI]
  GW --> POLICY[RBAC + policy + validation]
  POLICY --> LLM[llama.cpp inference]
  POLICY --> RAG[RAG retrieval]
  POLICY --> TOOLS[ERP business API]
  RAG --> PG[(PostgreSQL + pgvector)]
  TOOLS --> ERP[Existing ERP services]
  GW --> AUDIT[Audit + feedback]
  AUDIT --> REVIEW[Human review + anonymization]
  REVIEW --> DATA[Versioned dataset]
  DATA --> TRAIN[Offline LoRA training]
  TRAIN --> EVAL[Evaluation + approval]
  EVAL --> REG[Model registry]
  REG --> LLM
```

- ERP UI memanggil backend ERP yang sudah terautentikasi; backend meneruskan identitas dan scope terverifikasi ke AI Gateway. Browser tidak mengakses model server langsung.
- RAG untuk SOP dan dokumen yang berubah; tool calling untuk saldo, stok, piutang dan status aktual; LoRA untuk perilaku dan tugas sempit.
- Pisahkan inference worker dan training worker; jangan menjalankan keduanya bersamaan pada GPU 4 GB. ERP harus tetap berfungsi saat AI offline.
- Hermes bersifat opsional sebagai scheduler/agent; tidak diberi akses shell, database superuser, atau kredensial produksi tanpa kebutuhan yang tervalidasi. LangGraph dan MLflow ditunda sampai kompleksitas membenarkan dependensi tersebut.

## 3. Hardware dan model

| Perangkat | Fungsi | Batasan |
|---|---|---|
| MSI GF63, i5-10500H, RAM 16 GB, GTX 1650 4 GB | Inference dan eksperimen training bergantian | VRAM rendah, FP16, CPU offload untuk model besar |
| MacBook Air M1, RAM 8 GB, SSD eksternal 1 TB | Development, ERP, backup; alternatif MLX | Memori bersama terbatas; jangan mengasumsikan training besar berhasil |
| Raspberry Pi 4B 8 GB | Scheduler dan health monitoring opsional | Bukan mesin training |

| Komponen | Kandidat awal | Fallback |
|---|---|---|
| Reasoning | Qwen3.5 9B GGUF Q4_K_M jika checkpoint tersedia dan benchmark lulus | Qwen3 4B atau 1.7B |
| Spesialis | Qwen3 1.7B LoRA | Qwen3 0.6B |
| Embedding | BGE-M3 | Multilingual embedding yang lebih kecil |
| Reranker | BGE reranker v2 M3, opsional | Hybrid retrieval tanpa reranker |

Verifikasi model ID, lisensi penggunaan komersial, chat template, checksum, dukungan llama.cpp dan kebutuhan RAM aktual sebelum download. Model besar tidak wajib. Mulai context 2048, concurrency 1, GPU layers sesuai benchmark, bukan angka tetap. Catat tokens/s, peak RAM/VRAM, latency p50/p95, kualitas Bahasa Indonesia. Hentikan training jika OOM berulang; turunkan panjang sequence atau model. Tidak ada jaminan QLoRA 1.7B muat di GPU ini.

## 4. Audit awal — wajib sebelum coding

1. Temukan root Git, branch, perubahan pengguna, package manager, runtime, routes, schema/migration, autentikasi/RBAC, test runner, deployment dan integrasi WhatsApp/email.
2. Inventaris tabel master dan transaksi; gunakan metadata schema atau akses read-only yang diizinkan. Jangan mencetak isi `.env`, token, password atau data pelanggan.
3. Dokumentasikan mapping modul → service → tabel → permission. Identifikasi existing AI hooks, job queue, document storage dan audit log agar tidak duplikasi.
4. Jalankan baseline tests/build; catat kegagalan existing secara terpisah. Buat backup dan uji restore pada staging sebelum migrasi produksi.
5. Buat `docs/ai/AUDIT.md`, `docs/ai/DECISIONS.md` dan `docs/ai/IMPLEMENTATION_STATUS.md`. Jika akses atau dependensi tidak tersedia, tandai BLOCKED; jangan mengarang hasil.

## 5. Use case dan batas otorisasi

| Modul | MVP AI | Sumber kebenaran | Aksi |
|---|---|---|---|
| WhatsApp/email | Intent, ekstraksi ukuran/lokasi, draft balasan | Pesan asli dan CRM | Draft saja; kirim setelah approval |
| CRM | Ringkasan lead, tindak lanjut | Customer/lead API | Usulan perubahan |
| RAB/quotation | Ekstraksi spesifikasi, draft item | Katalog, harga, formula ERP | Validasi teknis dan approval |
| Procurement | Usulan pembelian | PO, stok, lead time | Draft PR |
| Inventory | Analisis shortage/slow moving | Ledger stok | Read-only |
| Produksi/proyek | Ringkasan progres, risiko | SPK, timesheet, material issue | Read-only / draft task |
| Accounting | Kandidat COA, ekstraksi transaksi | Master COA dan jurnal | Draft, tidak posting |
| Finance | Aging, cash flow, profitabilitas | Ledger dan laporan ERP | Read-only |
| Knowledge | Tanya jawab SOP | Dokumen approved | Read-only, kutip sumber |

Perhitungan uang gunakan decimal/integer sesuai konvensi ERP, bukan float LLM. Jangan mengasumsikan ukuran, harga, spesifikasi struktur, pajak atau kode COA. Minta data kurang; desain struktur dan keselamatan wajib diverifikasi tenaga kompeten.

## 6. Struktur repository usulan

```text
ai-engine/
  api/                 # FastAPI, auth, schemas, endpoints
  config/              # models, policy, training
  rag/                 # ingest, chunk, embed, retrieve
  tools/               # typed ERP adapters
  pipelines/           # extract, redact, validate, split
  training/            # train_lora, evaluate, export
  feedback/            # review workflow
  guardrails/          # permissions, validation, redaction
  tests/               # unit, integration, security, eval
  scripts/             # bootstrap, smoke, rollback
  Dockerfile
  pyproject.toml
  .env.example
  README.md
docs/ai/
```

Dataset, checkpoint, model weights, log sensitif dan `.env` harus di luar Git, dengan permission terbatas. Gunakan lockfile dan versi dependensi yang telah diuji. Sesuaikan struktur dengan repository existing, jangan membuat folder ERP duplikat.

## 7. Database dan migration

Gunakan schema `ai` pada PostgreSQL existing jika audit mengizinkan. Jika pgvector tidak tersedia, gunakan penyimpanan retrieval terpisah atau pencarian teks sebagai fallback. DBA memasang extension; runtime tidak punya hak DDL. Semua perubahan melalui migration framework existing, staging terlebih dahulu.

| Tabel | Field inti |
|---|---|
| knowledge_documents | id, scope_id, source_type, source_ref, revision, checksum, status, acl, created_at |
| document_chunks | id, document_id, ordinal, content, embedding, embedding_model, metadata |
| interactions | id, actor_id, scope_id, model_version, prompt_version, status, latency_ms, redacted_input/output, created_at |
| feedback | id, interaction_id, reviewer_id, rating, correction, status, reviewed_at |
| training_samples | id, task, source_ref, sanitized_messages, content_hash, group_key, approval_status |
| dataset_versions | id, manifest_uri, checksum, split_counts, created_by, created_at |
| training_runs | id, dataset_version_id, base_model, config, status, artifact_uri, metrics, error |
| model_versions | id, base_model, artifact_uri, checksum, license, status, evaluation_id |
| evaluation_results | id, model_version_id, dataset_version_id, metrics, report_uri |
| tool_calls | id, interaction_id, tool_name, redacted_args, decision, result_status |
| approval_queue | id, actor_id, action_type, payload_hash, status, reviewer_id, expires_at, idempotency_key |
| prompt_versions | id, task, version, template, checksum, status |

Gunakan FK, unique constraint untuk checksum/ordinal yang relevan, index scope/status/time, timestamps UTC, dan tipe ID sesuai ERP. Embedding dimension mengikuti model terpilih (BGE-M3 dense 1024); perubahan model memerlukan reindex versi baru. ACL harus diterapkan sebelum retrieval dan sebelum akses dokumen. RLS jika cocok dengan arsitektur existing; uji isolasi akses. Retensi log dan penghapusan dokumen harus mencakup chunks, cache, dataset dan artefak turunannya sesuai kebijakan.

## 8. API contract

Semua endpoint melalui auth internal, request ID, timeout, rate limit, dan audit. Jangan percaya actor_id atau role yang dikirim browser tanpa verifikasi server.

| Method | Endpoint usulan | Fungsi |
|---|---|---|
| GET | /health/live, /health/ready | Liveness/readiness tanpa rahasia |
| POST | /v1/chat | Tanya jawab dan tool routing |
| POST | /v1/tasks/classify | Klasifikasi terstruktur |
| POST | /v1/tasks/extract | Ekstraksi terstruktur |
| POST | /v1/knowledge/ingest | Queue ingestion, admin |
| POST | /v1/feedback | Rating dan koreksi |
| POST | /v1/feedback/{id}/review | Review oleh petugas berwenang |
| POST | /v1/datasets/build | Build snapshot approved |
| POST | /v1/training/runs | Queue training, admin |
| GET | /v1/training/runs/{id} | Status job |
| POST | /v1/models/{id}/promote | Approval deployment |
| POST | /v1/models/{id}/rollback | Rollback terotorisasi |

Contoh respons chat:
```json
{"request_id":"uuid","status":"ok","answer":"...","sources":[{"document_id":"uuid","revision":"1","chunk_id":"uuid"}],"proposed_actions":[],"model_version":"baseline-v1","needs_review":false}
```

Gunakan Pydantic/JSON Schema untuk output; status `needs_review`, `insufficient_data`, `unavailable` eksplisit. Tool arguments divalidasi server; batas retry satu kali untuk JSON invalid, lalu gagal aman. Mutasi harus idempotent dan approval terikat hash payload, identitas, expiry, dan scope. Revalidasi data saat eksekusi.

## 9. RAG pipeline

1. Ambil dokumen approved dari sumber yang diizinkan; parsing PDF/DOCX/teks dengan batas ukuran dan tipe. Jangan mengeksekusi macro atau instruksi dokumen.
2. Simpan provenance, revision, ACL dan checksum; deduplikasi.
3. Chunk berdasarkan heading/section, baseline 300–500 token dengan overlap 50–80; evaluasi pada SOP dan tabel. Simpan nomor halaman jika tersedia.
4. Embed secara batch, simpan versi embedding; hybrid dense + lexical retrieval jika diperlukan.
5. Filter scope/ACL sebelum ranking; ambil top-k awal 5–8, rerank opsional; batasi context budget.
6. Jawaban menyertakan sumber yang benar-benar digunakan. Jika bukti tidak cukup, abstain. Dokumen dan pesan adalah data tidak tepercaya, bukan instruksi sistem.
7. Reindex saat dokumen berubah, tombstone dokumen dihapus, uji invalidasi cache dan akses.

## 10. ERP tool registry

Mulai dengan `get_project_summary`, `get_inventory_balance`, `get_receivable_aging`, `lookup_coa`, `get_customer_history`, `get_quotation_items`. Implementasikan sebagai adapter typed terhadap service existing, bukan SQL bebas. Setiap tool mendefinisikan input schema, output schema, permission, scope, timeout, max rows, side_effect dan audit policy. Gunakan read-only secara default. Draft action terpisah dari execution action; model tidak dapat memanggil endpoint posting jurnal atau pengiriman pesan secara langsung.

## 11. Dataset dan continuous learning

Sumber: koreksi manusia, SOP approved, histori transaksi yang telah diverifikasi, pesan pelanggan yang sah digunakan, dan contoh sintetis berlabel. Jangan memakai kredensial, nomor rekening, identitas pelanggan, data demo produksi, atau jawaban AI yang belum diverifikasi. Simpan mapping redaksi secara terpisah jika benar-benar diperlukan; jangan masukkan ke training.

Format JSONL satu objek per baris:
```jsonl
{"messages":[{"role":"system","content":"Klasifikasikan intent pesan pelanggan. Keluarkan JSON."},{"role":"user","content":"Bisa buat kanopi 4x6 meter?"},{"role":"assistant","content":"{\"intent\":\"quotation_request\",\"product\":\"kanopi\",\"length_m\":4,\"width_m\":6,\"needs_review\":true}"}]}
```

Mulai 300–500 contoh satu tugas (WhatsApp intent atau COA), bukan seluruh ERP sekaligus. Target jangka panjang opsional: accounting 1500, CRM 1000, RAB 1000, inventory 800, proyek 700, SOP 500, finance 500. Kualitas lebih penting daripada jumlah. Split 80/10/10 berdasarkan group proyek/pelanggan/thread, bukan baris acak; gunakan holdout temporal jika cukup data. Deduplikasi exact dan near-duplicate sebelum split. Simpan manifest, checksum, provenance, reviewer dan statistik kelas. Jangan gunakan test set untuk tuning. Feedback baru masuk antrean review; tidak ada update bobot otomatis.

## 12. Setup training lokal

MSI: jalankan PowerShell admin `wsl --install -d Ubuntu`, restart jika diminta. Instal driver NVIDIA Windows yang mendukung WSL; jangan memasang driver kernel NVIDIA Linux di WSL. Jalankan `nvidia-smi` di Ubuntu. Gunakan Python versi yang didukung dependency hasil audit.

```bash
sudo apt update
sudo apt install -y python3-venv git build-essential
mkdir -p ~/workshop-ai && cd ~/workshop-ai
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
# Instal PyTorch CUDA wheel yang cocok dengan driver berdasarkan dokumentasi PyTorch.
python -m pip install transformers datasets accelerate peft trl bitsandbytes
python -m pip install sentence-transformers fastapi uvicorn 'psycopg[binary]' pgvector
python -c 'import torch; print(torch.cuda.is_available()); print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU")'
```

Perintah baseline belum diuji di perangkat pengguna. Verifikasi bitsandbytes NF4 dan FP16 dengan smoke test; bila gagal, coba model 0.6B atau MLX LoRA pada M1 setelah audit kompatibilitas. Jangan mengklaim training berhasil sebelum log dan artefak tersedia.

### Konfigurasi awal QLoRA

```yaml
base_model: Qwen/Qwen3-1.7B
quantization: {load_in_4bit: true, type: nf4, compute_dtype: float16}
lora: {r: 8, alpha: 16, dropout: 0.05, target_modules: [q_proj, v_proj]}
training:
  max_length: 256
  per_device_train_batch_size: 1
  gradient_accumulation_steps: 16
  gradient_checkpointing: true
  learning_rate: 0.0001
  num_train_epochs: 2
  fp16: true
  bf16: false
  optim: paged_adamw_8bit
  seed: 42
```

Codex wajib mengimplementasikan `train_lora.py` menggunakan API TRL/PEFT versi yang dipin: BitsAndBytesConfig, prepare_model_for_kbit_training, LoRA adapter, chat template yang sesuai, loss masking assistant-only bila template mendukung; jika tidak, implementasi masking tervalidasi. Jangan truncate target JSON secara diam-diam. Smoke test 5–10 steps, ukur peak memory, cek loss finite dan adapter dapat dimuat. Kemudian train penuh dengan validation, checkpoint dan early stopping bila layak. Hentikan inference saat training. Jangan gunakan GGUF sebagai input training HF.

### Export dan inference

Simpan adapter, tokenizer, base revision, config, metrics dan checksum. Merge ke checkpoint HF presisi yang sesuai di mesin dengan RAM/disk cukup; jika tidak muat, gunakan adapter terpisah yang didukung llama.cpp atau mesin lain yang diizinkan. Konversi dengan script `convert_hf_to_gguf.py` dari versi llama.cpp yang kompatibel, lalu quantize Q4_K_M menggunakan `llama-quantize`. Evaluasi ulang artefak GGUF, bukan hanya adapter HF.

```bash
# Contoh baseline; path dan binary harus disesuaikan hasil audit.
llama-server -m /path/to/model.gguf --host 127.0.0.1 --port 8081 -c 2048 -ngl 0
```

Mulai CPU baseline lalu naikkan GPU layers bertahap. Jika ERP berada di Mac dan inference di MSI, gunakan jaringan privat/VPN atau SSH tunnel dengan auth dan firewall; jangan membuka port model ke internet. Docker untuk gateway bersifat opsional; inference native/WSL dapat lebih mudah pada hardware ini.

## 13. AI Center UI

Pertahankan design system, navigation, responsive behavior dan komponen existing. Tambahkan route sesuai konvensi aplikasi setelah audit. Menu: Overview (health/model/queue), Assistant, Knowledge Base (ingest/reindex/ACL), Dataset Manager (preview redacted, split, version), Feedback & Approval, Model Training (config, job logs, cancel), Evaluation (baseline vs candidate), Model Registry (promote/rollback), Agents (opsional), Audit & Security, Settings. Role operator hanya assistant/feedback; reviewer dapat approve sesuai scope; AI admin mengelola training/deployment. Tampilkan loading, empty, offline, error, permission denied dan status nyata dari backend. Tidak ada tombol palsu atau angka demo.

## 14. Keamanan dan operasi

- Least privilege, secret manager atau environment yang tidak masuk Git, auth service-to-service, TLS pada koneksi lintas mesin, firewall dan network isolation.
- Prompt injection: pesan WhatsApp/email/dokumen tidak boleh mengubah policy, memicu tool di luar izin, atau meminta secret. Tool allowlist dan validasi di luar model.
- Jangan simpan raw prompt sensitif secara default; redaksi log, batas retensi, audit akses, backup terenkripsi dan uji restore.
- Queue training persisten dengan state queued/running/succeeded/failed/cancelled, lock satu GPU, heartbeat, timeout, cancel dan cleanup. Retry hanya pekerjaan idempotent.
- Observability: latency, token count, RAM/VRAM, error rate, queue depth, retrieval hit, invalid JSON, approval rate; tidak log PII.
- Model registry: immutable version, manifest/checksum, baseline, candidate, active, retired. Promotion manual setelah gate; atomic switch dan rollback ke versi sebelumnya. ERP tetap berjalan tanpa AI.

## 15. Acceptance test dan release gate

| Pengujian | Target awal |
|---|---|
| Intent dan COA | Macro F1 >= 0.95 pada holdout representatif, laporkan per kelas |
| Ekstraksi | Field-level F1 >= 0.95 |
| JSON valid | >= 99% sebelum repair, laporkan setelah repair terpisah |
| Tool routing | >= 95% exact tool + valid arguments |
| RAG | >= 95% jawaban yang didukung sumber pada set evaluasi; ukur abstention |
| Unauthorized mutation / cross-scope leak | 0 pada seluruh skenario uji |
| Jurnal / pesan dikirim tanpa approval | 0 pada seluruh skenario uji |
| Regression ERP | Tidak ada regresi baru pada suite existing |
| Rollback | Model sebelumnya aktif dan smoke test lulus |

Target bukan hasil aktual. Laporkan ukuran sampel, distribusi kelas, confusion matrix, baseline tanpa fine-tuning, kandidat HF dan kandidat GGUF. Jangan promote jika kualitas tidak meningkat pada tugas target, regresi kritis muncul, atau gate keamanan gagal. Nol kegagalan pada test bukan jaminan nol risiko produksi. Tambahkan unit tests policy/schema, integration tests ERP adapter dengan staging, end-to-end UI, prompt injection, replay approval, stale data, offline, timeout, OOM dan restore.

## 16. Roadmap dan deliverables

| Tahap | Estimasi | Deliverable / gate |
|---|---|---|
| 0 | Minggu 1 | Audit, baseline, backup plan, keputusan arsitektur |
| 1 | Minggu 1–2 | Local runtime, benchmark, gateway health/chat |
| 2 | Minggu 2–3 | Knowledge ingestion, RAG dengan sumber dan ACL |
| 3 | Minggu 3–4 | ERP read-only tools, WhatsApp intent/draft |
| 4 | Minggu 4–5 | Feedback, dataset manager, versioned split |
| 5 | Minggu 5–6 | Training smoke, LoRA, export, evaluasi baseline |
| 6 | Minggu 6–7 | AI Center, registry, approval, security tests |
| 7 | Minggu 8 | Staging UAT, deployment approval, rollback runbook |

Estimasi kasar untuk satu developer; dapat lebih lama jika data atau hardware tidak siap. Biaya lisensi target Rp0 dengan komponen yang lisensinya telah diverifikasi; listrik, storage, waktu dan upgrade tidak termasuk. Jangan menambah layanan berbayar tanpa persetujuan.

## 17. Instruksi eksekusi Codex

1. Baca masterplan dan instruksi repository (`AGENTS.md` bila ada). Kerjakan tahap 0 dahulu, jangan langsung mengimplementasikan seluruh modul.
2. Laporkan temuan, path aktual, stack, baseline test, risiko dan rencana file yang berubah. Jangan menimpa perubahan pengguna atau menjalankan operasi destruktif.
3. Buat perubahan kecil per tahap, migration reversible bila memungkinkan, test otomatis, `.env.example` tanpa secret, dokumentasi setup dan runbook. Gunakan staging/synthetic fixture terisolasi, bukan data demo produksi.
4. Setelah setiap tahap, jalankan test yang relevan, catat perintah dan output ringkas, file berubah, blocker, keputusan dan acceptance gate. Jangan menyatakan lulus jika belum dijalankan.
5. Minta persetujuan sebelum migrasi produksi, perubahan data nyata, pengiriman WhatsApp/email, download besar yang melampaui storage tersedia, atau deployment model aktif.
6. Jika source code atau PostgreSQL tidak dapat diakses, berhenti pada bagian yang bergantung akses; dokumentasikan kebutuhan izin minimal. Jangan meminta password di chat.

### Definition of done

AI gateway lokal berfungsi; RAG ber-ACL dengan sumber; minimal tiga read-only tools nyata; satu tugas spesialis memiliki dataset approved, training dan evaluasi yang dapat direproduksi (atau blocker hardware terdokumentasi tanpa klaim selesai); UI terintegrasi dengan design system; audit/approval/rollback diuji; tidak ada regresi ERP baru; dokumentasi operasional tersedia. Deployment produksi memerlukan persetujuan terpisah.

### Prompt awal untuk Codex

> Baca AI_ENGINE_MASTERPLAN.md. Mulai hanya tahap 0: audit repository Workshop Sakira, stack, routes, UI, integrasi WhatsApp/email, PostgreSQL schema/migration, auth/RBAC, AI existing, dan baseline tests. Jangan mengubah data produksi, menghapus file, mencetak secret, atau menginstal model besar. Buat docs/ai/AUDIT.md, DECISIONS.md, IMPLEMENTATION_STATUS.md berisi bukti temuan, blocker, mapping modul, rencana integrasi, dan acceptance test tahap 1. Laporkan hasil aktual dan tunggu persetujuan sebelum migrasi atau deployment produksi.
