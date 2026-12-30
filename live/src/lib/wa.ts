/**
 * Utilitas WhatsApp: normalisasi nomor Indonesia dan pembuat tautan wa.me.
 * Tidak memakai API berbayar — tautan membuka web.whatsapp.com / aplikasi WhatsApp
 * dengan pesan yang sudah terisi (nomor Workshop Sakira +62 859-4400-0054).
 */

export function normalizePhone(raw: string | null | undefined, defaultCountry = '62'): string {
  let digits = String(raw ?? '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) digits = defaultCountry + digits.slice(1);
  else if (digits.startsWith('8')) digits = defaultCountry + digits;
  else if (digits.startsWith('62')) {
    // ok
  } else if (digits.startsWith('620')) digits = defaultCountry + digits.slice(3);
  return digits;
}

export function waLink(phone: string | null | undefined, message: string): string {
  const num = normalizePhone(phone);
  const base = num ? `https://wa.me/${num}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(message)}`;
}

/** Tautan buka WhatsApp Web (desktop) untuk nomor tertentu. */
export function waWebLink(phone: string | null | undefined, message: string): string {
  const num = normalizePhone(phone);
  return `https://web.whatsapp.com/send?phone=${num}&text=${encodeURIComponent(message)}`;
}
