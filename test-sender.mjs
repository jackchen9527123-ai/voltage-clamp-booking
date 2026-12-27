import {createSender,MailSetupError} from './sender.mjs'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync,statSync} from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

const temp=mkdtempSync('./data-test-')
const settings={MAIL_SETTINGS_KEY:randomBytes(32).toString('hex')}
const input={serviceId:'service_x',templateId:'template_x',publicKey:randomUUID(),privateKey:randomUUID()}
const to='user@example.org'
const letter={to,id:randomUUID(),subject:'审批结果',text:'您的申请已经批准。'}
const received=[]
let failure=0
async function mock(url,options){
 assert.equal(url,'https://api.emailjs.com/api/v1.0/email/send')
 assert.equal(options.redirect,'error')
 assert.equal(options.method,'POST')
 const body=JSON.parse(options.body)
 assert.ok(body.user_id===input.publicKey&&body.accessToken===input.privateKey)
 assert.equal(body.service_id,input.serviceId)
 assert.equal(body.template_id,input.templateId)
 assert.deepEqual(body.template_params,{to_email:to,subject:letter.subject,message:letter.text})
 if(failure)return new Response(input.privateKey,{status:failure})
 received.push(performance.now())
 return new Response('OK')
}
try{
 writeFileSync(temp+'/mailjet.enc','previous')
 const path=temp+'/emailjs.enc'
 const sender=createSender(temp,settings,mock)
 assert.equal(sender.status().ready,false)
 await assert.rejects(sender.send(letter),/请先配置/)
 assert.throws(()=>sender.prepare({...input,privateKey:''}),/Private Key/)
 assert.throws(()=>sender.prepare({...input,serviceId:'name/invalid'}),/Service ID/)
 const candidate=sender.prepare(input)
 await candidate.send(letter)
 assert.equal(sender.status().ready,false)
 assert.equal(existsSync(path),false)
 candidate.save()
 assert.equal(sender.status().ready,true)
 assert.equal(statSync(path).mode&0o777,0o600)
 assert.equal(readFileSync(temp+'/mailjet.enc','utf8'),'previous')
 const encrypted=readFileSync(path)
 for(const value of Object.values(input)){
  assert.equal(encrypted.includes(value),false)
  assert.equal(JSON.stringify(sender.status()).includes(value),false)
 }
 const next=createSender(temp,settings,mock)
 assert.equal(next.status().ready,true)
 await assert.rejects(next.send({...letter,to:'a@example.org,b@example.org'}),/收件邮箱/)
 await Promise.all([next.send(letter),next.prepare(input).send(letter),next.send(letter,()=>false)])
 assert.equal(received.length,3)
 assert.ok(received[2]-received[1]>=1000)
 for(failure of [200,400,401,403,422,429,500]){
  const service=createSender(temp,settings,mock)
  await assert.rejects(service.prepare(input).send(letter),e=>e instanceof MailSetupError&&!e.message.includes(input.privateKey))
 }
 assert.ok(readFileSync(path).equals(encrypted))
 const fixed=createSender(temp,{EMAILJS_SERVICE_ID:input.serviceId,EMAILJS_TEMPLATE_ID:input.templateId,
  EMAILJS_PUBLIC_KEY:input.publicKey,EMAILJS_PRIVATE_KEY:input.privateKey},mock)
 assert.equal(fixed.status().configurable,false)
 assert.equal(fixed.status().ready,true)
 assert.throws(()=>fixed.prepare(input),/服务器管理/)
 console.log('EmailJS authentication, template variables, rate limits, queue cancellation and encrypted settings passed')
}finally{rmSync(temp,{recursive:true})}
