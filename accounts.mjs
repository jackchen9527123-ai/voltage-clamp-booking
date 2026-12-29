import {createHash,randomBytes,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'

const derive=promisify(scrypt)
const lifetime=30*24*60*60
const minute=60000
const lastExpiry=Date.parse('9999-12-31T23:59:59.999+08:00')
const loginError='用户名、手机号或密码不正确'
const busy='操作过于频繁，请稍后再试'
const requireLogin='请先登录个人账号'
const normalize=value=>typeof value==='string'?value.normalize('NFKC').trim():''
const check=(ok,message)=>{if(!ok)throw new Error(message)}
const generate=()=>randomBytes(32).toString('hex')
const digest=value=>createHash('sha256').update(value).digest('hex')
let working=0

async function passwordHash(password,salt){
  // Bound peak memory for the small single-instance server.
  check(working<3,busy)
  working++
  try{
    return await derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024})
  }finally{working--}
}
function newPassword(value){
  check(typeof value==='string'&&value.trim().length>=8&&value.length<=128,'密码请填写 8 至 128 个字符')
  return value
}

export const hasBlockExpiry=db=>!!db.prepare("SELECT 1 FROM pragma_table_info('booking_blocks') WHERE name='expires'").get()

export function createAccounts(db){
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS accounts (
      owner TEXT PRIMARY KEY NOT NULL,
      username TEXT NOT NULL, folded TEXT NOT NULL UNIQUE, phone TEXT NOT NULL UNIQUE,
      salt BLOB NOT NULL, hash BLOB NOT NULL, created INTEGER NOT NULL,
      failed INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS account_sessions (
      token TEXT PRIMARY KEY NOT NULL,
      owner TEXT NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_resets (
      owner TEXT PRIMARY KEY NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
      salt BLOB NOT NULL, hash BLOB NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contact_grants (
      owner TEXT PRIMARY KEY NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
      granted INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS booking_blocks (
      owner TEXT PRIMARY KEY NOT NULL REFERENCES accounts(owner) ON DELETE CASCADE,
      since INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', expires INTEGER
    );
    CREATE TABLE IF NOT EXISTS booking_block_history (
      id INTEGER PRIMARY KEY,
      owner TEXT NOT NULL REFERENCES accounts(owner),
      since INTEGER NOT NULL, reason TEXT NOT NULL, expires INTEGER, released INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS block_history_owner ON booking_block_history(owner,since DESC,id DESC);
    CREATE INDEX IF NOT EXISTS account_session_owner ON account_sessions(owner);
    CREATE INDEX IF NOT EXISTS account_session_expiry ON account_sessions(expires);
  `)
  // Preserve old blocks as manual releases; add both fields in this transaction.
  if(!hasBlockExpiry(db))db.exec(`
    ALTER TABLE booking_blocks ADD COLUMN reason TEXT NOT NULL DEFAULT '';
    ALTER TABLE booking_blocks ADD COLUMN expires INTEGER;
  `)
  db.exec('COMMIT')
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  // An expired block has no effect, even on the first request after a restart.
  const active='(expires IS NULL OR expires>?)'
  const summary=`SELECT a.owner,a.username,a.phone,b.owner IS NOT NULL AS disabled
    FROM accounts a LEFT JOIN booking_blocks b ON b.owner=a.owner AND ${active}`
  const byName=name=>get(summary+' WHERE a.folded=?',Date.now(),normalize(name).toLowerCase())
  const byOwner=owner=>owner&&get(summary+' WHERE a.owner=?',Date.now(),owner)
  const block=(owner,now=Date.now())=>owner&&get('SELECT reason,expires FROM booking_blocks WHERE owner=? AND '+active,owner,now)
  const isDisabled=owner=>!!block(owner)
  const permission=row=>row?.reason!=null
    ?{disabled:true,disabledReason:row.reason,disabledUntil:row.expires}
    :{disabled:false}
  const access=owner=>permission(block(owner))
  // Registration and booking approval never confer access to another person's details.
  const canViewContacts=owner=>!!owner&&!!get(`SELECT 1 FROM contact_grants g
    WHERE g.owner=? AND NOT EXISTS (
      SELECT 1 FROM booking_blocks b WHERE b.owner=g.owner AND ${active}
    )`,owner,Date.now())
  const session=token=>get(`SELECT a.owner,a.username,a.phone FROM account_sessions s
    JOIN accounts a USING(owner) WHERE s.token=? AND s.expires>?`,token,Date.now())
  const logout=token=>run('DELETE FROM account_sessions WHERE token=?',token)
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=fn()
      db.exec('COMMIT')
      return result
    }catch(error){
      db.exec('ROLLBACK')
      throw error
    }
  }
  function issue(owner,previous){
    const now=Date.now(),cookie=generate()
    logout(previous)
    run('DELETE FROM account_sessions WHERE expires<=?',now)
    run('INSERT INTO account_sessions VALUES (?,?,?)',digest(cookie),owner,now+lifetime*1000)
    return 'clamp='+cookie+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+lifetime
  }
  function list(bookings){
    // Count by immutable account ID. A matching phone or name cannot establish ownership.
    const counts=new Map()
    for(const b of bookings)if(b.ownerHash)counts.set(b.ownerHash,(counts.get(b.ownerHash)||0)+1)
    return db.prepare(`SELECT a.owner,a.username,a.phone,b.reason,b.expires,g.granted
      FROM accounts a LEFT JOIN booking_blocks b ON b.owner=a.owner AND ${active}
      LEFT JOIN contact_grants g ON g.owner=a.owner
      ORDER BY a.created DESC,a.folded`).all(Date.now())
      .map(row=>({username:row.username,phone:row.phone,...permission(row),bookingCount:counts.get(row.owner)||0,
        ...(row.granted!=null?{contactAccess:true}:{})}))
  }

  function setContactAccess(username,contactAccess,rev,adminExpires){
    check(typeof contactAccess==='boolean','请选择有效的联系方式权限')
    return transaction(()=>{
      const now=Date.now()
      check(adminExpires>now&&get('SELECT rev FROM state WHERE id=1')?.rev===rev,
        '管理员登录或预约数据已更新，请刷新后重试')
      const account=byName(username)
      check(account,'找不到该注册用户，请刷新后重试')
      if(contactAccess)run('INSERT INTO contact_grants(owner,granted) VALUES(?,?) ON CONFLICT(owner) DO NOTHING',
        account.owner,now)
      else run('DELETE FROM contact_grants WHERE owner=?',account.owner)
      return {contactAccess}
    })
  }

  // The latest block may already have expired. Include it in the same read as
  // archived periods, without requiring any background jobs or writes on expiry.
  function blockHistory(username){
    const account=byName(username)
    check(account,'找不到该注册用户，请刷新后重试')
    return db.prepare(`
      SELECT since,reason,expires,released AS releasedAt FROM (
        SELECT since,reason,expires,CASE WHEN expires<=? THEN expires END AS released,
          1 AS latest,0 AS id FROM booking_blocks WHERE owner=?
        UNION ALL
        SELECT since,reason,expires,released,0 AS latest,id FROM booking_block_history WHERE owner=?
      ) ORDER BY since DESC,latest DESC,id DESC
    `).all(Date.now(),account.owner,account.owner).map(row=>({
      ...row,status:row.releasedAt===null?'active':row.releasedAt===row.expires?'expired':'manual'
    }))
  }

  // Archive and remove the latest row in the caller's transaction. Late requests
  // must record the actual deadline, not the time of the next admin action.
  function archiveBlock(owner,now){
    run(`INSERT INTO booking_block_history(owner,since,reason,expires,released)
      SELECT owner,since,reason,expires,CASE WHEN expires<=? THEN expires ELSE ? END
      FROM booking_blocks WHERE owner=?`,now,now,owner)
    run('DELETE FROM booking_blocks WHERE owner=?',owner)
  }

  // Only booking permission changes. Never remove sessions, reservations or reports.
  function setDisabled(username,disabled,rev,adminExpires,{disabledReason='',disabledUntil=null,editing=false}={}){
    check(typeof disabled==='boolean','请选择有效的禁用状态')
    check(typeof editing==='boolean'&&(!editing||disabled),'请选择有效的修改方式')
    return transaction(()=>{
      const now=Date.now()
      check(adminExpires>now&&get('SELECT rev FROM state WHERE id=1')?.rev===rev,
        '管理员登录或预约数据已更新，请刷新后重试')
      const account=byName(username)
      check(account,'找不到该注册用户，请刷新后重试')
      const {owner}=account
      if(!disabled){
        archiveBlock(owner,now)
        return {disabled:false}
      }
      check(typeof disabledReason==='string'&&disabledReason.trim().length<=200&&!disabledReason.includes('\0'),
        '禁用原因请填写 200 字以内的文字')
      const reason=disabledReason.trim()
      check(disabledUntil===null||(Number.isSafeInteger(disabledUntil)&&disabledUntil>now&&disabledUntil<=lastExpiry),
        '解除时间须晚于当前时间，请重新选择')
      const current=block(owner,now)
      if(editing){
        check(current,'该账号已解除禁用，请刷新用户列表')
        run('UPDATE booking_blocks SET reason=?,expires=? WHERE owner=?',reason,disabledUntil,owner)
      }else if(current){
        check(current.reason===reason&&current.expires===disabledUntil,'该账号已被禁用，请刷新后修改禁用设置')
      }else{
        archiveBlock(owner,now)
        run('INSERT INTO booking_blocks(owner,since,reason,expires) VALUES(?,?,?,?)',owner,now,reason,disabledUntil)
      }
      return access(owner)
    })
  }

  async function resetUser(username,rev,adminExpires){
    const user=get('SELECT owner,hash FROM accounts WHERE folded=?',normalize(username).toLowerCase())
    check(user,'找不到该注册用户，请刷新后重试')
    const temporaryPassword=randomBytes(12).toString('base64url')
    const salt=randomBytes(16)
    const hash=await passwordHash(temporaryPassword,salt)
    return transaction(()=>{
      // The administrator may have signed out or changed password during hashing.
      check(adminExpires>Date.now()&&get('SELECT rev FROM state WHERE id=1')?.rev===rev,
        '管理员登录或预约数据已更新，请刷新后重试')
      const expiresAt=Date.now()+30*minute
      // Revoke the old credential, including in-flight logins. Keep the temporary
      // credential separate so it can never act as an ordinary password.
      check(run('UPDATE accounts SET salt=?,hash=?,failed=0,locked=0 WHERE owner=? AND hash=?',
        randomBytes(16),randomBytes(32),user.owner,user.hash).changes===1,'账号刚刚变更，请刷新后重试')
      run('DELETE FROM account_sessions WHERE owner=?',user.owner)
      run('INSERT OR REPLACE INTO account_resets(owner,salt,hash,expires) VALUES(?,?,?,?)',
        user.owner,salt,hash,expiresAt)
      return {temporaryPassword,expiresAt}
    })
  }

  // Bound repeated unauthenticated registrations and guesses without writing a
  // permanent client-address log. Per-account failed attempts also survive restart.
  const attempts=new Map()
  function throttle(ip,registration){
    const now=Date.now()
    for(const [id,item] of attempts)if(item.until<=now)attempts.delete(id)
    const key=(registration?'register:':'login:')+ip
    const item=attempts.get(key)||{until:now+minute,count:0}
    check(++item.count<=(registration?20:60),busy)
    attempts.set(key,item)
  }
  const duplicate='该用户名或手机号已注册，请登录或联系管理员'
  async function authenticate(x,token,phoneNumber,ip){
    const register=x.action==='register',change=x.action==='userPassword'
    const name=normalize(x.username),folded=name.toLowerCase()
    throttle(ip,register)
    if(register){
      check(/^[\p{L}\p{N}_-]{2,24}$/u.test(name)&&!['admin','管理员'].includes(folded)&&!phoneNumber(name).phone,
        '用户名请用 2 至 24 个中文、字母、数字、下划线或短横线，不能使用手机号或管理员名称')
      const {phone,message}=phoneNumber(x.phone)
      check(phone,message)
      const password=newPassword(x.password)
      const used=()=>get('SELECT 1 FROM accounts WHERE folded=? OR phone=?',folded,phone)
      check(!used(),duplicate)
      const owner=generate(),salt=randomBytes(16)
      const hash=await passwordHash(password,salt)
      return transaction(()=>{
        check(!used(),duplicate)
        run('INSERT INTO accounts(owner,username,folded,phone,salt,hash,created) VALUES(?,?,?,?,?,?,?)',
          owner,name,folded,phone,salt,hash,Date.now())
        return issue(owner,token)
      })
    }
    const current=change&&session(token)
    if(change)check(current,requireLogin)
    const phone=phoneNumber(name).phone
    const row=change?get('SELECT * FROM accounts WHERE owner=?',current.owner)
      :phone?get('SELECT * FROM accounts WHERE phone=?',phone):get('SELECT * FROM accounts WHERE folded=?',folded)
    check(typeof x.password==='string'&&x.password.length>0&&x.password.length<=128,loginError)
    check(!row||row.locked<=Date.now(),busy)
    const pending=row&&get('SELECT * FROM account_resets WHERE owner=?',row.owner)
    const credential=pending||row
    const proof=await passwordHash(x.password,credential?.salt||randomBytes(16))
    if(!row||!timingSafeEqual(credential.hash,proof)){
      if(row)run(`UPDATE accounts SET failed=CASE WHEN failed>=7 THEN 0 ELSE failed+1 END,
        locked=CASE WHEN failed>=7 THEN ? ELSE locked END WHERE owner=? AND hash=? AND locked<=?`,
        Date.now()+minute,row.owner,row.hash,Date.now())
      throw Error(change?'原密码不正确':loginError)
    }
    const expired='临时密码已失效，请联系管理员重新生成'
    if(pending){
      check(!change&&pending.expires>Date.now()&&
        get('SELECT 1 FROM account_resets WHERE owner=? AND hash=?',row.owner,pending.hash),expired)
      // This step only prompts for a replacement. Never issue a session with a temporary password.
      if(x.newpass===undefined)return {mustChangePassword:true}
    }else if(!change)check(x.newpass===undefined,expired)
    let salt=row.salt,hash=row.hash
    if(change||pending){
      check(newPassword(x.newpass)!==x.password,'新密码需不同于原密码')
      salt=randomBytes(16)
      hash=await passwordHash(x.newpass,salt)
    }
    return transaction(()=>{
      // An in-flight sign-in must not resurrect a session after a password change.
      if(change)check(session(token)?.owner===row.owner,requireLogin)
      if(pending)check(run('DELETE FROM account_resets WHERE owner=? AND hash=? AND expires>?',
        row.owner,pending.hash,Date.now()).changes===1,expired)
      check(run('UPDATE accounts SET failed=0,locked=0,salt=?,hash=? WHERE owner=? AND hash=? AND locked<=?',
        salt,hash,row.owner,row.hash,Date.now()).changes===1,'账号状态已变更，请重新登录')
      if(change)run('DELETE FROM account_sessions WHERE owner=?',row.owner)
      return issue(row.owner,token)
    })
  }
  return {session,byName,byOwner,logout,authenticate,list,resetUser,isDisabled,access,setDisabled,blockHistory,
    canViewContacts,setContactAccess}
}
