import fs from 'node:fs';
import path from 'node:path';

const csvPath = '/Users/hsk/bengkel-las/master_coa/coa_master.csv';
const raw = fs.readFileSync(csvPath, 'utf8');
const text = raw.replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
const header = lines[0].split(',').map(h => h.trim());
console.log('Header:', header);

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
console.log('Data rows:', rows.length);
console.log('First:', rows[0]);
console.log('Last:', rows[rows.length - 1]);

function sqlStr(s: string): string {
  return "'" + String(s ?? '').replace(/'/g, "''") + "'";
}
const vals = rows.map(r => {
  const [code, name, type, nb, parent, postable, status, notes] = r;
  const pgType = (type === 'CONTRA_ASSET' ? 'asset' : type.toLowerCase());
  const pgNb = nb.toLowerCase();
  const pgParent = parent ? sqlStr(parent) : 'NULL';
  const pgPostable = postable === 'YES';
  const pgStatus = status;
  const pgActive = status === 'ACTIVE' ? 'true' : 'false';
  const pgNotes = notes ? sqlStr(notes) : 'NULL';
  return `(${sqlStr(code)},${sqlStr(name)},'${pgType}','${pgNb}',${pgParent},${pgPostable},'${pgStatus}',${pgNotes},${pgActive})`;
});
fs.writeFileSync('/Users/hsk/bengkel-las/master_coa/coa_inserts.sql', vals.join(',\n'));
console.log('Wrote inserts file, lines:', vals.length);
