// Run from live with node -r tsx/cjs ../tests/playground.cjs, using a local gateway.
const assert = require('node:assert/strict')
const {randomBytes} = require('node:crypto')
const {once} = require('node:events')
process.env.DATABASE_URL='postgres://127.0.0.1:1/disabled'
const db = require('../live/node_modules/pg').Pool.prototype
const sid = randomBytes(32).toString('hex'), csrf = randomBytes(24).toString('hex')
let role='owner'
db.query = async (sql, args) => {
  if(sql.includes('FROM sessions') && args[0]===sid) return {rows:[{id:sid,user_id:'test',csrf_token:csrf}], rowCount:1}
  if(sql.includes('FROM users')) return {rows:[{id:'test',full_name:'Penguji',roles:[role]}]}
  if(sql.startsWith('SELECT')) return {rows:[],rowCount:0}
  throw Error('No writes')
}
const server = require('../live/src/server/app.ts').createAppServer()
;(async()=>{
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/ai/playground'
  const headers={cookie:'las_sid='+sid}
  assert.equal((await fetch(url,{redirect:'manual'})).headers.get('location').startsWith('/login'),true)
  role='sales'
  assert.equal((await fetch(url,{headers})).status,403)
  assert.equal((await fetch(url+'/status',{headers})).status,403)
  assert.equal((await fetch(url+'/chat',{headers,method:'POST',body:new URLSearchParams({_csrf:csrf})})).status,403)
  role='owner'
  assert.equal((await fetch(url+'/chat',{headers,method:'POST',body:new URLSearchParams()})).status,403)
  assert.equal((await fetch(url+'/chat',{headers,method:'POST',body:new URLSearchParams({_csrf:csrf,role:'owner'})})).status,422)
  const browser=await require('./browser.cjs')()
  try {
    const p=await browser.newPage()
    const errors=[]
    p.on('pageerror',e=>errors.push(e.name))
    await p.context().addCookies([{url,name:'las_sid',value:sid}])
    await p.goto(url)
    await p.locator('#labState[data-online=true]').waitFor({timeout:9000})
    assert(!(await p.content()).includes(process.env.AI_INTERNAL_TOKEN))
    for(const mode of ['intent','extract','chat']){
      await p.click('#clearLab')
      await p.click('[data-mode='+mode+']')
      await p.click('#runLab')
      await p.locator('#labLog pre').waitFor({timeout:65000})
      if(mode!=='chat') {
        const output=JSON.parse(await p.locator('#labLog pre').innerText())
        if(mode==='intent') assert.equal(output.intent,'ar_check')
        else assert.equal(output.panjang_m,8)
      }
      await p.getByRole('button',{name:'Benar',exact:true}).click()
      assert.equal(await p.locator('#score').innerText(),'1 benar · 0 salah')
      console.log(mode,'OK')
    }
    for (const width of [1360,390]) {
      await p.setViewportSize({width,height:850})
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    await p.click('#clearLab')
    assert.equal(await p.locator('article').count(),0)
    await p.route('**/ai/playground/status',r=>r.fulfill({status:503}))
    await p.click('#checkLab')
    await p.getByText('● Offline').waitFor()
    assert(await p.locator('#runLab').isDisabled())
    assert.deepEqual(errors,[])
    console.log('RBAC, CSRF, ratings, reset, desktop/mobile, offline OK')
  } finally {await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,500));process.exitCode=1}).finally(()=>server.close())
