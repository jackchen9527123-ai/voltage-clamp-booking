import {createHash, randomInt, randomUUID, scryptSync, timingSafeEqual} from 'node:crypto'
import {MailSetupError} from './sender.mjs'
import {createQuota} from './quota.mjs'

const base=(process.env.PUBLIC_URL||'http://localhost:3000/').replace(/\/$/,'')+'/'
const minute=60_000
const retries=[minute,5*minute,15*minute,60*minute]
const sha=value=>createHash('sha256').update(value).digest('hex')
const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
const states={pending:'待审批',approved:'已批准',rejected:'已驳回'}

function check(ok,error){if(!ok)throw new Error(error)}
function address(value){
 const email=typeof value==='string'?value.trim().toLowerCase():''
 const [local,domain,...extra]=email.split('@')
 check(email.length<=254&&local.length<=64&&/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/.test(local)
  &&domain&&!extra.length&&domain.includes('.')&&domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
  '请输入有效的邮箱地址')
 return email
}

function message(job){
 const link=base+(job.owner==='admin'?'#review':'#mine')
 const unsubscribe=job.owner==='admin'?'暂停新申请提醒（保留找回邮箱）':'取消此邮箱的订阅'
 const heading='电压钳预约 #'+job.booking+' · '+states[job.review]
 return {
  id:job.id,to:job.email,subject:heading,
  text:[heading,job.day+' '+clock(job.start)+' – '+clock(job.end)+'（北京时间）',
   '查看详情 '+link,unsubscribe+' '+base+'#unsubscribe='+job.token].join('\n\n')
 }
}

export function createMail(db){
 db.exec(`
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS mail_bindings (
   owner TEXT PRIMARY KEY, email TEXT NOT NULL, token TEXT UNIQUE NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mail_paused (
   owner TEXT PRIMARY KEY REFERENCES mail_bindings(owner) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS mail_codes (
   owner TEXT PRIMARY KEY, recipient TEXT NOT NULL, salt TEXT NOT NULL,
   proof BLOB NOT NULL, expires INTEGER NOT NULL, mistakes INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS mail_requests (
   owner TEXT NOT NULL, recipient TEXT NOT NULL, sent INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mail_outbox (
   id TEXT PRIMARY KEY, booking INTEGER NOT NULL, review TEXT NOT NULL,
   owner TEXT NOT NULL REFERENCES mail_bindings(owner) ON DELETE CASCADE,
   day TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
   attempts INTEGER NOT NULL DEFAULT 0, due INTEGER, UNIQUE(booking,review)
  );
  CREATE INDEX IF NOT EXISTS mail_due ON mail_outbox(due);
 `)
 const run=(sql,...args)=>db.prepare(sql).run(...args)
 const get=(sql,...args)=>db.prepare(sql).get(...args)
 const binding=owner=>owner&&get('SELECT * FROM mail_bindings WHERE owner=?',owner)
 const paused=()=>!!get("SELECT 1 FROM mail_paused WHERE owner='admin'")
 function pauseAdmin(pause){
  if(pause){
   run("INSERT OR IGNORE INTO mail_paused VALUES('admin')")
   run("DELETE FROM mail_outbox WHERE owner='admin'")
  }else run("DELETE FROM mail_paused WHERE owner='admin'")
 }
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE')
  try{
   const result=fn()
   db.exec('COMMIT')
   return result
  }catch(e){
   db.exec('ROLLBACK')
   throw e
  }
 }

 const quota=createQuota(db,transaction)
 let sender,timer,active,syncTimer,syncTask
 async function sendTracked(service,letter,stillBound){
  const accepted=await service.send(letter,stillBound)
  if(accepted===false)return false
  // A failed local statistic must not resend an already accepted message.
  try{quota.record()}catch{console.warn('邮件用量记录失败，等待历史同步')}
  return true
 }
 function autoSync(){
  if(!sender?.status().ready||!sender.history||syncTask)return
  syncTask=quota.refresh(sender).catch(()=>console.warn('近期邮件用量同步失败，沿用本站记录')).finally(()=>{syncTask=null})
 }
 function wake(delay=0){
  if(!sender||active)return
  clearTimeout(timer)
  timer=setTimeout(()=>drain().catch(()=>{}),delay)
  timer.unref()
 }
 async function deliver(){
  while(sender?.status().ready){
   // Lease one job at a time. A restart can retry unfinished jobs.
   const job=transaction(()=>{
    const item=get(`SELECT o.*,b.email,b.token FROM mail_outbox o JOIN mail_bindings b USING(owner)
     WHERE due<=? ORDER BY due,o.rowid LIMIT 1`,Date.now())
    if(item)run('UPDATE mail_outbox SET due=? WHERE id=?',Date.now()+2*minute,item.id)
    return item
   })
   if(!job)return
   try{
    await sendTracked(sender,message(job),()=>binding(job.owner)?.token===job.token&&(job.owner!=='admin'||!paused()))
   }catch{
    const delay=retries[job.attempts]
    run('UPDATE mail_outbox SET attempts=attempts+1,due=? WHERE id=?',delay?Date.now()+delay:null,job.id)
    continue
   }
   run('DELETE FROM mail_outbox WHERE id=?',job.id)
  }
 }
 function drain(){
  if(!active)active=deliver().finally(()=>{
   active=null
   if(!sender?.status().ready)return
   const {next}=get('SELECT min(due) AS next FROM mail_outbox')
   if(next!=null)wake(Math.max(0,next-Date.now()))
  })
  return active
 }
 function stop(){
  clearTimeout(timer)
  clearInterval(syncTimer)
  sender=null
  return Promise.allSettled([active,syncTask])
 }
 function start(service){
  sender=service
  autoSync()
  syncTimer=setInterval(autoSync,15*minute)
  syncTimer.unref()
  wake()
 }

 // The state write is synchronous in the local SQLite adapter. A failed revision
 // check creates no jobs. No email is sent until the entire transaction commits.
 function commit(write,events){
  const result=transaction(()=>{
   const result=write.run()
   if(result.meta.changes)for(const b of events){
    const owner=b.review==='pending'?'admin':b.ownerHash
    if(!binding(owner)||(owner==='admin'&&paused()))continue
    run(`INSERT INTO mail_outbox(id,booking,review,owner,day,start,end,due)
     VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(booking,review) DO NOTHING`,
     randomUUID(),b.id,b.review,owner,b.day,b.start,b.end,Date.now())
   }
   return result
  })
  wake()
  return result
 }

 function status(service,admin,owner){
  const info=service?.status()
  const result={ready:!!info?.ready,admin:'',applicant:binding(owner)?.email||''}
  if(admin)Object.assign(result,{
   quota:quota.status(),admin:binding('admin')?.email||'',paused:paused(),configurable:!!info?.configurable,
   pending:get('SELECT count(*) AS n FROM mail_outbox WHERE due IS NOT NULL').n,
   failed:get('SELECT count(*) AS n FROM mail_outbox WHERE due IS NULL').n
  })
  return result
 }

 const invalidCode='验证码错误或已失效，请检查邮箱和验证码'
 const resetOwner='admin-reset'
 const oldOwner='admin-old'
 const newOwner='admin-new'
 const firstOwner='admin-first'
 function clearAdminCodes(){
  run("DELETE FROM mail_codes WHERE owner IN (?,?,?,?,?,?)",resetOwner,oldOwner,newOwner,firstOwner,'admin','emailjs-setup')
 }

 // Scope every code to a purpose, a recipient and the current authorization.
 // Return false instead of throwing inside a transaction so failed attempts persist.
 function verify(owner,email,code,challenge){
  const saved=get('SELECT * FROM mail_codes WHERE owner=?',owner)
  if(!saved||saved.expires<=Date.now()||saved.mistakes>=5||saved.recipient!==sha(email))return false
  if(typeof code!=='string'||!/^\d{6}$/.test(code)||
     !timingSafeEqual(saved.proof,scryptSync(code+challenge,saved.salt,32))){
   run('UPDATE mail_codes SET mistakes=mistakes+1 WHERE owner=?',owner)
   return false
  }
  return saved.salt
 }

 async function requestCode(service,owner,email,opts={}){
  check(service?.status().ready,'邮件服务尚未配置，请联系管理员')
  const {challenge='',purpose='邮箱验证',intro='',previous}=opts
  const now=Date.now(),recipient=sha(email),salt=randomUUID()
  const code=String(randomInt(1_000_000)).padStart(6,'0')
  const issued=transaction(()=>{
   run('DELETE FROM mail_requests WHERE sent<=?',now-1440*minute)
   run('DELETE FROM mail_codes WHERE expires<=?',now)
   if(previous){
    if(!verify(oldOwner,previous.email,previous.code,previous.challenge))return false
    run('DELETE FROM mail_codes WHERE owner=?',oldOwner)
   }
   check(get('SELECT count(*) AS n FROM mail_requests').n<75,'今日验证码发送次数已达上限，请稍后再试')
   // Approval, confirmation and recovery can legitimately go to the same
   // mailbox back-to-back. Applicant limits remain per browser AND address.
   const rate=[oldOwner,newOwner,firstOwner,resetOwner].includes(owner)
    ?get('SELECT max(sent) AS last,count(*) AS n FROM mail_requests WHERE owner=? AND sent>?',owner,now-60*minute)
    :get('SELECT max(sent) AS last,count(*) AS n FROM mail_requests WHERE (owner=? OR recipient=?) AND sent>?',owner,recipient,now-60*minute)
   check(!rate.last||rate.last<=now-minute,'发送过于频繁，请等待 60 秒再试')
   check(rate.n<5,'验证码发送次数过多，请一小时后再试')
   run('INSERT INTO mail_requests VALUES(?,?,?)',owner,recipient,now)
   if(owner===oldOwner)run('DELETE FROM mail_codes WHERE owner=?',newOwner)
   run('INSERT OR REPLACE INTO mail_codes(owner,recipient,salt,proof,expires) VALUES(?,?,?,?,?)',
    owner,recipient,salt,scryptSync(code+challenge,salt,32),now+10*minute)
   return true
  })
  check(issued,invalidCode)
  try{
   await sendTracked(service,{id:randomUUID(),to:email,subject:'电压钳预约系统 · '+purpose,
    text:(purpose==='邮箱验证'?'邮箱':purpose)+'验证码为 '+code+'，10 分钟内有效。'+intro+'请勿转发。如非本人操作，请忽略此邮件。'})
  }catch(e){
   run('DELETE FROM mail_codes WHERE owner=? AND salt=?',owner,salt)
   if(opts.setup&&e instanceof MailSetupError)throw e
   throw new Error('验证码发送失败，请稍后重试或联系管理员检查邮件服务')
  }
 }

 // Never accept a destination supplied by a visitor. Do not disclose whether
 // an address is bound, or make visitors wait only for matching SMTP requests.
 function requestReset(service,value){
  const email=address(value)
  check(service?.status().ready,'邮件服务尚未配置，请联系站点维护者')
  setImmediate(()=>{
   if(!db.isOpen)return
   const current=binding('admin')
   if(current?.email!==email)return
   requestCode(service,resetOwner,current.email,{
    purpose:'重置管理员密码',challenge:sha('reset:'+current.token),
    intro:'此验证码可用于重置管理员密码。'
   }).catch(()=>console.warn('管理员找回邮件未发出，请检查发送频率或邮件服务'))
  })
 }
 function authorizeReset(value,code){
  const email=address(value)
  const current=binding('admin')
  const salt=current?.email===email&&transaction(()=>verify(resetOwner,email,code,sha('reset:'+current.token)))
  check(salt,invalidCode)
  return {salt,token:current.token}
 }
 // The async password hash can race a second reset, a new OTP or mailbox
 // replacement. Recheck and consume the proof in the same commit as the state.
 function commitPassword(write,proof){
  return transaction(()=>{
   if(proof){
    const code=get('SELECT * FROM mail_codes WHERE owner=?',resetOwner)
    check(code?.salt===proof.salt&&code.expires>Date.now()&&code.mistakes<5&&
          binding('admin')?.token===proof.token,invalidCode)
   }
   const result=write.run()
   if(result.meta.changes)clearAdminCodes()
   return result
  })
 }

 function bind(owner,target,email,code,challenge='',candidate=null){
  const verified=transaction(()=>{
   if(!verify(owner,email,code,challenge))return false
   if(target==='admin')clearAdminCodes()
   else run('DELETE FROM mail_codes WHERE owner=?',owner)
   if(binding(target)?.email!==email){
    // Cancel old-address retries and invalidate old unsubscribe tokens.
    run('DELETE FROM mail_bindings WHERE owner=?',target)
    run('INSERT INTO mail_bindings VALUES(?,?,?)',target,email,randomUUID())
   }
   if(candidate)candidate.save()
   return true
  })
  check(verified,invalidCode)
 }

 function adminBinding(service,x,session,setup){
  const current=binding('admin')
  if(setup)check(x.provider==='emailjs','发件服务已更新，请刷新页面后配置 EmailJS')
  const email=address(x.email)
  let candidate=null
  if(setup){
   check(service?.status().configurable,'当前不允许通过网页设置邮件服务')
   check(!current||email===current.email,'请先在管理员邮件通知中验证并更换邮箱')
   candidate=service.prepare({serviceId:x.serviceId,templateId:x.templateId,publicKey:x.publicKey,privateKey:x.privateKey})
  }else check(current?.email!==email,'请填写不同于原邮箱的新地址')
  const destination=current?newOwner:firstOwner
  const scope=sha(JSON.stringify([session,current?.token||null,email,
   setup?[x.serviceId,x.templateId,x.publicKey,x.privateKey]:'change']))
  // The original proof always travels through the currently trusted sender.
  if(x.action==='mailOldCode'||x.action==='mailSetupOldCode'){
   check(current,'请先绑定管理员邮箱')
   return requestCode(service,oldOwner,current.email,{
    challenge:'old:'+scope,purpose:setup?'更换发件配置':'更换管理员邮箱',
    intro:setup?'请确认您正在更换发件配置。':'请确认您要将管理员邮箱更换为 '+email+'。'
   })
  }
  if(x.action==='mailCode'||x.action==='mailSetupCode'){
   return requestCode(candidate||service,destination,email,{
    challenge:'new:'+scope,setup,purpose:setup?'验证发件配置':'绑定管理员邮箱',
    previous:current&&{email:current.email,code:x.oldCode,challenge:'old:'+scope}
   })
  }
  bind(destination,'admin',email,x.code,'new:'+scope,candidate)
  if(candidate)autoSync()
  wake()
 }

 async function action(service,x,admin,applicant,session){
  if(x.action==='mailUnsubscribe'){
   check(typeof x.token==='string'&&x.token.length===36,'退订链接无效')
   transaction(()=>{
    if(binding('admin')?.token===x.token)pauseAdmin(true)
    else run("DELETE FROM mail_bindings WHERE token=? AND owner<>'admin'",x.token)
   })
   return
  }
  if(x.action==='mailQuotaSync'){
   check(admin,'请先登录管理员账号')
   return quota.refresh(service,true)
  }
  if(x.action==='mailRetry'){
   check(admin,'请先登录管理员账号')
   check(service?.status().ready,'请先配置邮件服务')
   run('UPDATE mail_outbox SET attempts=0,due=? WHERE due IS NULL',Date.now())
   wake()
   return
  }
  const setup=['mailSetup','mailSetupCode','mailSetupOldCode'].includes(x.action)
  if(setup||x.scope==='admin'){
   check(admin,'请先登录管理员账号')
   if(x.action==='mailPause'){
    check(typeof x.paused==='boolean'&&binding('admin'),'请先绑定管理员邮箱')
    transaction(()=>pauseAdmin(x.paused))
    return
   }
   check(setup||['mailOldCode','mailCode','mailBind'].includes(x.action),'管理员邮箱仅可验证后更换，不能直接解绑')
   return adminBinding(service,x,session,setup)
  }
  check(x.scope==='applicant','请选择绑定身份')
  check(applicant,'请在提交预约的浏览器中操作')
  if(x.action==='mailCode')return requestCode(service,applicant,address(x.email))
  if(x.action==='mailBind')return bind(applicant,applicant,address(x.email),x.code)
  check(x.action==='mailUnbind','操作无效')
  transaction(()=>{
   run('DELETE FROM mail_bindings WHERE owner=?',applicant)
   run('DELETE FROM mail_codes WHERE owner=?',applicant)
  })
 }
 return {start,stop,drain,commit,status,action,requestReset,authorizeReset,commitPassword}
}
