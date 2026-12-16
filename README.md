# Chatbot PST BPS Kabupaten Banggai

Chatbot WhatsApp berbasis Node.js (ESM) & WPPConnect untuk layanan Pelayanan Statistik Terpadu (PST). Menyediakan lima layanan utama:

1. Tautan Sistem Informasi Statistik Terintegrasi AI (SISTA)
2. Konsultasi Statistik dengan admin
3. Penjualan Produk Statistik melalui SILASTIK
4. Rekomendasi Statistik melalui ROMANTIK
5. Layanan Pengaduan melalui SP4N-LAPOR!

## Prasyarat

- **Node.js `>= 22.12.0`** (untuk menjalankan langsung di lokal)
- atau **Docker & Docker Compose**

## Menyiapkan Konfigurasi

Salin file `.env.example` menjadi `.env`, lalu sesuaikan nilainya. Nomor WhatsApp menggunakan format internasional tanpa tanda plus, misalnya `628123456789`.

```env
BOT_NAME=pst-bps-banggai
BPS_NAME="BPS KABUPATEN BANGGAI"
BOT_NUMBER=
LOGIN_METHOD=qr
HEADLESS=true
PORT_WEB=80

PEGAWAI_NUMBER=[{"name":"Admin PST","number":"628987654321"}]
KOORDINATOR_NUMBER=[{"name":"Koordinator PST","number":"628987654322"}]

SISTA_URL=https://sista.bpsbanggai.id
SILASTIK_URL=https://silastik.bps.go.id
ROMANTIK_URL=https://romantik.web.bps.go.id
PENGADUAN_URL=https://www.lapor.go.id

INACTIVITY_TIMEOUT_MINUTES=5
ADMIN_RESPONSE_TIMEOUT_MINUTES=10
ADMIN_SECOND_REMINDER_TIMEOUT_MINUTES=10
ADMIN_FINAL_TIMEOUT_MINUTES=10
MAX_ADMIN_FILE_SIZE_MB=16
```

- `BPS_NAME`: nama instansi yang ditampilkan secara dinamis di pesan bot dan halaman Web Pairing.
- `PORT_WEB`: port server Web Pairing (default `80`; untuk dev lokal di Windows disarankan memakai port non-privileged seperti `8081`).
- Beberapa admin dapat didaftarkan sekaligus:
  ```env
  PEGAWAI_NUMBER=[{"name":"Admin 1","number":"628111111111"},{"name":"Admin 2","number":"628222222222"}]
  ```

## Menjalankan Chatbot (Lokal)

```bash
npm install
npm start
```

Saat bot berjalan, halaman **Web Pairing** aktif secara otomatis di `http://localhost:<PORT_WEB>` (berbasis Server-Sent Events / SSE) sehingga Anda dapat memindai QR Code atau melihat Link Code langsung dari browser tanpa harus membaca log terminal.

- Gunakan `LOGIN_METHOD=qr` untuk QR Code, atau `LOGIN_METHOD=code` (beserta `BOT_NUMBER`) untuk Link Code.
- Gunakan `HEADLESS=false` jika ingin membuka jendela browser Chrome secara langsung.

Perintah pengembangan & pengujian:

```bash
npm run dev    # Menjalankan bot dengan nodemon (ignore folder tokens/)
npm run check  # Memeriksa sintaks JS
npm test       # Menjalankan unit test (node --test)
```

## Menjalankan dengan Docker

Build image lokal:

```bash
docker build -t sista-bot .
```

Atau jalankan menggunakan `docker-compose.yml` (sudah memetakan port host `8081` ke port internal `80`, me-mount `./tokens:/app/tokens`, dan menjaga `PORT_WEB=80` di dalam container):

```bash
docker compose up -d
```

Setelah container berjalan:
- Halaman Web Pairing dapat diakses di `http://localhost:8081`.
- Endpoint healthcheck tersedia di `http://localhost:8081/health` (mengembalikan `{"status":"ok","connected":...}`).

## Reset Sesi & Retensi Backup

Jika profil sesi Chromium rusak atau gagal login, hentikan bot lalu jalankan:

```bash
npm run reset-session
```

Profil sesi akan dipindahkan ke folder cadangan `tokens/<BOT_NAME>.failed-<timestamp>`. Secara default script hanya menyimpan **2 backup terbaru** dan otomatis menghapus backup yang lebih lama agar storage tidak membengkak. Jumlah backup yang disimpan dapat diatur melalui flag `--keep=N` atau env `SESSION_BACKUP_KEEP`:

```bash
npm run reset-session -- --keep=1
npm run reset-session -- --keep=0   # Hapus tanpa menyimpan backup
```

## Alur Konsultasi

Saat pengguna memilih menu `2`, seluruh nomor dalam `PEGAWAI_NUMBER` menerima notifikasi. Pertanyaan berikutnya dari pengguna juga diteruskan kepada admin.

Admin membalas melalui nomor chatbot menggunakan format:

```text
BALAS nomor_pengguna isi balasan
```

Contoh:

```text
BALAS 628123456789 Data yang Anda minta sedang kami siapkan.
```

Admin juga dapat mengirim dokumen PDF, Excel, atau CSV dari nomor admin. Kirim file tersebut ke nomor chatbot dengan caption:

```text
BALAS 628123456789
```

Caption boleh ditambah catatan setelah nomor pengguna. Ukuran maksimal file diatur melalui `MAX_ADMIN_FILE_SIZE_MB` (nilai awal 16 MB).

Jika admin membuka WhatsApp milik nomor chatbot lalu menjawab pengguna secara langsung, chatbot mendeteksi pesan keluar tersebut sebagai jawaban. Status konsultasi berubah menjadi `DIJAWAB` dan seluruh pengingat admin dihentikan.

Hanya nomor yang terdaftar sebagai admin yang dapat memakai perintah tersebut. Pengguna dapat mengetik `0` untuk menutup konsultasi dan kembali ke menu utama.

Jika WhatsApp mengirim identitas pengguna dalam format LID, chatbot akan mengubah LID tersebut menjadi nomor telepon sebelum menampilkan petunjuk kepada admin. Pemetaan internal tetap disimpan agar balasan admin sampai ke chat yang benar.

Jika pengguna tidak merespons selama waktu yang ditentukan oleh `INACTIVITY_TIMEOUT_MINUTES`, chatbot mengirim pesan penutup dan menutup sesi pengguna dari memori.

Jika admin belum menjawab setelah `ADMIN_RESPONSE_TIMEOUT_MINUTES`, chatbot mengirim pengingat pertama. Setelah `ADMIN_SECOND_REMINDER_TIMEOUT_MINUTES`, chatbot mengirim pengingat kedua dan meneruskan konsultasi kepada nomor dalam `KOORDINATOR_NUMBER`. Setelah `ADMIN_FINAL_TIMEOUT_MINUTES` berikutnya, pengguna menerima pemberitahuan keterlambatan. Sesi tetap aktif agar admin atau koordinator masih dapat memberikan jawaban terlambat.

Status konsultasi yang dipakai sistem adalah `MENUNGGU_PERTANYAAN`, `MENUNGGU_ADMIN`, `PENGINGAT_PERTAMA`, `DIESKALASI`, `BELUM_TERJAWAB`, `DIJAWAB`, `SELESAI`, dan `GAGAL_DITERUSKAN`.
