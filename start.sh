#!/bin/sh
set -e

echo "[START] Membersihkan sisa lock profil Chromium (jika ada)..."
find tokens/ -name "SingletonLock" -type l -delete 2>/dev/null || true
find tokens/ -name "SingletonCookie" -type l -delete 2>/dev/null || true

echo "[START] Menjalankan bot WhatsApp..."
exec node server-wpp.js
