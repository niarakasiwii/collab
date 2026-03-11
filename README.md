# 🧾 Simpel POS

Sistem kasir sederhana — Frontend only. Tema Orange × Ungu × Putih.

## 📁 Struktur

```
simpel-pos/
├── index.html      ← Buka ini di browser
├── css/
│   └── style.css   ← Semua styling (tema orange/ungu/putih)
└── js/
    └── app.js      ← Semua logika UI (kasir, rekap, kupon)
```

## 🚀 Cara Pakai

Cukup buka `index.html` di browser. Tidak perlu install apapun.

## 📌 Fitur

| Tab       | Fitur                                                          |
|-----------|----------------------------------------------------------------|
| 🛒 Kasir  | Menu grid, keranjang, bundle discount, kembalian otomatis, struk modal |
| 📊 Rekap  | Stat harian (pendapatan, item, transaksi), riwayat transaksi   |
| 🎟️ Kupon | Form tambah kupon, pilih status, tabel + toggle + hapus + search |

## 🎯 Bundle Discount

- Beli Dimsum Keju + Mocktail Galaxy dalam 1 transaksi → diskon **Rp 2.000**
- Scalable: 2 Dimsum + 2 Mocktail → **Rp 4.000**, dst.
- Highlight kartu menu aktif saat kedua menu ada di keranjang

## 🔌 Integrasi Supabase

Untuk menyambung ke database, edit bagian atas `js/app.js`:

```js
// Ganti array ini dengan fetch dari Supabase:
const { data: products } = await supabase.from('products').select('*');
```

Lihat file `sql/schema.sql` untuk struktur tabel dan trigger.
