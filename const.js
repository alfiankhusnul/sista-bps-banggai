import "dotenv/config";

const DEFAULT_LINKS = {
  sista: "https://sista.bpsbanggai.id",
  silastik: "https://silastik.bps.go.id",
  romantik: "https://romantik.web.bps.go.id",
  pengaduan: "https://www.lapor.go.id",
};

export const {
  BOT_NAME = "pst-bps-banggai",
  BOT_NUMBER,
  HEADLESS = "true",
  LOGIN_METHOD = "code",
  PORT_WEB = "80",
  SISTA_URL = DEFAULT_LINKS.sista,
  SILASTIK_URL = DEFAULT_LINKS.silastik,
  ROMANTIK_URL = DEFAULT_LINKS.romantik,
  PENGADUAN_URL = DEFAULT_LINKS.pengaduan,
} = process.env;

export const BPS_NAME =
  process.env.BPS_NAME?.trim() || "BPS KABUPATEN BANGGAI";

/**
 * Mendukung dua format PEGAWAI_NUMBER:
 * - [{"name":"Admin PST","number":"628123456789"}]
 * - 628123456789,628987654321
 */
export function parseAdminNumbers(value = "") {
  if (!value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .map((admin, index) => {
        if (typeof admin === "string") {
          return { name: `Admin ${index + 1}`, number: admin };
        }

        return {
          name: admin.name || `Admin ${index + 1}`,
          number: admin.number,
        };
      })
      .filter((admin) => admin.number);
  } catch {
    return value
      .split(",")
      .map((number, index) => ({
        name: `Admin ${index + 1}`,
        number: number.trim(),
      }))
      .filter((admin) => admin.number);
  }
}

export const ADMIN_NUMBERS = parseAdminNumbers(process.env.PEGAWAI_NUMBER);
export const COORDINATOR_NUMBERS = parseAdminNumbers(
  process.env.KOORDINATOR_NUMBER,
);
export const VALID_OPTIONS = ["1", "2", "3", "4", "5"];
export const SESSION_STATUS = Object.create(null);
export const CONSULTATION_STATUS = Object.freeze({
  WAITING_QUESTION: "MENUNGGU_PERTANYAAN",
  WAITING_ADMIN: "MENUNGGU_ADMIN",
  FIRST_REMINDER: "PENGINGAT_PERTAMA",
  ESCALATED: "DIESKALASI",
  UNANSWERED: "BELUM_TERJAWAB",
  ANSWERED: "DIJAWAB",
  COMPLETED: "SELESAI",
  DELIVERY_FAILED: "GAGAL_DITERUSKAN",
});

const configuredMaxAdminFileSize = Number(
  process.env.MAX_ADMIN_FILE_SIZE_MB || 16,
);
export const MAX_ADMIN_FILE_SIZE_BYTES =
  Number.isFinite(configuredMaxAdminFileSize) && configuredMaxAdminFileSize > 0
    ? configuredMaxAdminFileSize * 1024 * 1024
    : 16 * 1024 * 1024;

const configuredTimeout = Number(
  process.env.INACTIVITY_TIMEOUT_MS ||
  Number(process.env.INACTIVITY_TIMEOUT_MINUTES || 5) * 60_000,
);
export const INACTIVITY_TIMEOUT_MS =
  Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? configuredTimeout
    : 300_000;

const configuredAdminResponseTimeout = Number(
  process.env.ADMIN_RESPONSE_TIMEOUT_MS ||
  Number(process.env.ADMIN_RESPONSE_TIMEOUT_MINUTES || 10) * 60_000,
);
export const ADMIN_RESPONSE_TIMEOUT_MS =
  Number.isFinite(configuredAdminResponseTimeout) &&
    configuredAdminResponseTimeout > 0
    ? configuredAdminResponseTimeout
    : 600_000;

const configuredSecondReminderTimeout = Number(
  process.env.ADMIN_SECOND_REMINDER_TIMEOUT_MS ||
  Number(process.env.ADMIN_SECOND_REMINDER_TIMEOUT_MINUTES || 10) * 60_000,
);
export const ADMIN_SECOND_REMINDER_TIMEOUT_MS =
  Number.isFinite(configuredSecondReminderTimeout) &&
    configuredSecondReminderTimeout > 0
    ? configuredSecondReminderTimeout
    : 600_000;

const configuredAdminFinalTimeout = Number(
  process.env.ADMIN_FINAL_TIMEOUT_MS ||
  Number(process.env.ADMIN_FINAL_TIMEOUT_MINUTES || 10) * 60_000,
);
export const ADMIN_FINAL_TIMEOUT_MS =
  Number.isFinite(configuredAdminFinalTimeout) &&
    configuredAdminFinalTimeout > 0
    ? configuredAdminFinalTimeout
    : 600_000;

export const BACK_TO_MENU = "\n\nKetik *0* untuk kembali ke menu utama.";
export const UNSUPPORTED_TYPE_MESSAGE =
  "Mohon maaf, chatbot hanya mendukung pesan teks." + BACK_TO_MENU;
export const WRONG_COMMAND =
  "Mohon maaf, pilihan tidak dikenali. Ketik angka *1–5*.\n\n";
export const ADMIN_NOT_CONFIGURED_MESSAGE =
  "Mohon maaf, layanan konsultasi belum tersedia. Silakan coba kembali nanti.";
export const ADMIN_DELIVERY_FAILED_MESSAGE =
  "Mohon maaf, permintaan konsultasi belum berhasil diteruskan kepada admin. Silakan coba kembali beberapa saat lagi.";
export const ADMIN_WAITING_MESSAGE = [
  "⏳ *Admin belum merespons.*",
  "",
  "Pertanyaan Anda masih berada dalam antrean konsultasi. Pengingat sudah dikirimkan kepada admin dan Anda tidak perlu mengirim ulang pertanyaan.",
].join("\n");
export const ADMIN_ESCALATED_MESSAGE = [
  "⚠️ *Admin belum merespons.*",
  "",
  "Pengingat kedua sudah dikirim dan pertanyaan Anda telah diteruskan kepada koordinator. Mohon menunggu petugas menghubungi Anda.",
].join("\n");
export const ADMIN_UNANSWERED_MESSAGE = [
  "Mohon maaf atas keterlambatan layanan.",
  "",
  "Pertanyaan Anda belum berhasil dijawab oleh petugas. Silakan mengunjungi",
  `PST ${BPS_NAME} atau menunggu petugas menghubungi Anda kembali.`,
  "",
  "Ketik 0 untuk kembali ke menu utama.",
].join("\n");

export const CLOSING_MESSAGE = [
  "*Terima kasih telah menggunakan layanan kami!* 🙏",
  "",
  `Bantu ${BPS_NAME} meningkatkan kualitas layanan data dengan berpartisipasi dalam Survei Kebutuhan Data 2026 📊`,
  "",
  "🎯 Survei ini bertujuan untuk:",
  "• Memahami kebutuhan data masyarakat",
  "• Menilai kepuasan terhadap layanan data BPS",
  "",
  "💡 Masukan Anda sangat berharga untuk mewujudkan data yang lebih relevan, akurat, dan bermanfaat bagi berbagai keperluan.",
  "",
  "*Silakan isi e-form melalui tautan berikut:*",
  "🔗 https://skd.bps.go.id/skd/s/7202",
  "",
  "Mari bersama wujudkan data yang lebih baik untuk Indonesia!",
].join("\n");

export const HOME_MESSAGE = `📊 *Halo, Sahabat Data!*
Selamat datang di layanan PST ${BPS_NAME}.

Silakan pilih layanan berikut:

1. Sistem Informasi Statistik Terintegrasi AI (SISTA)
2. Konsultasi Statistik
3. Penjualan Produk Statistik
4. Rekomendasi Statistik
5. Layanan Pengaduan

Ketik angka *1–5* sesuai layanan yang dibutuhkan.`;

export const MENU_MESSAGES = {
  "1": `🤖 *SISTA*
Silakan kunjungi Sistem Informasi Statistik Terintegrasi AI:
🔗 ${SISTA_URL}`,

  "2": `💬 *Konsultasi Statistik*
Permintaan Anda akan diteruskan kepada admin PST ${BPS_NAME}.

Silakan tuliskan pertanyaan atau kebutuhan data Anda. Admin akan membalas pada jam layanan:
Senin–Kamis: 08.00–15.30 WITA
Jumat: 08.00–16.00 WITA

Pesan di luar jam layanan akan dibalas pada hari kerja berikutnya.`,

  "3": `🛒 *Penjualan Produk Statistik*
Silakan kunjungi SILASTIK untuk memperoleh data mikro, publikasi, dan peta digital Wilkerstat:
🔗 ${SILASTIK_URL}`,

  "4": `📑 *Rekomendasi Statistik*
Ajukan rekomendasi kegiatan statistik melalui ROMANTIK:
🔗 ${ROMANTIK_URL}`,

  "5": `📢 *Layanan Pengaduan*
Sampaikan pengaduan melalui SP4N-LAPOR!:
🔗 ${PENGADUAN_URL}

Pengaduan langsung juga dapat disampaikan di ${BPS_NAME}, Jl. S. Parman No. 27, Luwuk.`,
};
