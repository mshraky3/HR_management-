/**
 * The employee card as one image (85.6 × 54 mm at 300 dpi), drawn on a canvas so the same picture is
 * shown on screen, saved to the phone, and printed. The canvas shapes Arabic natively.
 */
import QRCode from 'qrcode';

const WIDTH = 1011;
const HEIGHT = 638;
const FONT = 'Cairo, "Segoe UI", sans-serif';
const BRAND = '#215f9a';
const INK = '#0f172a';
const MUTED = '#475569';

export const formUrl = (code) => `${window.location.origin}/r/${code}`;
export const cardUrl = (code) => `${window.location.origin}/card/${code}`;

/** Draws text right-aligned at (x, y), shrinking it until it fits `maxWidth`. */
function fitText(ctx, text, x, y, { size, weight = 400, color = INK, maxWidth }) {
  let px = size;
  do {
    ctx.font = `${weight} ${px}px ${FONT}`;
    px -= 2;
  } while (ctx.measureText(text).width > maxWidth && px > 16);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, maxWidth);
}

async function loadFonts() {
  if (!document.fonts?.load) return;
  const sample = 'بطاقة Card 0123';
  await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 32px Cairo`, sample))).catch(() => {});
}

/** card: { code, name, job_title, branch_name, phone_number } -> PNG data URL */
export async function drawCard(card) {
  await loadFonts();
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = BRAND;
  ctx.fillRect(0, 0, WIDTH, 140);
  fitText(ctx, card.branch_name || 'مركز الرعاية', WIDTH - 44, 90, { size: 44, weight: 700, color: '#ffffff', maxWidth: WIDTH - 88 });

  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, formUrl(card.code), { width: 340, margin: 1, errorCorrectionLevel: 'M', color: { dark: INK } });
  ctx.drawImage(qr, 40, 180, 340, 340);

  const textRight = WIDTH - 44;
  const textWidth = WIDTH - 40 - 340 - 36 - 44;
  fitText(ctx, card.name, textRight, 260, { size: 46, weight: 700, maxWidth: textWidth });
  if (card.job_title) fitText(ctx, card.job_title, textRight, 325, { size: 32, color: MUTED, maxWidth: textWidth });
  if (card.phone_number) {
    ctx.direction = 'ltr';
    fitText(ctx, card.phone_number, textRight, 390, { size: 34, weight: 700, color: BRAND, maxWidth: textWidth });
    ctx.direction = 'rtl';
  }
  fitText(ctx, 'امسح الرمز لتسجيل طفلك لدينا', textRight, 505, { size: 34, weight: 700, maxWidth: textWidth });

  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  fitText(ctx, card.code, 210, 556, { size: 28, weight: 700, color: MUTED, maxWidth: 340 });

  ctx.fillStyle = BRAND;
  ctx.fillRect(0, HEIGHT - 24, WIDTH, 24);
  return canvas.toDataURL('image/png');
}
