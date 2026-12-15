import assert from "node:assert/strict";
import test from "node:test";

process.env.PEGAWAI_NUMBER = JSON.stringify([
  { name: "Admin Uji", number: "628999000111" },
]);
process.env.KOORDINATOR_NUMBER = JSON.stringify([
  { name: "Koordinator Uji", number: "628999000222" },
]);
process.env.INACTIVITY_TIMEOUT_MS = "30";
process.env.ADMIN_RESPONSE_TIMEOUT_MS = "30";
process.env.ADMIN_SECOND_REMINDER_TIMEOUT_MS = "30";
process.env.ADMIN_FINAL_TIMEOUT_MS = "30";

const {
  handleAdminFileMessage,
  handleAdminMessage,
  handleOutgoingBotMessage,
  handleUserMessage,
  normalizeWhatsAppId,
  scheduleAdminResponseTracking,
} = await import("../server-wpp.js");
const { BPS_NAME, CONSULTATION_STATUS, SESSION_STATUS } = await import(
  "../const.js"
);

function createMockClient() {
  const sent = [];
  const sentFiles = [];

  return {
    sent,
    sentFiles,
    async sendSeen() {},
    async startTyping() {},
    async stopTyping() {},
    async sendText(to, message) {
      sent.push({ to, message });
    },
    async decryptFile() {
      return Buffer.from("isi-file-uji");
    },
    async sendFileFromBase64(to, data, filename, caption) {
      sentFiles.push({ to, data, filename, caption });
    },
  };
}

test("normalisasi nomor WhatsApp", () => {
  assert.equal(normalizeWhatsAppId("+62 812-3456"), "628123456@c.us");
  assert.equal(
    normalizeWhatsAppId("628123456@c.us"),
    "628123456@c.us",
  );
  assert.equal(
    normalizeWhatsAppId("61302085009492@lid"),
    "61302085009492@lid",
  );
});

test("LID pengguna diubah menjadi nomor telepon untuk admin", async () => {
  const client = createMockClient();
  client.getPnLidEntry = async () => ({
    phoneNumber: {
      id: "628111000999",
      server: "c.us",
      _serialized: "628111000999@c.us",
    },
  });
  const userLid = "61302085009492@lid";
  delete SESSION_STATUS[userLid];

  await handleUserMessage(client, { from: userLid, body: "2" });
  await handleUserMessage(client, {
    from: userLid,
    body: "Saya membutuhkan data penduduk.",
  });

  const notification = client.sent.find(
    ({ to, message }) =>
      to === "628999000111@c.us" &&
      message.includes("Saya membutuhkan data penduduk"),
  );
  assert.ok(notification);
  assert.match(notification.message, /628111000999/);
  assert.doesNotMatch(notification.message, /61302085009492/);

  await handleAdminMessage(
    client,
    "628999000111@c.us",
    "BALAS 628111000999 Data sedang disiapkan.",
  );
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === userLid && message.includes("Data sedang disiapkan"),
    ),
  );
});

test("menu konsultasi memberi tahu admin", async () => {
  const client = createMockClient();
  const user = "628111222333@c.us";
  delete SESSION_STATUS[user];

  await handleUserMessage(client, {
    from: user,
    body: "2",
  });

  assert.equal(SESSION_STATUS[user].option, "2");
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === "628999000111@c.us" &&
        message.includes("Permintaan konsultasi baru"),
    ),
  );
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user && message.includes("Konsultasi Statistik"),
    ),
  );
  assert.equal(
    SESSION_STATUS[user].consultationStatus,
    CONSULTATION_STATUS.WAITING_QUESTION,
  );
});

test("notifikasi admin tetap dikirim saat indikator mengetik gagal", async () => {
  const client = createMockClient();
  client.startTyping = async () => {
    throw new Error("percakapan belum tersedia");
  };
  const user = "628123450004@c.us";
  delete SESSION_STATUS[user];

  await handleUserMessage(client, { from: user, body: "2" });

  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === "628999000111@c.us" &&
        message.includes("Permintaan konsultasi baru"),
    ),
  );
  assert.equal(SESSION_STATUS[user].option, "2");
  assert.equal(
    SESSION_STATUS[user].consultationStatus,
    CONSULTATION_STATUS.WAITING_QUESTION,
  );
});

test("jawaban langsung dari nomor chatbot menghentikan pengingat", async () => {
  const client = createMockClient();
  const user = "628123450001@c.us";
  SESSION_STATUS[user] = {
    option: "2",
    lastActive: Date.now(),
    awaitingAdminReply: true,
    consultationStatus: CONSULTATION_STATUS.WAITING_ADMIN,
  };
  scheduleAdminResponseTracking(client, user, "Pertanyaan yang menunggu.");

  const detected = handleOutgoingBotMessage(client, {
    fromMe: true,
    isGroupMsg: false,
    to: user,
    type: "chat",
    body: "Jawaban manual dari petugas.",
  });

  assert.equal(detected, true);
  assert.equal(SESSION_STATUS[user].awaitingAdminReply, false);
  assert.equal(
    SESSION_STATUS[user].consultationStatus,
    CONSULTATION_STATUS.ANSWERED,
  );
  assert.equal(SESSION_STATUS[user].answeredBy, "NOMOR_CHATBOT");

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(
    client.sent.some(({ message }) =>
      message.includes("Pengingat konsultasi"),
    ),
    false,
  );
});

test("pesan otomatis chatbot tidak dianggap sebagai jawaban admin", async () => {
  const client = createMockClient();
  const user = "628123450003@c.us";
  SESSION_STATUS[user] = { option: "2", lastActive: Date.now() };

  await handleUserMessage(client, {
    from: user,
    body: "Saya membutuhkan data inflasi.",
  });

  const detected = handleOutgoingBotMessage(client, {
    fromMe: true,
    isGroupMsg: false,
    to: user,
    type: "chat",
    body: "✅ Pertanyaan Anda sudah diteruskan kepada admin.",
  });

  assert.equal(detected, false);
  assert.equal(SESSION_STATUS[user].awaitingAdminReply, true);
  assert.equal(
    SESSION_STATUS[user].consultationStatus,
    CONSULTATION_STATUS.WAITING_ADMIN,
  );

  await handleUserMessage(client, { from: user, body: "0" });
});

test("admin dapat meneruskan file PDF kepada pengguna", async () => {
  const client = createMockClient();
  const user = "628123450002@c.us";
  SESSION_STATUS[user] = {
    option: "2",
    lastActive: Date.now(),
    awaitingAdminReply: true,
    consultationStatus: CONSULTATION_STATUS.WAITING_ADMIN,
  };

  await handleAdminFileMessage(client, "628999000111@c.us", {
    type: "document",
    caption: "BALAS 628123450002 Silakan periksa dokumen terlampir.",
    filename: "data-penduduk.pdf",
    mimetype: "application/pdf",
    size: 1_024,
  });

  assert.equal(client.sentFiles.length, 1);
  assert.equal(client.sentFiles[0].to, user);
  assert.equal(client.sentFiles[0].filename, "data-penduduk.pdf");
  assert.match(client.sentFiles[0].data, /^data:application\/pdf;base64,/);
  assert.match(client.sentFiles[0].caption, /dokumen terlampir/i);
  assert.equal(
    SESSION_STATUS[user].consultationStatus,
    CONSULTATION_STATUS.ANSWERED,
  );
  assert.equal(SESSION_STATUS[user].awaitingAdminReply, false);
});

test("empat menu tautan menampilkan layanan yang benar", async () => {
  const expectedText = {
    "1": "SISTA",
    "3": "SILASTIK",
    "4": "ROMANTIK",
    "5": "SP4N-LAPOR!",
  };

  for (const [option, text] of Object.entries(expectedText)) {
    const client = createMockClient();
    const user = `62800000000${option}@c.us`;
    delete SESSION_STATUS[user];

    await handleUserMessage(client, { from: user, body: option });

    assert.ok(
      client.sent.some(
        ({ to, message }) => to === user && message.includes(text),
      ),
    );
    assert.equal(SESSION_STATUS[user].option, "0");
  }
});

test("sapaan pertama menampilkan menu utama", async () => {
  const client = createMockClient();
  const user = "628444555666@c.us";
  delete SESSION_STATUS[user];

  await handleUserMessage(client, { from: user, body: "Halo" });

  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user &&
        message.includes("1. Sistem Informasi Statistik") &&
        message.includes("5. Layanan Pengaduan"),
    ),
  );
});

test("pertanyaan pengguna diteruskan dan admin dapat membalas", async () => {
  const client = createMockClient();
  const user = "628111222333@c.us";
  SESSION_STATUS[user] = { option: "2", lastActive: Date.now() };

  await handleUserMessage(client, {
    from: user,
    body: "Berapa jumlah penduduk Banggai?",
  });

  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === "628999000111@c.us" &&
        message.includes("Berapa jumlah penduduk Banggai?"),
    ),
  );

  await handleAdminMessage(
    client,
    "628999000111@c.us",
    "BALAS 628111222333 Jawaban sedang disiapkan.",
  );

  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user && message.includes("Jawaban sedang disiapkan."),
    ),
  );
  assert.equal(
    SESSION_STATUS[user].consultationStatus,
    CONSULTATION_STATUS.ANSWERED,
  );
  assert.equal(SESSION_STATUS[user].awaitingAdminReply, false);
});

test("pesan penutup dikirim setelah pengguna tidak aktif", async () => {
  const client = createMockClient();
  const user = "628777888999@c.us";
  delete SESSION_STATUS[user];

  await handleUserMessage(client, { from: user, body: "Halo" });
  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user &&
        message.includes("Terima kasih telah menggunakan layanan kami") &&
        message.includes("skd.bps.go.id/skd/s/7202"),
    ),
  );
  assert.equal(SESSION_STATUS[user], undefined);
});

test("sesi tidak ditutup saat pengguna masih menunggu admin", async () => {
  const client = createMockClient();
  const user = "628666555444@c.us";
  delete SESSION_STATUS[user];

  await handleUserMessage(client, { from: user, body: "2" });
  await handleUserMessage(client, {
    from: user,
    body: "Saya membutuhkan data kemiskinan.",
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.equal(SESSION_STATUS[user].option, "2");
  assert.equal(
    client.sent.some(({ message }) =>
      message.includes("Terima kasih telah menggunakan layanan kami"),
    ),
    false,
  );
});

test("admin dan pengguna mendapat eskalasi saat jawaban terlambat", async () => {
  const client = createMockClient();
  const user = "628222333444@c.us";
  delete SESSION_STATUS[user];

  await handleUserMessage(client, { from: user, body: "2" });
  await handleUserMessage(client, {
    from: user,
    body: "Saya membutuhkan data pengangguran.",
  });

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user && message.includes("masih berada dalam antrean"),
    ),
  );
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === "628999000111@c.us" &&
        message.includes("Pengingat konsultasi"),
    ),
  );

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user && message.includes("diteruskan kepada koordinator"),
    ),
  );
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === "628999000222@c.us" &&
        message.includes("Eskalasi konsultasi"),
    ),
  );
  assert.equal(SESSION_STATUS[user].option, "2");

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user &&
        message.includes("Mohon maaf atas keterlambatan layanan") &&
        message.includes(`PST ${BPS_NAME}`),
    ),
  );

  await handleAdminMessage(
    client,
    "628999000222@c.us",
    "BALAS 628222333444 Data akan segera kami kirimkan.",
  );
  assert.ok(
    client.sent.some(
      ({ to, message }) =>
        to === user && message.includes("Data akan segera kami kirimkan."),
    ),
  );
});
