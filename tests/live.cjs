const assert = require('node:assert/strict')
const launch = require('./browser.cjs')

module.exports = async function checkLive(origin, id) {
  const browser = await launch()
  try {
    const context = await browser.newContext()
    await context.addCookies([{name:'las_sid',value:'owner',url:origin}])
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', error => errors.push(error))
    await page.goto(origin+'/crm?filter=review')
    await page.getByRole('row').filter({hasText:'LEGACY-1'}).getByText('Identitas & izin').click()
    assert.equal(new URL(page.url()).pathname,'/crm/'+id+'/identity')
    const decide = async (value, expected) => {
      await page.selectOption('[name=decision]',value)
      await page.fill('[name=proof]','Konfirmasi pelanggan uji')
      await page.getByRole('button',{name:'Simpan keputusan'}).click()
      await page.getByText(expected,{exact:typeof expected==='string'}).first().waitFor()
    }
    await decide('verify_wa','Terverifikasi')
    await page.setViewportSize({width:390,height:844})
    await decide('stop','Berhenti dihubungi')
    await page.reload()
    await page.getByText('Berhenti dihubungi',{exact:true}).first().waitFor()
    await decide('detach',/Master pelanggan · Belum tertaut/)
    assert.deepEqual(errors,[])
    console.log('Browser CRM live lulus')
  } finally { await browser.close() }
}
