import {createSender} from './sender.mjs'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,statSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

const temp=mkdtempSync('./data-test-')
const settings={MAIL_SETTINGS_KEY:randomBytes(32).toString('hex')}
const apiKey=randomBytes(16).toString('hex'),secretKey=randomBytes(16).toString('hex')
const from='lab@example.org',to='user@example.org'
let failure=0,reject=false,checks=0,received=[]
const senders=[{Email:from,Status:'Active'},{Email:to,Status:'Inactive'}]
async function mock(url,options){
 assert.equal(options.headers.Authorization,'Basic '+Buffer.from(apiKey+':'+secretKey).toString('base64'))
 assert.equal(options.redirect,'error')
 assert.ok(!url.includes(secretKey)&&!url.includes(apiKey))
 if(failure)return Response.json({message:secretKey},{status:failure})
 if(url==='https://api.mailjet.com/v3/REST/sender?Status=Active&Limit=100'){
  assert.equal(options.method,'GET')
  return Response.json({Data:senders,Total:senders.length})
 }
 assert.equal(url,'https://api.mailjet.com/v3.1/send')
 assert.equal(options.method,'POST')
 const payload=JSON.parse(options.body)
 assert.equal(payload.Messages.length,1)
 const [letter]=payload.Messages
 assert.equal(letter.TrackOpens,'disabled')
 assert.equal(letter.TrackClicks,'disabled')
 if(reject)return Response.json({Messages:[{Status:'error',Errors:[{ErrorMessage:secretKey}]}]})
 if(payload.SandboxMode){
  assert.equal(letter.To[0].Email,letter.From.Email)
  checks++
  return Response.json({Messages:[{Status:'success'}]})
 }
 received.push(letter)
 return Response.json({Messages:[{Status:'success',To:[{MessageUUID:randomUUID()}]}]})
}
try{
 // A previous provider's encrypted file must never be reused with another endpoint.
 writeFileSync(temp+'/brevo.enc','previous')
 const sender=createSender(temp,settings,mock)
 assert.equal(sender.status().ready,false)
 const setup=from=>sender.configure(apiKey,secretKey,from)
 await assert.rejects(sender.configure(apiKey,''),/Secret Key/)
 await assert.rejects(setup(to),/验证/)
 senders[0].Status='Inactive'
 await assert.rejects(setup(),/验证/)
 assert.equal(sender.status().ready,false)
 senders[0].Status='Active'
 senders.push({Email:from.toUpperCase(),Status:'Active'})
 await setup()
 assert.equal(checks,1)
 assert.equal(received.length,0)
 assert.equal(sender.status().from,from)
 senders[1].Status='Active'
 await assert.rejects(setup(''),/多个/)
 assert.equal(sender.status().from,from)
 await setup(from.toUpperCase())
 senders.splice(0,senders.length,{Email:'*@example.org',Status:'Active'})
 await assert.rejects(setup(),/域名/)
 await assert.rejects(setup('other@badexample.org'),/验证/)
 await setup(from)
 assert.equal(sender.status().from,from)
 assert.equal(readFileSync(temp+'/brevo.enc','utf8'),'previous')
 const path=temp+'/mailjet.enc'
 const encrypted=readFileSync(path)
 assert.equal(statSync(path).mode&0o777,0o600)
 for(const value of [apiKey,secretKey]){
  assert.equal(encrypted.includes(value),false)
  assert.equal(JSON.stringify(sender.status()).includes(value),false)
 }
 for(failure of [401,403,429,500]){
  await assert.rejects(setup(to),e=>!e.message.includes(secretKey)&&!e.message.includes(apiKey))
 }
 failure=0
 reject=true
 await assert.rejects(setup(to),e=>e.message.includes('校验失败')&&!e.message.includes(secretKey))
 assert.equal(sender.status().from,from)
 assert.ok(readFileSync(path).equals(encrypted))
 reject=false
 const next=createSender(temp,settings,mock)
 assert.equal(next.status().ready,true)
 const letter={to,id:randomUUID(),subject:'审批结果',text:'您提交的申请已经批准。'}
 await next.send(letter)
 assert.equal(received.length,1)
 assert.equal(received[0].CustomID,letter.id)
 assert.equal(received[0].DeduplicateCampaign,true)
 assert.deepEqual(received[0].To,[{Email:to}])
 assert.equal(received[0].From.Email,from)
 assert.equal(received[0].TextPart,letter.text)
 assert.equal(received[0].Subject,letter.subject)
 await next.send(letter)
 assert.equal(received[1].CustomCampaign,received[0].CustomCampaign)
 await next.send({...letter,id:randomUUID()})
 assert.notEqual(received[2].CustomCampaign,received[0].CustomCampaign)
 reject=true
 await assert.rejects(next.send(letter),/校验失败/)
 const fixed=createSender(temp,{MAILJET_API_KEY:apiKey,MAILJET_SECRET_KEY:secretKey,MAIL_FROM:from},mock)
 assert.equal(fixed.status().configurable,false)
 assert.equal(fixed.status().ready,true)
 await assert.rejects(fixed.configure(apiKey,secretKey,from),/服务器管理/)
 console.log('Mailjet authentication, sender verification, sandbox, deduplication and encrypted settings checks passed')
}finally{rmSync(temp,{recursive:true})}
