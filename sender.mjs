import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Keep the API credential out of booking snapshots and the encryption key off the volume.
function seal(data,key){
 const iv=randomBytes(12)
 const enc=createCipheriv('aes-256-gcm',key,iv)
 const body=Buffer.concat([enc.update(JSON.stringify(data),'utf8'),enc.final()])
 return Buffer.concat([iv,enc.getAuthTag(),body])
}
function open(data,key){
 const dec=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
 dec.setAuthTag(data.subarray(12,28))
 return JSON.parse(Buffer.concat([dec.update(data.subarray(28)),dec.final()]).toString('utf8'))
}
function validAddress(email){
 return typeof email==='string'&&email.length<=254&&/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email)
}
export function createSender(folder,settings=process.env,request=fetch){
 const path=join(folder,'brevo.enc')
 const master=/^[a-f0-9]{64}$/i.test(settings.MAIL_SETTINGS_KEY||'')?Buffer.from(settings.MAIL_SETTINGS_KEY,'hex'):null
 const external=!!settings.BREVO_API_KEY
 let config=null
 if(external){
  if(validAddress(settings.MAIL_FROM))config={apiKey:settings.BREVO_API_KEY,from:settings.MAIL_FROM}
 }else if(master&&existsSync(path)){
  try{config=open(readFileSync(path),master)}
  catch{console.warn('邮件配置不可读，请检查 MAIL_SETTINGS_KEY 或重新配置发件服务')}
 }
 async function api(key,route,payload){
  let reply
  try{
   reply=await request('https://api.brevo.com/v3/'+route,{
    method:payload?'POST':'GET',
    headers:{'api-key':key,accept:'application/json','Content-Type':'application/json'},
    body:payload?JSON.stringify(payload):undefined,redirect:'error',signal:AbortSignal.timeout(10000)
   })
  }catch{throw Error('暂时无法连接邮件服务，请稍后再试')}
  const result=await reply.json().catch(()=>({}))
  if(reply.ok)return result
  if(payload&&result.code==='duplicate_parameter'&&/idempotency/i.test(result.message||''))return {duplicate:true}
  if(reply.status===429)throw Error('邮件请求过于频繁，请稍后再试')
  if(reply.status===401||reply.status===403)throw Error('邮件服务验证未通过，请检查 API 密钥与 Brevo 访问设置')
  throw Error('邮件服务暂未接受请求，请检查发件地址、发送权限和可用额度')
 }
 return {
  status:()=>({ready:!!config,configurable:!!master&&!external,from:config?.from||''}),
  async configure(apiKey,from){
   if(!master||external)throw Error('此服务的发信配置由服务器管理')
   if(typeof apiKey!=='string'||!/^[!-~]{20,256}$/.test(apiKey))throw Error('请填写完整的 Brevo API 密钥')
   if(!validAddress(from))throw Error('请填写有效的发件邮箱')
   const data=await api(apiKey,'senders')
   const sender=data.senders?.find(s=>s.active===true&&s.email?.toLowerCase()===from.toLowerCase())
   if(!sender)throw Error('请先在 Brevo 添加并验证此发件邮箱')
   const next={apiKey,from:sender.email}
   try{
    writeFileSync(path+'.tmp',seal(next,master),{mode:0o600})
    renameSync(path+'.tmp',path)
   }catch{throw Error('无法保存发信配置，请检查数据盘')}
   config=next
  },
  async send({to,subject,text,id}){
   if(!config)throw Error('管理员尚未配置邮件服务')
   if(!validAddress(to))throw Error('收件邮箱格式不正确')
   const result=await api(config.apiKey,'smtp/email',{
    sender:{name:'电压钳预约系统',email:config.from},to:[{email:to}],
    subject,textContent:text,headers:{idempotencyKey:id}
   })
   if(!result.messageId&&!result.duplicate)throw Error('邮件服务没有确认接收，请稍后再试')
  }
 }
}
