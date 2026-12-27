import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Only expose fixed, local setup hints to the UI, never a provider response.
export class MailSetupError extends Error {}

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
 return typeof email==='string'&&email.length<=254&&/^[^\s@<>;,*]+@[^\s@<>;,*]+\.[^\s@<>;,*]+$/.test(email)
}
const validKey=value=>typeof value==='string'&&/^[A-Za-z0-9._~-]{16,128}$/.test(value)
function usable(config){
 return validKey(config?.apiKey)&&validKey(config.secretKey)&&validAddress(config.from)
}
function selectSender(data,from){
 if(!Array.isArray(data.Data))throw new MailSetupError('未能获取发件人，请稍后再试')
 const verified=new Set(data.Data.filter(row=>row?.Status==='Active'&&typeof row.Email==='string')
  .map(row=>row.Email.trim().toLowerCase()))
 if(from){
  const domain=from.split('@')[1]
  if(verified.has(from)||verified.has('*@'+domain)||verified.has(domain))return from
  throw new MailSetupError('请确认该邮箱或域名已在当前 Mailjet 账号中验证')
 }
 const senders=[...verified].filter(validAddress)
 if(senders.length>1||data.Total>data.Data.length)throw new MailSetupError('有多个发件人，请填写希望使用的发件邮箱')
 if(senders.length===1)return senders[0]
 if(verified.size)throw new MailSetupError('请填写已验证域名下的具体发件邮箱')
 throw new MailSetupError('请先在 Mailjet 添加发件人，点击验证邮件中的链接后再试')
}

export function createSender(folder,settings=process.env,request=fetch){
 // Use a separate file so an old provider's key is never forwarded to Mailjet.
 const path=join(folder,'mailjet.enc')
 const master=/^[a-f0-9]{64}$/i.test(settings.MAIL_SETTINGS_KEY||'')?Buffer.from(settings.MAIL_SETTINGS_KEY,'hex'):null
 const external=!!(settings.MAILJET_API_KEY||settings.MAILJET_SECRET_KEY)
 let config=null
 if(external){
  const supplied={apiKey:settings.MAILJET_API_KEY,secretKey:settings.MAILJET_SECRET_KEY,from:settings.MAIL_FROM}
  if(usable(supplied))config=supplied
 }else if(master&&existsSync(path)){
  try{
   const saved=open(readFileSync(path),master)
   if(usable(saved))config=saved
  }catch{console.warn('无法解密邮件配置，请检查 MAIL_SETTINGS_KEY 或重新配置发件服务')}
 }
 async function api(credentials,route,payload){
  const auth=Buffer.from(credentials.apiKey+':'+credentials.secretKey).toString('base64')
  let reply
  try{
   reply=await request('https://api.mailjet.com/'+route,{
    method:payload?'POST':'GET',
    headers:{Authorization:'Basic '+auth,Accept:'application/json','Content-Type':'application/json'},
    body:payload?JSON.stringify(payload):undefined,redirect:'error',signal:AbortSignal.timeout(10000)
   })
  }catch{throw new MailSetupError('暂时无法连接 Mailjet，请稍后再试')}
  if(reply.status===429)throw new MailSetupError('邮件请求过于频繁，请稍后再试')
  if(reply.status===401)throw new MailSetupError('验证未通过，请核对同一组 API Key 和 Secret Key')
  if(reply.status===403)throw new MailSetupError('Mailjet 拒绝了请求，请检查账号激活状态和密钥权限')
  if(!reply.ok)throw new MailSetupError('Mailjet 未接受请求，请检查发件地址、发信权限及剩余额度')
  return reply.json().catch(()=>({}))
 }

 async function deliver(credentials,{to,subject,text,id},sandbox=false){
  const message={
   From:{Name:'电压钳预约系统',Email:credentials.from},To:[{Email:to}],
   Subject:subject,TextPart:text,TrackOpens:'disabled',TrackClicks:'disabled'
  }
  if(!sandbox)Object.assign(message,{CustomID:id,CustomCampaign:'booking-'+id,DeduplicateCampaign:true})
  const result=await api(credentials,'v3.1/send',{SandboxMode:sandbox,Messages:[message]})
  const accepted=result.Messages?.[0]
  if(accepted?.Status!=='success')throw new MailSetupError('发信校验失败，请在 Mailjet 检查发件人和账号状态')
  if(!sandbox&&!accepted.To?.[0]?.MessageUUID&&!accepted.To?.[0]?.MessageID)throw Error('Mailjet 未确认接收')
 }

 return {
  status:()=>({ready:!!config,configurable:!!master&&!external,from:config?.from||''}),
  async configure(apiKey,secretKey,from=''){
   if(!master||external)throw Error('此服务的发信配置由服务器管理')
   if(!validKey(apiKey)||!validKey(secretKey))throw new MailSetupError('请填写完整的 Mailjet API Key 和 Secret Key')
   if(from&&!validAddress(from))throw new MailSetupError('请填写有效的发件邮箱')
   const data=await api({apiKey,secretKey},'v3/REST/sender?Status=Active&Limit=100')
   const next={apiKey,secretKey,from:selectSender(data,from.toLowerCase())}
   // Sandbox mode validates the new sender and permissions without delivering a message.
   await deliver(next,{to:next.from,subject:'发件设置校验',text:'电压钳预约系统'},true)
   try{
    writeFileSync(path+'.tmp',seal(next,master),{mode:0o600})
    renameSync(path+'.tmp',path)
   }catch{throw new MailSetupError('无法保存发信配置，请检查数据盘')}
   config=next
  },
  async send(letter){
   if(!config)throw Error('管理员尚未配置邮件服务')
   if(!validAddress(letter.to))throw Error('收件邮箱格式不正确')
   await deliver(config,letter)
  }
 }
}
