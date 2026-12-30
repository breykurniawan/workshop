# API internal

Semua endpoint membutuhkan Authorization Bearer dengan token acak 32–128 karakter alfanumerik, garis bawah atau tanda hubung. Token kosong menolak semua akses. Gunakan hanya dari backend lokal tepercaya. Jangan kirim token ke browser. Setiap respons membawa X-Request-ID.

- GET /health/live memeriksa proses. GET /health/ready memeriksa AI_ENABLED dan keberadaan ID pada /v1/models. Gunakan chat sintetis untuk menguji inference.
- POST /v1/chat menerima application/json `{"message":"Buat draf pertanyaan ukuran pagar."}`. Batas 1500 karakter dan body 8192 byte. Tolak field tambahan. Respons needs_review memuat answer sebagai teks tidak tepercaya, model_version berupa alias, request_id, completion_tokens bila tersedia, sources dan proposed_actions kosong.
- 401 untuk autentikasi gagal, 413/415/422 untuk input, 429 saat sibuk atau melebihi 20 chat per menit per proses, 503 saat nonaktif, timeout atau respons model tidak sesuai. Gunakan alur manual ketika gagal.
- Tidak ada sesi pengguna, memori percakapan, akses database, tool atau pengiriman. Hanya input sintetis sampai integrasi identitas dan scope ERP diuji di staging. Jangan render jawaban sebagai HTML.

Parameter chat opsional temperature 0–1 dan max_tokens 32–512. Default 0 dan 256. Browser Playground memakai backend ERP dan membatasi pesan ke 1200 karakter untuk menyisakan ruang instruksi. Hanya satu alias runtime yang aktif.
