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
ENV PORT_WEB=80

WORKDIR /app

# Layer caching untuk dependency Node.js
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy source code aplikasi
COPY const.js server-wpp.js pairing-server.js pairing.html puppeteer.config.cjs ./
COPY start.sh /app/start.sh

# Antisipasi CRLF dari Windows
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT_WEB || 80) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["/app/start.sh"]
