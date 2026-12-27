import {createHash,randomBytes,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'

const derive=promisify(scrypt)
const lifetime=30*24*60*60
const minute=60000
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
    CREATE INDEX IF NOT EXISTS account_session_owner ON account_sessions(owner);
    CREATE INDEX IF NOT EXISTS account_session_expiry ON account_sessions(expires);
    COMMIT;
  `)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  const summary='SELECT owner,username,phone FROM accounts'
  const byName=name=>get(summary+' WHERE folded=?',normalize(name).toLowerCase())
  const byOwner=owner=>owner&&get(summary+' WHERE owner=?',owner)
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
    const proof=await passwordHash(x.password,row?.salt||randomBytes(16))
    if(!row||!timingSafeEqual(row.hash,proof)){
      if(row)run(`UPDATE accounts SET failed=CASE WHEN failed>=7 THEN 0 ELSE failed+1 END,
        locked=CASE WHEN failed>=7 THEN ? ELSE locked END WHERE owner=? AND hash=? AND locked<=?`,
        Date.now()+minute,row.owner,row.hash,Date.now())
      throw Error(change?'原密码不正确':loginError)
    }
    let salt=row.salt,hash=row.hash
    if(change){
      check(newPassword(x.newpass)!==x.password,'新密码需不同于原密码')
      salt=randomBytes(16)
      hash=await passwordHash(x.newpass,salt)
    }
    return transaction(()=>{
      // An in-flight sign-in must not resurrect a session after a password change.
      if(change)check(session(token)?.owner===row.owner,requireLogin)
      check(run('UPDATE accounts SET failed=0,locked=0,salt=?,hash=? WHERE owner=? AND hash=? AND locked<=?',
        salt,hash,row.owner,row.hash,Date.now()).changes===1,'账号状态已变更，请重新登录')
      if(change)run('DELETE FROM account_sessions WHERE owner=?',row.owner)
      return issue(row.owner,token)
    })
  }
  return {session,byName,byOwner,logout,authenticate}
}
