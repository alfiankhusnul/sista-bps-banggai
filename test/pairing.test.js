import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createPairingServer } from "../pairing-server.js";

function waitForListening(server) {
  return new Promise((resolve) => {
    if (server.listening) {
      resolve(server.address().port);
      return;
    }
    server.once("listening", () => {
      resolve(server.address().port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function readSseChunk(port, expectedPatterns = [], timeoutMs = 2000) {
  const patterns = Array.isArray(expectedPatterns)
    ? expectedPatterns
    : [expectedPatterns];

  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = "";

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(
        new Error(
          `Timeout menunggu SSE event (${timeoutMs}ms). Data diterima:\n${buffer}`,
        ),
      );
    }, timeoutMs);

    const req = http.get(`http://127.0.0.1:${port}/events`, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (settled) return;
        buffer += chunk;

        const ready =
          patterns.length > 0
            ? patterns.every((pattern) => pattern.test(buffer))
            : buffer.includes("\n\n");

        if (ready) {
          settled = true;
          clearTimeout(timer);
          req.destroy();
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            chunk: buffer,
          });
        }
      });
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

test("halaman pairing dan endpoint health berfungsi", async () => {
  const pairing = createPairingServer({
    port: 0,
    useLinkCode: false,
    bpsName: 'BPS "Kabupaten" <Uji>',
  });
  const port = await waitForListening(pairing.server);

  try {
    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-type") || "", /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /WhatsApp Pairing/);
    assert.doesNotMatch(html, /\{\{BPS_NAME\}\}/);
    assert.match(html, /BPS &quot;Kabupaten&quot; &lt;Uji&gt;/);

    const health1 = await fetch(`http://127.0.0.1:${port}/health`).then((r) =>
      r.json(),
    );
    assert.deepEqual(health1, { status: "ok", connected: false });

    pairing.setConnected();
    const health2 = await fetch(`http://127.0.0.1:${port}/health`).then((r) =>
      r.json(),
    );
    assert.deepEqual(health2, { status: "ok", connected: true });

    pairing.setDisconnected();
    const health3 = await fetch(`http://127.0.0.1:${port}/health`).then((r) =>
      r.json(),
    );
    assert.deepEqual(health3, { status: "ok", connected: false });

    const notFound = await fetch(`http://127.0.0.1:${port}/tidak-ada`);
    assert.equal(notFound.status, 404);
  } finally {
    await closeServer(pairing.server);
  }
});

test("SSE mengirim snapshot state terakhir saat client refresh (QR dan Connected)", async () => {
  const pairing = createPairingServer({ port: 0, useLinkCode: false });
  const port = await waitForListening(pairing.server);

  try {
    const waiting = await readSseChunk(port, /event: status\ndata: waiting\n\n/);
    assert.equal(waiting.statusCode, 200);
    assert.match(waiting.chunk, /event: status\ndata: waiting/);

    pairing.setQR("data:image/png;base64,TESTQR");
    const qrSnapshot = await readSseChunk(
      port,
      /event: qr\ndata: data:image\/png;base64,TESTQR\n\n/,
    );
    assert.match(
      qrSnapshot.chunk,
      /event: qr\ndata: data:image\/png;base64,TESTQR/,
    );

    pairing.setConnected();
    const connectedSnapshot = await readSseChunk(port, [
      /event: status\ndata: connected\n\n/,
      /event: connected\ndata: true\n\n/,
    ]);
    assert.match(connectedSnapshot.chunk, /event: status\ndata: connected/);
    assert.match(connectedSnapshot.chunk, /event: connected\ndata: true/);
  } finally {
    await closeServer(pairing.server);
  }
});

test("SSE mode Link Code mengirim snapshot linkcode saat refresh", async () => {
  const pairing = createPairingServer({ port: 0, useLinkCode: true });
  const port = await waitForListening(pairing.server);

  try {
    pairing.setLinkCode("ABCD-1234");
    const snapshot = await readSseChunk(
      port,
      /event: linkcode\ndata: ABCD-1234\n\n/,
    );
    assert.match(snapshot.chunk, /event: linkcode\ndata: ABCD-1234/);
  } finally {
    await closeServer(pairing.server);
  }
});
