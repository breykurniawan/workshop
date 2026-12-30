import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
for(const mode of ['gtag','queue','offline'])test('RAB tracking '+mode,()=>{
 const events=[],actions=[],nodes={}
 const getElementById=id=>nodes[id]??={}
 const input=value=>({value})
 const calc=getElementById('calc')
 calc.elements={long:input(6),wide:input(3),qty:input(1),place:input('PRIVATE'),job:{value:100,selectedOptions:[{text:'Kanopi',dataset:{}}]}}
 calc.checkValidity=()=>true
 getElementById('lines').replaceChildren=()=>{}
 const document={getElementById,createElement:()=>({append(){},click(){actions.push('csv')}}),querySelector:()=>({href:'https://wa.me/123'})}
 const window={open(){actions.push('wa')},print(){actions.push('print')}}
 if(mode==='gtag')window.gtag=(...args)=>events.push(args)
 if(mode==='queue')window.dataLayer=events
 if(mode==='offline')window.gtag=()=>{throw Error('blocked')}
 vm.runInNewContext(readFileSync('public/estimator.js','utf8'),{document,window,Blob,URL,setTimeout:f=>f()})
 const submit=()=>calc.onsubmit({preventDefault(){}})
 calc.elements.long.value=0;submit()
 calc.elements.long.value=6;calc.oninput()
 assert.equal(events.length,0)
 submit();nodes.csv.onclick();nodes.sendRab.onclick();nodes.printRab.onclick()
 assert.deepEqual(actions,['csv','wa','print'])
 assert.deepEqual(events.map(e=>e[1]),mode==='offline'?[]:['rab_calculate','rab_download','rab_whatsapp','rab_print'])
 for(const e of events){assert.equal(e[0],'event');assert.equal(e[2].send_to,'G-VW4XTQ7SZ2');assert.doesNotMatch(JSON.stringify(e),/PRIVATE|wa.me|Kanopi/)}
})
