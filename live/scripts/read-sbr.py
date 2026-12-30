import zipfile,glob,xml.etree.ElementTree as E,re,sys
import hashlib,json
from pathlib import Path
file=Path(__file__).resolve().parents[3]/'RAB_ PROYEK_ SINERGI BANGUN RUANG 2909.xlsx'
digest=hashlib.sha256(file.read_bytes()).hexdigest()
if digest!='0ebe4ed27fce73f069d75a0dbef56d7e08ac0013fc802fcea7283bb9d1078c23':
 raise ValueError('Versi Excel berbeda. Periksa kembali pemetaan sebelum impor.')
z=zipfile.ZipFile(file)
def read(p):return E.fromstring(z.read('xl/'+p+'.xml'))

ss=[''.join(t.text or '' for t in s.findall('.//{*}t')) for s in read('sharedStrings')]
def rows(i):
 for r in read('worksheets/sheet%d'%i).findall('.//{*}row'):
  d={}
  for c in r.findall('{*}c'):
   v=c.findtext('{*}v')
   if not v:continue
   if c.get('t')=='s':v=ss[int(v)]
   if v.strip():d[re.sub('[0-9]','',c.get('r'))]=v.strip()
  if d:yield int(r.get('r')),d

cost=dict(rows(1))
deal=dict(rows(3))
lines=[]
for i in range(6,20):
 r=deal[i]
 qty=round(float(r['D']),3)
 price=round(float(r['E']),2)
 total=round(float(r['G']),2)
 if abs(qty*price-total)>.01: raise ValueError('Periksa baris '+str(i))
 lines.append(dict(description=r['B'],unit=r['C'],quantity=qty,unit_price=price,total_price=total))
budget=[]
for i in [*range(11,17),*range(21,27)]:
 r=cost[i]
 labor=i<20
 budget.append(dict(description=r['B'],line_type='upah' if labor else 'consumable',
  quantity=int(r['C'])*(int(r['E']) if labor else 1),unit='OH' if labor else r['D'],
  unit_cost=int(r['D' if labor else 'E']),total_cost=int(r['F']),
  spec=(r['C']+' orang × '+r['E']+' hari' if labor else r.get('G'))))
invoices=[]
for i,date in enumerate(['2026-10-01','2026-11-07','2026-12-07'],4):
 r=dict(rows(i))
 for j,line in enumerate(lines):
  if abs(float(r[j+12]['F'])-line['total_price'])>.01: raise ValueError('Invoice berbeda')
 invoices.append(dict(number=r[2]['A'].split(':')[-1].strip(),date=date,percent=15 if i==6 else 40,
  source_customer=r[6]['A'],amounts=[round(float(r[n]['F']),6) for n in range(33,37)]))
print(json.dumps(dict(hash=digest,contact=cost[2]['A'].split('Up. ')[1].rstrip(')'),ref=cost[3]['A'].split('No. ')[1],
 lines=lines,budget=budget,invoices=invoices,original=int(cost[5]['E']),
 figures=[round(float(deal[n]['G']),6) for n in range(20,27)])))
