const assert = require('node:assert/strict')
const launch = require('./browser.cjs')

module.exports = async function checkMessages(origin, ids) {
  const browser = await launch()
  try {
    const errors = []
    const open = async user => {
      const context = await browser.newContext()
      await context.addCookies([{name: 'las_sid', value: user, url: origin}])
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      page.on('pageerror', error => errors.push(error))
      page.on('dialog', dialog => dialog.accept())
      return page
    }
    const url = '/crm/' + ids.leadA + '/messages'
    const owner = await open('owner')
    let response = await owner.goto(origin + url)
    assert.equal(response.status(), 200)
    const history = owner.locator('section.card').filter({has: owner.getByRole('heading', {name: /^Riwayat · /})})
    await history.getByRole('heading', {name: /^Riwayat · /}).waitFor()
    await owner.getByRole('heading', {name: 'WhatsApp belum tertaut'}).waitFor()
    const next = owner.getByRole('link', {name: 'Berikutnya'})
    assert.equal(await next.count(), 2)
    await owner.getByRole('link', {name: 'Berikutnya'}).first().click()
    await owner.waitForURL(/start=100/)
    await history.getByText('Satu batch', {exact: false}).first().waitFor()
    await owner.goto(origin + url)
    const link = owner.getByRole('button', {name: /^Tautkan ke /}).first()
    const linkedText = (await link.locator('xpath=ancestor::tr').locator('td').nth(2).innerText()).trim()
    assert.match(linkedText, /^Kandidat uji /)
    await link.click()
    await owner.getByText('Tautan pesan diperbarui.').waitFor()
    await history.getByRole('cell', {name: linkedText, exact: true}).waitFor()

    const sales = await open('sales')
    response = await sales.goto(origin + url)
    assert.equal(response.status(), 200)
    const salesHistory = sales.locator('section.card').filter({has: sales.getByRole('heading', {name: /^Riwayat · /})})
    await salesHistory.getByRole('cell', {name: linkedText, exact: true}).waitFor()
    assert.equal(await sales.locator('form[action="' + url + '"]').count(), 0)
    assert.equal(await sales.getByRole('heading', {name: 'WhatsApp belum tertaut'}).count(), 0)
    response = await sales.goto(origin + '/crm/' + ids.leadB + '/messages')
    assert.equal(response.status(), 400)
    await sales.getByText('Proyek tidak tersedia untuk petugas ini.').waitFor()

    const row = history.getByRole('row').filter({hasText: linkedText})
    await row.getByRole('button', {name: 'Lepas tautan'}).click()
    await owner.getByText('Tautan pesan diperbarui.').waitFor()
    const pendingCard = owner.locator('section.card').filter({has: owner.getByRole('heading', {name: 'WhatsApp belum tertaut'})})
    await pendingCard.getByRole('cell', {name: linkedText, exact: true}).waitFor()
    assert.deepEqual(errors, [])
    console.log('Browser pesan proyek owner/sales lulus')
  } finally {
    await browser.close()
  }
}
