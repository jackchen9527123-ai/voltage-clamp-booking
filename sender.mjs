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
function settingsFor(input){
 const {serviceId,templateId,publicKey,privateKey}=input
 const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x)
 if(!valid(serviceId)||!valid(templateId))throw new MailSetupError('请检查 EmailJS 的 Service ID 和 Template ID')
 const key=x=>typeof x==='string'&&/^[!-~]{8,256}$/.test(x)
 if(!key(publicKey)||!key(privateKey))throw new MailSetupError('请填写完整的 Public Key 和 Private Key')
 return {serviceId,templateId,publicKey,privateKey}
}
export function createSender(folder,settings=process.env,request=fetch){
 const path=join(folder,'emailjs.enc')
 const master=/^[a-f0-9]{64}$/i.test(settings.MAIL_SETTINGS_KEY||'')?Buffer.from(settings.MAIL_SETTINGS_KEY,'hex'):null
 const supplied={serviceId:settings.EMAILJS_SERVICE_ID,templateId:settings.EMAILJS_TEMPLATE_ID,
  publicKey:settings.EMAILJS_PUBLIC_KEY,privateKey:settings.EMAILJS_PRIVATE_KEY}
 const external=Object.values(supplied).some(Boolean)
 let config=null
 try{
  if(external)config=settingsFor(supplied)
  else if(master&&existsSync(path))config=settingsFor(open(readFileSync(path),master))
 }catch{console.warn('EmailJS 配置不可用，请检查环境变量或重新配置发件服务')}

 // EmailJS permits one request per second. Verification and scheduled mail
 // share one queue, including during credential changes.
 let tail=Promise.resolve(),nextSlot=0
 async function deliver(credentials,letter,stillBound){
  if(!credentials)throw new MailSetupError('请先配置 EmailJS')
  if(!validAddress(letter.to))throw new MailSetupError('收件邮箱格式不正确')
  const job=tail.then(async()=>{
   const wait=nextSlot-Date.now()
   if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait))
   if(stillBound&&!stillBound())return
   nextSlot=Date.now()+1100
   const body={
    service_id:credentials.serviceId,template_id:credentials.templateId,
    user_id:credentials.publicKey,accessToken:credentials.privateKey,
    template_params:{to_email:letter.to,subject:letter.subject,message:letter.text}
   }
   let response
   try{
    response=await request('https://api.emailjs.com/api/v1.0/email/send',{
     method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
     signal:AbortSignal.timeout(12000),redirect:'error'
    })
   }catch{throw new MailSetupError('无法连接 EmailJS，请稍后再试')}
   if(response.status===429)throw new MailSetupError('请求过于频繁或额度不足，请检查 EmailJS 用量')
   if([401,403].includes(response.status))throw new MailSetupError('请核对公钥和私钥，并在 EmailJS 的 Security 中允许服务端发信')
   if([400,404,422].includes(response.status))throw new MailSetupError('请核对服务和模板 ID、公钥及模板中的收件人变量 {{to_email}}')
   if(response.status!==200||(await response.text()).trim()!=='OK')throw new MailSetupError('EmailJS 未确认发送，请检查发件邮箱授权和剩余额度')
  })
  tail=job.catch(()=>{})
  return job
 }
 return {
  status:()=>({ready:!!config,configurable:!!master&&!external}),
  prepare(input){
   if(!master||external)throw new MailSetupError('发件配置由服务器管理')
   const proposed=settingsFor(input)
   return {
    status:()=>({ready:true}),
    send:letter=>deliver(proposed,letter),
    save(){
     try{
      writeFileSync(path+'.tmp',seal(proposed,master),{mode:0o600})
      renameSync(path+'.tmp',path)
     }catch{throw new MailSetupError('发信配置保存失败，请检查数据盘')}
     config=proposed
    }
   }
  },
  send:(letter,stillBound)=>deliver(config,letter,stillBound)
 }
}
