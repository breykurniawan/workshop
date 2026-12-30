/** Ekspor CSV (dipisah koma, aman untuk Excel Indonesia dengan BOM UTF-8). */

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  // Cegah formula injection di Excel
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))];
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
