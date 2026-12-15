import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Membuat HTTP server ringan untuk halaman Web Pairing berbasis SSE.
 * Menyimpan state global agar halaman tetap sinkron ketika browser di-refresh (F5).
 *
 * @param {object} options
 * @param {number} [options.port=80] - Port internal server web pairing
 * @param {boolean} [options.useLinkCode=false] - true untuk mode Link Code, false untuk QR
 * @param {string} [options.bpsName="BPS KABUPATEN BANGGAI"] - Nama instansi BPS yang ditampilkan di halaman
 * @param {string} [options.htmlPath] - Path custom ke file pairing.html
 */
export function createPairingServer({
  port = Number(process.env.PORT_WEB || 80),
  useLinkCode = false,
  bpsName = process.env.BPS_NAME?.trim() || "BPS KABUPATEN BANGGAI",
  htmlPath = path.join(__dirname, "pairing.html"),
} = {}) {
  const sseClients = new Set();
  let isConnected = false;
  let lastQR = "";
  let lastLinkCode = "";

  function sendEvent(res, event, data) {
    res.write(`event: ${event}\ndata: ${data}\n\n`);
  }

  function broadcast(event, data) {
    for (const res of sseClients) {
      sendEvent(res, event, data);
    }
  }

  function sendCurrentState(res) {
    if (isConnected) {
      sendEvent(res, "status", "connected");
      sendEvent(res, "connected", "true");
    } else if (useLinkCode && lastLinkCode) {
      sendEvent(res, "linkcode", lastLinkCode);
    } else if (!useLinkCode && lastQR) {
      sendEvent(res, "qr", lastQR);
    } else {
      sendEvent(res, "status", "waiting");
    }
  }

  const server = http.createServer((req, res) => {
    const pathname = (req.url || "/").split("?")[0];

    if (pathname === "/" || pathname === "/index.html") {
      fs.readFile(htmlPath, "utf8", (err, content) => {
        if (err) {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Error loading pairing page");
          return;
        }
        const rendered = content.replaceAll("{{BPS_NAME}}", escapeHtml(bpsName));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(rendered);
      });
      return;
    }

    if (pathname === "/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });

      // Kirim state terakhir agar client yang baru refresh tidak stuck di "waiting"
      sendCurrentState(res);
      sseClients.add(res);

      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    if (pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ status: "ok", connected: isConnected }));
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  });

  server.listen(port, () => {
    const address = server.address();
    const activePort =
      typeof address === "object" && address ? address.port : port;
    console.log(`[WEB] Pairing page aktif di http://localhost:${activePort}`);
  });

  return {
    server,
    setQR(base64Qr) {
      isConnected = false;
      lastQR = base64Qr;
      broadcast("qr", base64Qr);
    },
    setLinkCode(code) {
      isConnected = false;
      lastLinkCode = code;
      broadcast("linkcode", code);
    },
    setConnected() {
      isConnected = true;
      lastQR = "";
      lastLinkCode = "";
      broadcast("status", "connected");
      broadcast("connected", "true");
    },
    setDisconnected() {
      isConnected = false;
      broadcast("status", "disconnected");
    },
  };
}
