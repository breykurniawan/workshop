import fs from 'node:fs';
import path from 'node:path';

const csvPath = '/Users/hsk/bengkel-las/master_coa/coa_master.csv';
const raw = fs.readFileSync(csvPath, 'utf8');
const text = raw.replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
const header = lines[0].split(',').map(h => h.trim());
function parseLine(l: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (ch === '"') {
      if (inQ && i + 1 < l.length && l[i + 1] === '"') { cur += '"'; i++; continue; }
      inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      cols.push(cur); cur = '';
    } else cur += ch;
  }
  cols.push(cur);
  return cols.map(c => c.trim());
}
const rows = lines.slice(1).map(parseLine);
// rows length should be 264
console.log('Rows parsed:', rows.length);

// Map CSV row to account INSERT VALUES (8 columns: code, name, type_lower, nb_lower, parent, is_postable, status, notes)
function rowToVal(r: string[]): string {
  const [code, name, type, nb, parent, postable, status, notes] = r;
  // type: lower-case, CONTRA_ASSET -> asset
  let pgType = type.toLowerCase();
  if (pgType === 'contra_asset') pgType = 'asset';
  // normal_balance: lower-case DEBIT/CREDIT
  let pgNb = nb.toLowerCase();
  // parent_code: if empty, NULL; else quoted string
  let pgParent = parent ? `'${parent.replace(/'/g, "''")}'` : 'NULL';
  // is_postable: YES -> true, otherwise false. CSV YES/NO
  let pgPostable = postable === 'YES';
  // status
  let pgStatus = status;
  // notes: if empty, NULL
  let pgNotes = notes ? `'${notes.replace(/'/g, "''")}'` : 'NULL';
  return `(${sqlStr(code)},${sqlStr(name)},'${pgType}','${pgNb}',${pgParent},${pgPostable},'${pgStatus}',${pgNotes})`;
}
function sqlStr(s: string): string {
  return "'" + String(s ?? '').replace(/'/g, "''") + "'";
}
const vals = rows.map(rowToVal);
// Write to file
fs.writeFileSync('/Users/hsk/bengkel-las/master_coa/coa_accounts_inserts.sql', vals.join(',\n') + ';\n');
console.log('Wrote account inserts:', vals.length);

// Also output a PL/pgSQL block that inserts into accounts via temp table for reference
// We'll just output raw SQL later.
