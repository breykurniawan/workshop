# Website — Workshop Sakira

Landing page satu halaman, self-contained (HTML + CSS + JS dalam satu file).
Cukup buka `index.html` di browser — tidak butuh server atau build step.

## Isi

| Bagian | ID | Keterangan |
|---|---|---|
| Hero + panel layanan | `#atas` | Headline, CTA, gambar potongan profil (SVG) dengan dimensi |
| Layanan | `#layanan` | 4 layanan utama dalam format *ledger* bernomor |
| Cara kerja | `#proses` | 4 tahap + deskripsi singkat |
| Mutu & K3 | `#standar` | Blok gelap, 4 prinsip (material, proses, K3, komunikasi) |
| Proyek terbaru | `#proyek` | Tabel 4 proyek terakhir dengan nama lokasi |
| FAQ | `#faq` | Accordion (`<details>`) dengan jawaban yang relevan |
| Kontak | `#kontak` | Kontak langsung + formulir yang membuka WhatsApp dengan pesan terisi |

## Data Workshop Sakira (sudah diganti)

- **Nama usaha**: WORKSHOP SAKIRA (CV. SAtria KIRAna)
- **Alamat workshop**: Jl. Raya Sukahati No.18a, Sukahati, Kec. Cibinong, Kabupaten Bogor, Jawa Barat 16913
- **Nomor WhatsApp**: +62 859-4400-0054
- **Jam kerja**: Senin–Jumat 08.00–17.00 | Sabtu 08.00–15.00 | Minggu tutup
- **Layanan**: Kanopi Alderon & Membran, Pagar Besi, Tangga & Railing, Konstruksi Baja & Mezzanine
- **Area layanan**: Cibinong, Bogor, dan sekitarnya

Cari `6285944000054` dan `workshop` untuk menemukan semua titik kontak yang sudah diganti.

## Sistem desain

- **Arah**: *Shop drawing* industri — kertas krem, tinta hitam, satu aksen amber las.
  Sudut kotak, garis rambut, label mono, blok judul gambar di footer.
- **Warna**: `--paper #EFECE4`, `--ink #15160F`, `--accent #E9A81C`, `--dark #15160F`.
- **Font**: Archivo (400–800) untuk display & isi, IBM Plex Mono untuk label teknis.
  Dimuat dari Google Fonts; fallback ke font sistem bila offline.
- **Struktur**: CSS custom properties di `:root`, breakpoint 1080 / 900 / 640 px.
- **Aksesibilitas**: skip link, `aria-expanded` pada menu, `aria-current` pada nav aktif,
  fokus terlihat, `prefers-reduced-motion` dihormati.

## Perilaku JavaScript

- Header sticky dengan bayangan saat scroll.
- Menu mobile (tutup dengan Escape / klik tautan).
- Highlight menu aktif mengikuti section yang terlihat.
- Animasi *reveal* saat section masuk viewport (nonaktif bila reduced-motion).
- Formulir: validasi native, lalu membuka `wa.me` dengan pesan terformat.
  Tidak ada backend — data WhatsApp sudah terupdate di variabel `WA_NUMBER`.

## Preview lokal (opsional)

```bash
cd web
python3 -m http.server 8080
# buka http://localhost:8080
```

## Catatan

- Font dan link WhatsApp butuh internet; sisanya berjalan offline.
- Halaman ini belum memiliki backend, analytics, atau halaman terpisah
  (tentang, portofolio detail, blog).
- Data di bawah ini sudah diambil dari link `https://linktr.ee/workshopsakira` dan pencarian eksternal:
  - Nama, alamat, WA, layanan, jam kerja, proyek contoh, FAQ.
- Semua angka dan identitas masih disesuaikan dengan data terbaru Workshop Sakira.
