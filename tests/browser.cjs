const path=require('node:path')
const {existsSync}=require('node:fs')
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,path.join(__dirname,'../live'),path.join(process.env.HOME||'', '.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]}))
const executablePath = process.env.CHROME_BIN || [
  chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'
].find(file=>existsSync(file))
module.exports=()=>chromium.launch({executablePath,args:['--disable-background-networking']})
