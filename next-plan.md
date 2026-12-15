# Next Plan — Containerisasi & CI/CD Bot WhatsApp `sista`

Dokumen ini adalah panduan eksekusi lengkap untuk AI agent atau developer berikutnya setelah folder `sista/` dipindahkan ke repository terpisah.

---

## 1. Ringkasan Kondisi Saat Ini

Bot `sista/` adalah chatbot layanan PST BPS Kabupaten Banggai **murni Node.js (ESM)** tanpa Python, ChromaDB, atau AI internal:

- **Dependencies:** `@wppconnect-team/wppconnect`, `dotenv` (`devDependencies`: `nodemon`)
- **File utama:**
  - `server-wpp.js` — logika utama bot, WPPConnect client, konsultasi admin (`BALAS`), kirim file PDF/Excel/CSV, dukungan `@lid`, pengingat & eskalasi koordinator
  - `const.js` — konfigurasi env, pesan menu 1–5, status konsultasi, timeout
  - `scripts/reset-session.js` — backup profil sesi rusak di `tokens/`
  - `test/chatbot.test.js` — unit test berbasis `node --test`
  - `puppeteer.config.cjs` — konfigurasi Puppeteer
  - `README.md` — dokumentasi penggunaan

---

## 2. Perbaikan Awal Sebelum Dockerisasi

1. **Upgrade `@wppconnect-team/wppconnect`** di `package.json`:
   - Saat ini masih dipin di `2.3.6`.
   - Naikkan ke `^2.4.8` (atau versi stabil terbaru; **hindari `2.4.1`** karena insiden supply-chain).
   - Karena `puppeteer@25.x` (bawaan WPPConnect `2.4.8`) mensyaratkan **Node >= `22.12.0`**, perbarui `engines.node` di `package.json` menjadi `">=22.12.0"`.
2. **Perbaiki teks eskalasi yang masih hardcode** di `server-wpp.js`:
   - Ubah string `"Pertanyaan belum dijawab setelah 20 menit..."` agar dihitung dinamis dari `(ADMIN_RESPONSE_TIMEOUT_MS + ADMIN_SECOND_REMINDER_TIMEOUT_MS) / 60_000`.
3. **Pastikan `puppeteerOptions.args` aman untuk Docker/Linux:**
   - Tambahkan `args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]` di `wppconnect.create({ puppeteerOptions: { ... } })` pada `server-wpp.js`.
   - Pastikan `HEADLESS=true` dipakai saat berjalan di container.
4. **Verifikasi lokal sebelum lanjut:**
   ```bash
   npm install
   npm run check
   npm test
   ```

---

## 3. File yang Harus Di-ignore (`.gitignore` & `.dockerignore`)

Buat **keduanya** di root repository baru sebelum commit pertama agar rahasia, sesi WhatsApp, dan file tidak perlu tidak ikut masuk Git maupun Docker image.

### `.gitignore`

```gitignore
# ===== Node.js =====
node_modules/
npm-debug.log*
yarn-error.log*

# ===== Environment (WAJIB) =====
.env
.env.*
!.env.example

# ===== WhatsApp session tokens (WAJIB) =====
tokens/
*.failed-*

# ===== Logs & OS =====
*.log
.DS_Store
Thumbs.db

# ===== IDE =====
.vscode/
.idea/
.cache/
```

### `.dockerignore`

```dockerignore
# Dependencies
node_modules/
npm-debug.log*

# Git & CI
.git/
.gitignore
.gitattributes
.github/

# Environment (kirim lewat docker run -e / --env-file)
.env
.env.*

# WhatsApp session (mount sebagai volume)
tokens/

# Dokumentasi, test, dan tooling dev
*.md
test/
scripts/
.vscode/
.idea/

# Docker files
Dockerfile
docker-compose*.yml
.dockerignore
```

---

## 4. Template `.env.example`

Buat `.env.example` (boleh di-commit, **hanya placeholder** — jangan pernah isi nomor WA asli):

```env
# === Konfigurasi Bot ===
BOT_NAME=pst-bps-banggai
BOT_NUMBER=
LOGIN_METHOD=qr
HEADLESS=true

# === Kontak Petugas ===
PEGAWAI_NUMBER=[{"name":"Admin PST","number":"6281234567890"}]
KOORDINATOR_NUMBER=[{"name":"Koordinator PST","number":"6281234567891"}]

# === Tautan Layanan ===
SISTA_URL=https://sista.id
SILASTIK_URL=https://silastik.bps.go.id
ROMANTIK_URL=https://romantik.web.bps.go.id
PENGADUAN_URL=https://www.lapor.go.id

# === Timeout & Batas File ===
INACTIVITY_TIMEOUT_MINUTES=5
ADMIN_RESPONSE_TIMEOUT_MINUTES=10
ADMIN_SECOND_REMINDER_TIMEOUT_MINUTES=10
ADMIN_FINAL_TIMEOUT_MINUTES=10
MAX_ADMIN_FILE_SIZE_MB=16
```

---

## 5. Cara Membungkus ke Docker

Karena tidak ada Python/ChromaDB, cukup **single-stage** `Dockerfile` berbasis `node:22-bookworm-slim` sehingga ukuran image jauh lebih ramping.

### `Dockerfile`

```dockerfile
FROM node:22-bookworm-slim

# System dependencies untuk Chromium (Puppeteer / WPPConnect)
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    libnss3 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libpangocairo-1.0-0 \
    libgtk-3-0 \
    libxshmfence1 \
    libx11-xcb1 \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

# Gunakan Chromium sistem (jangan download Chromium bawaan Puppeteer)
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV CHROME_PATH=/usr/bin/chromium
ENV HEADLESS=true
ENV NODE_ENV=production

WORKDIR /app

# Layer caching untuk dependency Node.js
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy source code aplikasi
COPY const.js server-wpp.js puppeteer.config.cjs ./
COPY start.sh /app/start.sh

# Antisipasi CRLF dari Windows
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh

CMD ["/app/start.sh"]
```

### `start.sh` (Pembersihan Lock Chromium)

Mencegah error Chromium `Code: 21 (profile appears to be in use)` setelah container restart mendadak:

```bash
#!/bin/sh
set -e

echo "[START] Membersihkan sisa lock profil Chromium (jika ada)..."
find tokens/ -name "SingletonLock" -type l -delete 2>/dev/null || true
find tokens/ -name "SingletonCookie" -type l -delete 2>/dev/null || true

echo "[START] Menjalankan bot WhatsApp..."
exec node server-wpp.js
```

> Menggunakan `exec` agar proses `node` menerima sinyal `SIGTERM`/`SIGINT` secara langsung saat `docker stop`.

### `docker-compose.yml` (Contoh Deployment di Server/VPS)

```yaml
services:
  sista-bot:
    image: ghcr.io/<USERNAME>/<REPO_NAME>:latest
    container_name: sista-bot
    restart: unless-stopped
    env_file:
      - .env
    volumes:
      - ./tokens:/app/tokens
    # Opsional: bantu stabilitas Chromium di container
    shm_size: "1gb"
```

---

## 6. Alur GitHub Actions (CI/CD ke GHCR)

```mermaid
flowchart LR
    A["Push ke main / tag v* / PR"] --> B["Job: test\n(npm ci, check, test)"]
    B --> C{"Event == PR?"}
    C -- "Ya" --> D["Build Docker saja\n(push: false)"]
    C -- "Tidak (main / tag)" --> E["Build & Push ke ghcr.io\n+ cache type=gha\n+ SBOM & Provenance"]
    E --> F["Attest build provenance"]
```

### Best Practices yang Wajib Dipakai
1. **Least-privilege permissions:** `contents: read` di top-level; `packages: write`, `id-token: write`, `attestations: write` hanya di job publish.
2. **Test dulu sebelum build image** (`needs: test`) agar kode rusak tidak pernah dipublikasikan.
3. **Tanpa secret/PAT tambahan:** gunakan `${{ secrets.GITHUB_TOKEN }}` untuk login `ghcr.io`.
4. **Build-only pada PR** (`push: ${{ github.event_name != 'pull_request' }}`).
5. **Layer caching BuildKit** (`cache-from: type=gha`, `cache-to: type=gha,mode=max`).
6. **Concurrency control:** batalkan run lama pada PR, jangan batalkan push di `main`.
7. **Single-arch `linux/amd64`** secara default (tambahkan `linux/arm64` hanya jika server produksi ARM).
8. **Supply-chain security:** `provenance: mode=max`, `sbom: true`, dan `actions/attest-build-provenance@v2`.

### `.github/workflows/docker-publish.yml`

```yaml
name: Build and Publish Docker Image

on:
  push:
    branches:
      - main
    tags:
      - "v*"
  pull_request:
    branches:
      - main
  workflow_dispatch:

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}

env:
  REGISTRY: ghcr.io
  IMAGE_NAME: ${{ github.repository }}

permissions:
  contents: read

jobs:
  test:
    name: Lint & Unit Test
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: "22"
          cache: "npm"

      - name: Install dependencies
        run: npm ci

      - name: Syntax check
        run: npm run check

      - name: Run unit tests
        run: npm test

  build-and-push:
    name: Build & Push (GHCR)
    needs: test
    runs-on: ubuntu-latest
    timeout-minutes: 30
    permissions:
      contents: read
      packages: write
      id-token: write
      attestations: write

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Docker Buildx
        uses: docker/setup-buildx-action@v3

      - name: Log in to GitHub Container Registry
        if: github.event_name != 'pull_request'
        uses: docker/login-action@v3
        with:
          registry: ${{ env.REGISTRY }}
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Extract Docker metadata (tags & OCI labels)
        id: meta
        uses: docker/metadata-action@v5
        with:
          images: ${{ env.REGISTRY }}/${{ env.IMAGE_NAME }}
          tags: |
            type=ref,event=branch
            type=ref,event=pr
            type=semver,pattern={{version}}
            type=semver,pattern={{major}}.{{minor}}
            type=sha,prefix=sha-
            type=raw,value=latest,enable={{is_default_branch}}

      - name: Build and push Docker image
        id: build-and-push
        uses: docker/build-push-action@v6
        with:
          context: .
          platforms: linux/amd64
          push: ${{ github.event_name != 'pull_request' }}
          tags: ${{ steps.meta.outputs.tags }}
          labels: ${{ steps.meta.outputs.labels }}
          cache-from: type=gha
          cache-to: type=gha,mode=max
          provenance: mode=max
          sbom: true

      - name: Attest image build provenance
        if: github.event_name != 'pull_request'
        uses: actions/attest-build-provenance@v2
        with:
          subject-name: ${{ env.REGISTRY }}/${{ env.IMAGE_NAME }}
          subject-digest: ${{ steps.build-and-push.outputs.digest }}
          push-to-registry: true
```

### Catatan Pengaturan GitHub Setelah Push Pertama
- Tidak perlu menambah secret/PAT jika memakai `GITHUB_TOKEN`.
- Pastikan **Actions** aktif di `Settings → Actions → General`.
- Jika ingin `docker pull` di VPS **tanpa login** (untuk repo public): buka tab **Packages → `<nama-package>` → Package settings → Danger Zone → Change visibility → Public**.
- Jika repo **private**: pertimbangkan kuota storage GHCR (gratis 500 MB) — image Node + Chromium biasanya > 500 MB, jadi bisa pakai Docker Hub (gratis 1 private repo) atau build langsung di VPS.

---

## 7. Peningkatan Opsional (Setelah Docker Jalan)

- **Web Pairing Page (SSE):** Saat ini pairing QR/Link Code hanya tercetak di log terminal (`docker logs`). Jika ingin lebih nyaman, port halaman web pairing SSE (seperti `pairing.html` di project utama) dengan pelacakan state `isWppConnected`, `lastQR`, dan `lastLinkCode`, lalu `EXPOSE 80` di `Dockerfile`.
- **Reset `isWppConnected` saat disconnect:** jika memakai Web Pairing, reset state ke `false` pada event disconnect/logout WPPConnect.
- **Healthcheck Docker:** jika sudah ada HTTP server (untuk pairing/health), tambahkan `HEALTHCHECK` di `Dockerfile`.

---

## 8. Checklist Verifikasi (Definition of Done)

- [ ] `@wppconnect-team/wppconnect` sudah di-upgrade (bukan `2.4.1`) dan `engines.node` diperbarui ke `>=22.12.0`
- [ ] Teks eskalasi di `server-wpp.js` sudah dinamis mengikuti env timeout
- [ ] `npm run check` dan `npm test` lulus
- [ ] `.gitignore`, `.dockerignore`, dan `.env.example` sudah dibuat
- [ ] Pastikan `.env` dan `tokens/` **tidak** ter-track (`git ls-files .env tokens/`) dan tidak ada nomor WA asli di repo
- [ ] `docker build -t sista-bot .` sukses di lokal / CI
- [ ] Workflow `.github/workflows/docker-publish.yml` sukses di GitHub Actions dan image bisa di-pull dari `ghcr.io`
