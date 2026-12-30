import { expect,it,vi } from 'vitest';
import {whatsappRoutes} from './whatsapp';
import {query} from '../../lib/db';

vi.mock('../../lib/db',()=>({query:vi.fn()}));
vi.mock('../../lib/config',()=>({getSettings:async()=>({companyName:'Workshop Sakira'}),appUrl:()=>''}));
const id='11111111-1111-4111-8111-111111111111';
const contact={id,phone:'628123456789',contact_name:'Rani Wijaya',contact_type:'customer',contact_active:true,status:'pending_human',project_name:'Kanopi teras',project_id:id,ai_enabled:true,last_message_at:new Date(),direction:'in',snippet:'Bisa survei besok?'};
it('menyatukan daftar, pesan terbaru, proyek dan balasan dengan CSRF',async()=>{
  vi.stubEnv('WA_PROVIDER','evolution');
  vi.stubEnv('EVOLUTION_API_URL','http://127.0.0.1:8080');
  vi.stubEnv('EVOLUTION_API_KEY','test');
  let html='';
  vi.mocked(query).mockImplementation(async(sql:string)=>({rows:sql.includes('LATERAL')?[contact,{...contact,id:'22222222-2222-4222-8222-222222222222',contact_name:'Budi',status:'resolved'}]:sql.includes('contact_user_id')?[contact]:sql.includes('sender_name')?[
    {id:'2',direction:'in',body:contact.snippet,status:'needs_human',created_at:new Date()},
    {id:'1',direction:'out',body:'Selamat pagi, Bu Rani. Kami bisa membantu survei lokasi.',status:'sent',created_at:new Date()}
  ]:[]}) as any);
  try {
    await whatsappRoutes.find(r=>r.path==='/whatsapp')!.handler({params:{},query:new URLSearchParams(),csrf:'csrf-test',
      user:{id,roles:['owner'],fullName:'Petugas'},res:{writeHead(){},setHeader(){},end(s:string){html=s}}} as any);
    expect(html).toContain('id="wi-search"');
    expect(html).toContain('Kanopi teras');
    expect(html).toContain('/static/inbox.js');
    expect(html).toContain('/whatsapp/'+id+'/reply');
    expect(html).toContain('name="_csrf" value="csrf-test"');
    expect(html.indexOf('data-msg="1"')).toBeLessThan(html.indexOf('data-msg="2"'));
    expect(html).toContain('data-msg="1"');
  } finally {vi.unstubAllEnvs()}
});
