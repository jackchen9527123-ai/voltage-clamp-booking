import {createSender} from './sender.mjs'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'

const temp=mkdtempSync('./data-test-')
const settings={MAIL_SETTINGS_KEY:randomBytes(32).toString('hex')}
const apiKey=crypto.randomUUID()
const from='lab@example.org'
const to='user@example.org'
let fail=false,received=[]
let senders=[{email:from,active:true},{email:to,active:false}]
async function mock(url,options){
 assert.equal(options.headers['api-key'],apiKey)
 assert.equal(options.redirect,'error')
 if(fail)return Response.json({message:apiKey},{status:403})
 if(url==='https://api.brevo.com/v3/senders'){
  return Response.json({senders})
 }
 assert.equal(url,'https://api.brevo.com/v3/smtp/email')
 received.push(JSON.parse(options.body))
 return Response.json({messageId:crypto.randomUUID()},{status:201})
}
try{
 const sender=createSender(temp,settings,mock)
 assert.equal(sender.status().ready,false)
 await assert.rejects(sender.configure(apiKey,to),/验证/)
 senders[0].active=false
 await assert.rejects(sender.configure(apiKey),/验证/)
 assert.equal(sender.status().ready,false)
 senders[0].active=true
 senders.push({email:from,active:true})
 await sender.configure(apiKey)
 assert.equal(sender.status().from,from)
 senders[1].active=true
 await assert.rejects(sender.configure(apiKey,''),/多个/)
 assert.equal(sender.status().from,from)
 await sender.configure(apiKey,from.toUpperCase())
 assert.equal(sender.status().from,from)
 assert.equal(readFileSync(temp+'/brevo.enc').includes(apiKey),false)
 assert.equal(JSON.stringify(sender.status()).includes(apiKey),false)
 fail=true
 await assert.rejects(sender.configure(apiKey,from),e=>e.message.includes('未允许读取')&&!e.message.includes(apiKey))
 fail=false
 const next=createSender(temp,settings,mock)
 assert.equal(next.status().ready,true)
 const letter={to,id:crypto.randomUUID(),subject:'审批结果',text:'您提交的申请已经批准。'}
 await next.send(letter)
 assert.equal(received.length,1)
 assert.equal(received[0].headers.idempotencyKey,letter.id)
 assert.deepEqual(received[0].to,[{email:to}])
 assert.equal(received[0].sender.email,from)
 assert.equal(received[0].textContent,letter.text)
 assert.equal(received[0].subject,letter.subject)
 const fixed=createSender(temp,{BREVO_API_KEY:apiKey,MAIL_FROM:from},mock)
 assert.equal(fixed.status().configurable,false)
 await assert.rejects(fixed.configure(apiKey,from),/服务器管理/)
 console.log('Mail provider and encrypted settings checks passed')
}finally{rmSync(temp,{recursive:true})}
