require('dotenv/config');
const {execFileSync}=require('node:child_process');
const env=process.env;
const subject='Tes ERP Sakira '+require('node:crypto').randomUUID();
async function test(){
  if(!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(env.SMTP_USER)||env.SMTP_USER!==env.IMAP_USER)
    throw Error('Akun SMTP dan IMAP harus sama');
  await require('../src/lib/db').query('SELECT 1');
  const result=await require('../src/lib/mailer').sendMail({
    to:env.SMTP_USER,subject,text:'Uji pengiriman dan penerimaan email ERP Sakira.'
  });
  if(!result.ok) throw Error(result.uncertain?'Status kirim belum pasti. Cek folder terkirim.':'Cek log email ERP');
  console.log('SMTP menerima pesan',subject);
  execFileSync(env.IMAP_PYTHON||'python3',['-c',`
import imaplib,os,ssl,sys,time
e=os.environ
with imaplib.IMAP4_SSL(e['IMAP_HOST'],int(e['IMAP_PORT']),ssl_context=ssl.create_default_context(),timeout=12) as m:
    m.login(e['IMAP_USER'],e['IMAP_PASS'])
    for _ in range(12):
        m.select('INBOX',readonly=True)
        status,data=m.search(None,'HEADER','Subject','"'+sys.argv[1]+'"')
        if status=='OK' and data[0]:
            print('IMAP OK. Pesan ditemukan di INBOX.')
            break
        time.sleep(5)
    else: sys.exit('Pesan belum ditemukan dalam 60 detik.')
`,subject],{stdio:'inherit',timeout:90000});
}
if(require.main===module){
  Object.assign(env,{HOST:'127.0.0.1',PORT:'3100',APP_URL:'http://127.0.0.1:3100',COOKIE_SECURE:'false'});
  const {server}=require('../src/server/index');
  server.once('listening',()=>test().catch(err=>console.error('Tes email gagal',err.code||err.message)));
}
