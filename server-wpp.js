import wppconnect from "@wppconnect-team/wppconnect";
import { pathToFileURL } from "node:url";
import { createPairingServer } from "./pairing-server.js";
import {
  ADMIN_NOT_CONFIGURED_MESSAGE,
  ADMIN_ESCALATED_MESSAGE,
  ADMIN_DELIVERY_FAILED_MESSAGE,
  ADMIN_FINAL_TIMEOUT_MS,
  ADMIN_NUMBERS,
  ADMIN_RESPONSE_TIMEOUT_MS,
  ADMIN_SECOND_REMINDER_TIMEOUT_MS,
  ADMIN_UNANSWERED_MESSAGE,
  ADMIN_WAITING_MESSAGE,
  BACK_TO_MENU,
  BOT_NAME,
  BOT_NUMBER,
  BPS_NAME,
  CLOSING_MESSAGE,
  CONSULTATION_STATUS,
  COORDINATOR_NUMBERS,
  HEADLESS,
  HOME_MESSAGE,
  INACTIVITY_TIMEOUT_MS,
  LOGIN_METHOD,
  MAX_ADMIN_FILE_SIZE_BYTES,
  MENU_MESSAGES,
  PORT_WEB,
  SESSION_STATUS,
  UNSUPPORTED_TYPE_MESSAGE,
  VALID_OPTIONS,
  WRONG_COMMAND,
} from "./const.js";

const serverOnlineTime = Date.now() / 1000;
const defaultChromePath =
  process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : undefined;
const inactivityTimers = new Map();
const adminResponseTimers = new Map();
const automatedOutgoingRecipients = new Map();
const userReferenceIndex = new Map();

const SUPPORTED_ADMIN_FILES = new Set([
  "application/pdf",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "application/csv",
]);

export function normalizeWhatsAppId(number) {
  const value = String(number || "").trim();
  if (
    value.endsWith("@c.us") ||
    value.endsWith("@s.whatsapp.net") ||
    value.endsWith("@lid")
  ) {
    return value;
  }

  const digits = value.replace(/\D/g, "");
  return digits ? `${digits}@c.us` : "";
}

const admins = ADMIN_NUMBERS.map((admin) => ({
  ...admin,
  chatId: normalizeWhatsAppId(admin.number),
})).filter((admin) => admin.chatId);
const coordinators = COORDINATOR_NUMBERS.map((coordinator) => ({
  ...coordinator,
  chatId: normalizeWhatsAppId(coordinator.number),
})).filter((coordinator) => coordinator.chatId);
const authorizedStaff = [...admins, ...coordinators].filter(
  (staff, index, allStaff) =>
    allStaff.findIndex((item) => item.chatId === staff.chatId) === index,
);

function isAdmin(chatId) {
  const digits = String(chatId).replace(/\D/g, "");
  return authorizedStaff.some(
    (staff) => staff.chatId.replace(/\D/g, "") === digits,
  );
}

function consultationReference(userChatId) {
  return (
    SESSION_STATUS[userChatId]?.userReference ||
    userChatId.replace(/\D/g, "")
  );
}

function findUserChatId(reference) {
  const digits = String(reference || "").replace(/\D/g, "");
  return userReferenceIndex.get(digits) || normalizeWhatsAppId(digits);
}

async function registerUserReference(client, userChatId) {
  const session = SESSION_STATUS[userChatId];
  if (!session) return userChatId.replace(/\D/g, "");

  let reference = userChatId.replace(/\D/g, "");
  let referenceType = userChatId.endsWith("@lid") ? "LID" : "PHONE";

  if (referenceType === "LID" && typeof client.getPnLidEntry === "function") {
    try {
      const entry = await client.getPnLidEntry(userChatId);
      const phoneId =
        entry?.phoneNumber?._serialized || entry?.phoneNumber?.id || "";
      const phoneDigits = String(phoneId).replace(/\D/g, "");
      if (phoneDigits) {
        reference = phoneDigits;
        referenceType = "PHONE";
      }
    } catch (error) {
      console.warn(
        `[LID] Nomor telepon untuk ${userChatId} belum dapat ditemukan:`,
        error.message,
      );
    }
  }

  session.userReference = reference;
  session.userReferenceType = referenceType;
  userReferenceIndex.set(reference, userChatId);
  return reference;
}

function markAutomatedOutgoing(recipient) {
  const normalizedRecipient = normalizeWhatsAppId(recipient);
  if (!normalizedRecipient) return;

  automatedOutgoingRecipients.set(
    normalizedRecipient,
    (automatedOutgoingRecipients.get(normalizedRecipient) || 0) + 1,
  );

  const cleanupTimer = setTimeout(() => {
    const remaining = automatedOutgoingRecipients.get(normalizedRecipient) || 0;
    if (remaining <= 1) automatedOutgoingRecipients.delete(normalizedRecipient);
    else automatedOutgoingRecipients.set(normalizedRecipient, remaining - 1);
  }, 5_000);
  cleanupTimer.unref?.();
}

function consumeAutomatedOutgoing(recipient) {
  const normalizedRecipient = normalizeWhatsAppId(recipient);
  const remaining = automatedOutgoingRecipients.get(normalizedRecipient) || 0;
  if (!remaining) return false;

  if (remaining === 1) automatedOutgoingRecipients.delete(normalizedRecipient);
  else automatedOutgoingRecipients.set(normalizedRecipient, remaining - 1);
  return true;
}

async function sendText(client, recipient, text) {
  try {
    await client.sendSeen(recipient);
  } catch (error) {
    console.warn(`[SEEN] Gagal menandai pesan ${recipient}:`, error.message);
  }

  try {
    await client.startTyping(recipient);
  } catch (error) {
    console.warn(
      `[TYPING] Gagal menampilkan indikator untuk ${recipient}:`,
      error.message,
    );
  }

  try {
    markAutomatedOutgoing(recipient);
    await client.sendText(recipient, text);
    return true;
  } catch (error) {
    console.error(`[SEND] Gagal mengirim ke ${recipient}:`, error.message);
    return false;
  } finally {
    try {
      await client.stopTyping(recipient);
    } catch {
      // Indikator mengetik tidak memengaruhi keberhasilan pengiriman pesan.
    }
  }
}

async function sendAdminFile(
  client,
  recipient,
  dataUrl,
  filename,
  caption,
) {
  try {
    markAutomatedOutgoing(recipient);
    await client.sendFileFromBase64(recipient, dataUrl, filename, caption);
    return true;
  } catch (error) {
    console.error(`[FILE] Gagal mengirim ke ${recipient}:`, error.message);
    return false;
  }
}

export function scheduleInactivityClosing(client, userChatId) {
  cancelInactivityClosing(userChatId);

  const lastActive = SESSION_STATUS[userChatId]?.lastActive;
  if (!lastActive) return;

  const timer = setTimeout(async () => {
    const session = SESSION_STATUS[userChatId];
    if (!session || session.lastActive !== lastActive) return;

    await sendText(client, userChatId, CLOSING_MESSAGE);
    const reference = session.userReference;
    if (reference && userReferenceIndex.get(reference) === userChatId) {
      userReferenceIndex.delete(reference);
    }
    delete SESSION_STATUS[userChatId];
    inactivityTimers.delete(userChatId);
  }, INACTIVITY_TIMEOUT_MS);

  timer.unref?.();
  inactivityTimers.set(userChatId, timer);
}

function cancelInactivityClosing(userChatId) {
  const existingTimer = inactivityTimers.get(userChatId);
  if (existingTimer) clearTimeout(existingTimer);
  inactivityTimers.delete(userChatId);
}

function clearAdminResponseTimer(userChatId) {
  const existingTimer = adminResponseTimers.get(userChatId);
  if (existingTimer) clearTimeout(existingTimer);
  adminResponseTimers.delete(userChatId);
}

function cancelAdminResponseTracking(userChatId) {
  clearAdminResponseTimer(userChatId);
  const session = SESSION_STATUS[userChatId];
  if (session) session.awaitingAdminReply = false;
}

function markConsultationAnswered(client, userChatId, answeredBy) {
  const session = SESSION_STATUS[userChatId];
  if (!session || session.option !== "2") return false;

  cancelAdminResponseTracking(userChatId);
  session.consultationStatus = CONSULTATION_STATUS.ANSWERED;
  session.answeredAt = Date.now();
  session.answeredBy = answeredBy;
  session.lastActive = Date.now();
  scheduleInactivityClosing(client, userChatId);
  return true;
}

function adminReplyInstructions(reference) {
  return [
    "Balas teks dengan format:",
    `*BALAS ${reference} pesan Anda*`,
    "",
    "Untuk mengirim PDF/Excel/CSV, kirim dokumen dengan caption:",
    `*BALAS ${reference}*`,
    "Caption boleh ditambah catatan setelah nomor pengguna.",
  ].join("\n");
}

async function notifyAdminReminder(
  client,
  userChatId,
  userMessage,
  isEscalation = false,
) {
  const reference = consultationReference(userChatId);
  const heading = isEscalation
    ? "🚨 *Eskalasi konsultasi*"
    : "⏰ *Pengingat konsultasi*";
  const escalationMinutes = Math.max(
    1,
    Math.round(
      (ADMIN_RESPONSE_TIMEOUT_MS + ADMIN_SECOND_REMINDER_TIMEOUT_MS) / 60_000,
    ),
  );
  const message = [
    heading,
    "Pengguna: " + reference,
    "Pertanyaan: " + userMessage,
    "",
    isEscalation
      ? `Pertanyaan belum dijawab setelah ${escalationMinutes} menit. Mohon admin kedua atau koordinator segera menindaklanjuti.`
      : "Mohon segera memberikan jawaban jika tersedia.",
    "",
    adminReplyInstructions(reference),
  ].join("\n");

  const recipients = isEscalation ? authorizedStaff : admins;
  await Promise.all(
    recipients.map((staff) => sendText(client, staff.chatId, message)),
  );
}

export function scheduleAdminResponseTracking(
  client,
  userChatId,
  userMessage,
) {
  clearAdminResponseTimer(userChatId);

  const session = SESSION_STATUS[userChatId];
  if (!session) return;

  const requestId = (session.adminRequestId || 0) + 1;
  session.adminRequestId = requestId;
  session.awaitingAdminReply = true;
  session.pendingQuestion = userMessage;
  session.consultationStatus = CONSULTATION_STATUS.WAITING_ADMIN;
  session.questionAt = Date.now();

  const reminderTimer = setTimeout(async () => {
    const currentSession = SESSION_STATUS[userChatId];
    if (
      !currentSession?.awaitingAdminReply ||
      currentSession.adminRequestId !== requestId
    ) {
      return;
    }

    await Promise.all([
      notifyAdminReminder(client, userChatId, userMessage),
      sendText(
        client,
        userChatId,
        ADMIN_WAITING_MESSAGE + BACK_TO_MENU,
      ),
    ]);

    const sessionAfterReminder = SESSION_STATUS[userChatId];
    if (
      !sessionAfterReminder?.awaitingAdminReply ||
      sessionAfterReminder.adminRequestId !== requestId
    ) {
      return;
    }
    sessionAfterReminder.consultationStatus =
      CONSULTATION_STATUS.FIRST_REMINDER;

    const secondReminderTimer = setTimeout(async () => {
      const sessionAtEscalation = SESSION_STATUS[userChatId];
      if (
        !sessionAtEscalation?.awaitingAdminReply ||
        sessionAtEscalation.adminRequestId !== requestId
      ) {
        return;
      }

      await Promise.all([
        notifyAdminReminder(client, userChatId, userMessage, true),
        sendText(
          client,
          userChatId,
          ADMIN_ESCALATED_MESSAGE + BACK_TO_MENU,
        ),
      ]);

      const sessionAfterEscalation = SESSION_STATUS[userChatId];
      if (
        !sessionAfterEscalation?.awaitingAdminReply ||
        sessionAfterEscalation.adminRequestId !== requestId
      ) {
        return;
      }
      sessionAfterEscalation.consultationStatus =
        CONSULTATION_STATUS.ESCALATED;

      const finalTimer = setTimeout(async () => {
        const latestSession = SESSION_STATUS[userChatId];
        if (
          !latestSession?.awaitingAdminReply ||
          latestSession.adminRequestId !== requestId
        ) {
          return;
        }

        await sendText(client, userChatId, ADMIN_UNANSWERED_MESSAGE);
        if (
          latestSession.awaitingAdminReply &&
          latestSession.adminRequestId === requestId
        ) {
          latestSession.consultationStatus = CONSULTATION_STATUS.UNANSWERED;
        }
        adminResponseTimers.delete(userChatId);
      }, ADMIN_FINAL_TIMEOUT_MS);

      finalTimer.unref?.();
      adminResponseTimers.set(userChatId, finalTimer);
    }, ADMIN_SECOND_REMINDER_TIMEOUT_MS);

    secondReminderTimer.unref?.();
    adminResponseTimers.set(userChatId, secondReminderTimer);
  }, ADMIN_RESPONSE_TIMEOUT_MS);

  reminderTimer.unref?.();
  adminResponseTimers.set(userChatId, reminderTimer);
}

export async function notifyAdmins(client, userChatId, userMessage = "") {
  const reference = consultationReference(userChatId);
  const message = userMessage
    ? `📨 *Pesan konsultasi baru*
Pengguna: ${reference}
Pesan: ${userMessage}

${adminReplyInstructions(reference)}`
    : `🔔 *Permintaan konsultasi baru*
Pengguna: ${reference}
Pengguna sedang menulis pertanyaannya.

${adminReplyInstructions(reference)}`;

  const results = await Promise.all(
    admins.map((admin) => sendText(client, admin.chatId, message)),
  );
  return results.filter(Boolean).length;
}

export async function handleAdminMessage(client, adminChatId, body) {
  const match = body.match(/^balas\s+(\d+)\s+([\s\S]+)$/i);
  if (!match) {
    await sendText(
      client,
      adminChatId,
      "Format balasan belum benar. Gunakan: *BALAS nomor_pengguna pesan Anda*",
    );
    return;
  }

  const [, userNumber, reply] = match;
  const userChatId = findUserChatId(userNumber);
  const session = SESSION_STATUS[userChatId];

  if (!session || session.option !== "2") {
    await sendText(
      client,
      adminChatId,
      `Sesi konsultasi untuk ${userNumber} tidak ditemukan atau sudah ditutup.`,
    );
    return;
  }

  const delivered = await sendText(
    client,
    userChatId,
    `👤 *Admin PST ${BPS_NAME}*
${reply}${BACK_TO_MENU}`,
  );

  if (delivered) {
    markConsultationAnswered(client, userChatId, "NOMOR_ADMIN");
  }

  await sendText(
    client,
    adminChatId,
    delivered
      ? `Balasan berhasil dikirim ke ${userNumber}. Status: ${CONSULTATION_STATUS.ANSWERED}.`
      : `Balasan gagal dikirim ke ${userNumber}.`,
  );
}

export async function handleAdminFileMessage(client, adminChatId, message) {
  const command = String(message.caption || message.body || "").trim();
  const match = command.match(/^balas\s+(\d+)(?:\s+([\s\S]+))?$/i);

  if (!match) {
    await sendText(
      client,
      adminChatId,
      "Caption file belum benar. Gunakan: *BALAS nomor_pengguna* (boleh ditambah catatan).",
    );
    return;
  }

  const [, userNumber, note = ""] = match;
  const userChatId = findUserChatId(userNumber);
  const session = SESSION_STATUS[userChatId];

  if (!session || session.option !== "2") {
    await sendText(
      client,
      adminChatId,
      `Sesi konsultasi untuk ${userNumber} tidak ditemukan atau sudah ditutup.`,
    );
    return;
  }

  const filename = String(
    message.filename || message.fileName || "dokumen",
  ).trim();
  const mimetype = String(message.mimetype || "").toLowerCase();
  const extension = filename.split(".").pop()?.toLowerCase();
  const supportedByExtension = ["pdf", "xls", "xlsx", "csv"].includes(
    extension,
  );

  if (!SUPPORTED_ADMIN_FILES.has(mimetype) && !supportedByExtension) {
    await sendText(
      client,
      adminChatId,
      "Jenis file belum didukung. Gunakan dokumen PDF, XLS, XLSX, atau CSV.",
    );
    return;
  }

  if (Number(message.size || 0) > MAX_ADMIN_FILE_SIZE_BYTES) {
    await sendText(
      client,
      adminChatId,
      `Ukuran file terlalu besar. Maksimal ${Math.round(MAX_ADMIN_FILE_SIZE_BYTES / 1024 / 1024)} MB.`,
    );
    return;
  }

  try {
    const buffer = await client.decryptFile(message);
    const mediaType = mimetype || "application/octet-stream";
    const dataUrl = `data:${mediaType};base64,${buffer.toString("base64")}`;
    const caption = [
      `👤 *Admin PST ${BPS_NAME}*`,
      note.trim(),
      BACK_TO_MENU.trim(),
    ]
      .filter(Boolean)
      .join("\n");
    const delivered = await sendAdminFile(
      client,
      userChatId,
      dataUrl,
      filename,
      caption,
    );

    if (delivered) {
      markConsultationAnswered(client, userChatId, "FILE_ADMIN");
    }

    await sendText(
      client,
      adminChatId,
      delivered
        ? `File berhasil dikirim ke ${userNumber}. Status: ${CONSULTATION_STATUS.ANSWERED}.`
        : `File gagal dikirim ke ${userNumber}.`,
    );
  } catch (error) {
    console.error(`[FILE] Gagal membaca file dari ${adminChatId}:`, error.message);
    await sendText(
      client,
      adminChatId,
      "File gagal dibaca. Silakan kirim ulang dokumen tersebut.",
    );
  }
}

export function handleOutgoingBotMessage(client, message) {
  if (!message.fromMe || message.isGroupMsg) return false;

  const userChatId = normalizeWhatsAppId(message.to);
  if (!userChatId || consumeAutomatedOutgoing(userChatId)) return false;

  const session = SESSION_STATUS[userChatId];
  if (
    !session ||
    session.option !== "2" ||
    !session.awaitingAdminReply
  ) {
    return false;
  }

  const answered = markConsultationAnswered(
    client,
    userChatId,
    "NOMOR_CHATBOT",
  );
  if (answered) {
    console.log(
      `[KONSULTASI] ${consultationReference(userChatId)} dijawab langsung dari nomor chatbot.`,
    );
  }
  return answered;
}

async function openConsultation(client, userChatId) {
  if (admins.length === 0) {
    SESSION_STATUS[userChatId].option = "0";
    SESSION_STATUS[userChatId].consultationStatus =
      CONSULTATION_STATUS.DELIVERY_FAILED;
    await sendText(
      client,
      userChatId,
      ADMIN_NOT_CONFIGURED_MESSAGE + BACK_TO_MENU,
    );
    return;
  }

  const notifiedAdminCount = await notifyAdmins(client, userChatId);

  if (notifiedAdminCount === 0) {
    SESSION_STATUS[userChatId].option = "0";
    SESSION_STATUS[userChatId].consultationStatus =
      CONSULTATION_STATUS.DELIVERY_FAILED;
    await sendText(
      client,
      userChatId,
      ADMIN_DELIVERY_FAILED_MESSAGE + BACK_TO_MENU,
    );
    return;
  }

  SESSION_STATUS[userChatId].option = "2";
  SESSION_STATUS[userChatId].consultationStatus =
    CONSULTATION_STATUS.WAITING_QUESTION;
  await sendText(client, userChatId, MENU_MESSAGES["2"] + BACK_TO_MENU);
}

export async function handleUserMessage(client, message) {
  const userChatId = message.from;
  const body = message.body.trim();
  const normalizedBody = body.toLowerCase();
  const isNewSession = !SESSION_STATUS[userChatId];

  if (isNewSession) {
    SESSION_STATUS[userChatId] = { option: "0", lastActive: Date.now() };
  }
  SESSION_STATUS[userChatId].lastActive = Date.now();
  await registerUserReference(client, userChatId);
  cancelInactivityClosing(userChatId);

  if (normalizedBody === "0" || normalizedBody === "menu") {
    cancelAdminResponseTracking(userChatId);
    SESSION_STATUS[userChatId].option = "0";
    SESSION_STATUS[userChatId].consultationStatus =
      CONSULTATION_STATUS.COMPLETED;
    await sendText(client, userChatId, HOME_MESSAGE);
    scheduleInactivityClosing(client, userChatId);
    return;
  }

  if (isNewSession && !VALID_OPTIONS.includes(normalizedBody)) {
    await sendText(client, userChatId, HOME_MESSAGE);
    scheduleInactivityClosing(client, userChatId);
    return;
  }

  if (SESSION_STATUS[userChatId].option === "2") {
    cancelAdminResponseTracking(userChatId);
    const notifiedAdminCount = await notifyAdmins(client, userChatId, body);
    const response = notifiedAdminCount
      ? "✅ Pertanyaan Anda sudah diteruskan kepada admin. Mohon menunggu balasan."
      : "Mohon maaf, pesan belum berhasil diteruskan. Silakan coba kembali nanti.";
    await sendText(client, userChatId, response + BACK_TO_MENU);
    if (notifiedAdminCount > 0) {
      scheduleAdminResponseTracking(client, userChatId, body);
    } else {
      SESSION_STATUS[userChatId].consultationStatus =
        CONSULTATION_STATUS.DELIVERY_FAILED;
    }
    return;
  }

  if (!VALID_OPTIONS.includes(normalizedBody)) {
    await sendText(client, userChatId, WRONG_COMMAND + HOME_MESSAGE);
    scheduleInactivityClosing(client, userChatId);
    return;
  }

  if (normalizedBody === "2") {
    await openConsultation(client, userChatId);
    return;
  }

  SESSION_STATUS[userChatId].option = "0";
  await sendText(
    client,
    userChatId,
    MENU_MESSAGES[normalizedBody] + BACK_TO_MENU,
  );
  scheduleInactivityClosing(client, userChatId);
}

async function start(client) {
  console.log(`[BOT] Aktif. ${admins.length} admin terdaftar.`);

  client.onAnyMessage((message) => {
    handleOutgoingBotMessage(client, message);
  });

  client.onMessage(async (message) => {
    if (message.isGroupMsg || message.timestamp < serverOnlineTime) return;
    if (message.type === "e2e_notification") return;

    if (isAdmin(message.from)) {
      if (message.type === "chat" && message.body) {
        await handleAdminMessage(client, message.from, message.body.trim());
        return;
      }

      if (message.type === "document") {
        await handleAdminFileMessage(client, message.from, message);
        return;
      }

      await sendText(
        client,
        message.from,
        "Jenis pesan belum didukung. Kirim balasan teks atau dokumen PDF/Excel/CSV.",
      );
      return;
    }

    if (!message.body) return;

    if (message.type !== "chat") {
      await sendText(client, message.from, UNSUPPORTED_TYPE_MESSAGE);
      return;
    }

    await handleUserMessage(client, message);
  });
}

const DISCONNECTED_STATES = new Set([
  "UNPAIRED",
  "UNPAIRED_IDLE",
  "CONFLICT",
  "UNLAUNCHED",
  "DISCONNECTED",
]);

export function runBot() {
  const usePairingCode = LOGIN_METHOD.toLowerCase() === "code";
  const useHeadlessBrowser = HEADLESS.toLowerCase() !== "false";
  const pairing = createPairingServer({
    port: Number(PORT_WEB) || 80,
    useLinkCode: usePairingCode,
    bpsName: BPS_NAME,
  });

  return wppconnect
    .create({
      session: BOT_NAME,
      autoClose: 0,
      deviceSyncTimeout: 180000,
      injectionTimeout: 180000,
      headless: useHeadlessBrowser,
      useChrome: true,
      logQR: true,
      phoneNumber: usePairingCode ? BOT_NUMBER : undefined,
      catchLinkCode: (code) => {
        console.log("\n[KODE PAIRING] Masukkan kode berikut di WhatsApp: " + code + "\n");
        pairing.setLinkCode(code);
      },
      catchQR: (base64QR, asciiQR, attempt) => {
        console.log("\n[QR] Percobaan ke-" + attempt + "\n" + asciiQR + "\n");
        pairing.setQR(base64QR);
      },
      statusFind: (status, session) => {
        console.log("[" + session + "] Status koneksi: " + status);
      },
      protocolTimeout: 120000,
      puppeteerOptions: {
        executablePath: process.env.CHROME_PATH || defaultChromePath,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
        ],
      },
    })
    .then((client) => {
      pairing.setConnected();

      if (typeof client.onStateChange === "function") {
        client.onStateChange((state) => {
          console.log(`[WPP] State changed: ${state}`);
          if (state === "CONNECTED") {
            pairing.setConnected();
          } else if (DISCONNECTED_STATES.has(state)) {
            pairing.setDisconnected();
          }
        });
      }

      return start(client);
    })
    .catch((error) => {
      pairing.setDisconnected();
      const detail = error instanceof Error ? error.stack : String(error);
      console.error("[BOT] Gagal menjalankan chatbot:", detail);
      console.error(
        "[BOT] Jika status login rusak, hentikan proses lalu jalankan npm run reset-session.",
      );
      process.exitCode = 1;
    });
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runBot();
}
