# Tahap 05 · Inventori, reservasi, pengadaan, transfer, retur, potongan, opname dan rekonsiliasi

Status terbuka. Prototipe inventori di `inventory.js` menjadi acuan interaksi. Aplikasi live sudah memiliki fondasi pengadaan dan gudang.

## Fondasi yang tersedia

Migrasi `001_live.sql` mencakup `items`, `warehouses`, `purchase_requests`, `purchase_request_items`, `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items` dan `stock_moves`. Periksa modul `procurement.ts`, `warehouse.ts` dan layanan `stock.ts` sebelum menambah tabel. Kode K pada pengujian CRM tidak digunakan sebagai bukti penerimaan inventori.

## Kriteria yang masih perlu dibuktikan

- [ ] Cocokkan saldo awal, pembelian, penerimaan parsial, karantina, QC dan retur dengan PO serta dokumen penerimaan.
- [ ] Uji reservasi bersamaan untuk dua proyek. Total reservasi aktif tidak boleh melebihi stok layak pakai. Uji pelepasan dan retur dari WO.
- [ ] Periksa persetujuan transfer antarproyek, pengiriman dan penerimaan bertahap. Barang transit tidak boleh tersedia di kedua gudang.
- [ ] Rekonsiliasi panjang dan nilai bahan asal terhadap pemakaian, susut dan sisa potongan.
- [ ] Uji opname dengan mutasi setelah hitung. Minta hitung ulang jika saldo sudah berubah.
- [ ] Cocokkan nilai mutasi, stok akhir, WIP dan jurnal seimbang. Periksa audit pelaku dan pastikan pengulangan permintaan tidak menggandakan jurnal.

Gunakan [skenario inventori](../../README.md#inventori) sebagai pembanding. Catat selisih dan uji migrasi serta pemulihan di database terpisah sebelum rilis.
