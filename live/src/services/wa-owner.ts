import { query } from '../lib/db';
import { todayIso } from '../server/http';
import { getIncomeStatement, getCashAndBankBalance } from './reports';
import { getStockBalances } from './stock';
import type { WaContact, WaConversation } from './wa-store';
import type { WahaInbound } from './wa-inbound';
import type { WaIntent } from './wa-ai';

export function ownerQuestion(body: string) {
  const text = body.toLowerCase().trim().replace(/[?!.]+$/, '').replace(/\s+/g, ' ')
    .replace(/^((tolong|mohon|cek|lihat|tampilkan|berapa sih|berapa|bagaimana|gimana|apa saja|apa aja|ada|sekarang) )+/, '')
    .replace(/( (sekarang|saat ini|hari ini|berapa|ya|dong|nih|saja|aja))+$/, '');
  if (/^(menu owner|menu erp|bantuan erp)$/.test(text)) return 'menu';
  if (/^(daftar |list |jumlah )?(proyek|project|projek)( (apa|yang|aktif|berjalan|masih|sedang|ada|saja|aja|berlangsung))*$/.test(text)) return 'projects';
  if (/^(total )?(isi |saldo |posisi )?(kas( tunai)?( (dan |& )?bank)?|bank|uang kas|kas di bank)( kita)?$/.test(text)) return 'cash';
  if (/^(laba( rugi| bersih)?|rugi laba|profit|keuntungan)( bulan ini)?$/.test(text)) return 'profit';
  if (/^(total |saldo |daftar )?piutang( pelanggan)?$/.test(text)) return 'ar_check';
  if (/^(total |saldo |daftar )?h?utang( supplier)?$/.test(text)) return 'ap_check';
  if (/^(stok|stock|persediaan)( barang| menipis| minimum)?$/.test(text)) return 'inventory';
  if (/^(stok|stock|persediaan) .+/.test(text) && !/\b(masuk|keluar|tambah|kurangi|ubah)\b/.test(text)) return 'stock_check';
  if (/^(status|progres|progress|biaya|margin) (project|proyek|projek) .+/.test(text))
    return /^(biaya|margin)/.test(text) ? 'cost_report' : 'project_status';
  return null;
}

export async function verifiedOwner(contact: WaContact, conv: WaConversation, msg: WahaInbound) {
  const phone = process.env.WA_OWNER_PHONE;
  if (!phone || !/^628\d{7,12}$/.test(phone) || phone !== contact.phone || phone !== conv.phone ||
      phone !== msg.phone || !contact.is_active || contact.contact_type !== 'internal' || !contact.user_id ||
      conv.contact_id !== contact.id || !conv.ai_enabled || !msg.waMessageId || msg.waMessageId.startsWith('waha-') ||
      !['chat','text','conversation','extendedtextmessage'].includes(msg.msgType) ||
      !Number.isFinite(+msg.timestamp) || Math.abs(Date.now() - +msg.timestamp) > 300000 ||
      !/^\d+(:\d+)?@(s\.whatsapp\.net|c\.us)$/.test(msg.fromJid) || msg.fromJid.split(/[:@]/)[0] !== phone) return false;
  const result = await query(`SELECT 1 FROM wa_contacts c
    JOIN users u ON u.id=c.user_id JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
    JOIN wa_conversations v ON v.contact_id=c.id
    WHERE c.id=$1 AND u.id=$2 AND c.phone=$3 AND c.is_active AND c.contact_type='internal'
      AND u.is_active AND r.code='owner' AND v.id=$4 AND v.phone=c.phone AND v.ai_enabled LIMIT 1`,
    [contact.id, contact.user_id, phone, conv.id]);
  return result.rows.length === 1;
}

const money = (n: number) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
export async function ownerAnswer(kind: NonNullable<ReturnType<typeof ownerQuestion>>, body: string,
  lookup: (intent: WaIntent, text: string, data: Record<string, unknown>) => Promise<{reply:string}>) {
  const today = todayIso();
  switch (kind) {
    case 'menu':
      return 'Menu Owner • baca saja\nProyek aktif\nStatus proyek PRJ-2026-001\nSaldo kas dan bank\nTotal piutang\nTotal utang\nStok menipis\nStok besi hollow\nLaba rugi bulan ini';
    case 'projects': {
      const { rows } = await query<{project_code:string; name:string; progress_percent:string; total:string}>(`
        SELECT project_code, left(name,100) AS name, progress_percent, count(*) OVER() AS total
        FROM projects WHERE status='active' ORDER BY project_code LIMIT 20`);
      if (!rows.length) return 'Belum ada proyek aktif per ' + today + '. Draf dan proyek ditunda tidak dihitung.';
      return ['Proyek aktif per ' + today + ' • ' + rows[0].total,
        ...rows.map(p => '• ' + p.project_code + ' — ' + p.name + ' (' + Number(p.progress_percent ?? 0) + '%)'),
        ...(Number(rows[0].total)>rows.length ? ['Menampilkan 20 pertama. Lihat selengkapnya di ERP.'] : [])].join('\n');
    }
    case 'cash': {
      const b = await getCashAndBankBalance();
      return ['Saldo jurnal terposting • ' + today, 'Kas tunai ' + money(b.kas), 'Bank ' + money(b.bank), 'Total ' + money(b.total)].join('\n');
    }
    case 'profit': {
      const from = today.slice(0,8)+'01';
      const p = await getIncomeStatement(from,today);
      return ['Laba rugi ' + from + ' s.d. ' + today, 'Pendapatan ' + money(p.totalRevenue),
        'Beban ' + money(p.totalExpense), (p.netIncome < 0 ? 'Rugi ' : 'Laba bersih ') + money(Math.abs(p.netIncome))].join('\n');
    }
    case 'inventory': {
      const rows = await getStockBalances();
      const low = rows.filter(b => b.low);
      return ['Stok • ' + today, 'Nilai persediaan ' + money(rows.reduce((s,b)=>s+b.value,0)),
        'Menipis per gudang • ' + low.length,
        ...low.slice(0,12).map(b=>'• '+b.itemName+' / '+b.warehouseName+' — '+b.quantity+' '+b.unit),
        ...(low.length>12 ? ['Lihat sisanya di ERP.'] : [])].join('\n');
    }
    default: return (await lookup(kind,body,{})).reply;
  }
}
