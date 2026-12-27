import {createMail} from './mail.mjs'
import {DatabaseSync} from 'node:sqlite'
import {closeSync,existsSync,fchmodSync,fsyncSync,linkSync,openSync,readFileSync,unlinkSync} from 'node:fs'
import {dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

function hasTable(db,name){
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
}

function readRecords(db,full){
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||
     db.prepare('PRAGMA foreign_key_check').get()){
    throw new Error('SQLite integrity check failed')
  }
  const rows=db.prepare('SELECT * FROM state ORDER BY id').all()
  // A database that predates mail support may have only the state table.
  const bindings=hasTable(db,'mail_bindings')
    ?db.prepare('SELECT * FROM mail_bindings ORDER BY owner').all():null
  if(!bindings&&db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name GLOB 'mail_*'").get()){
    throw new Error('Missing mail bindings table')
  }
  const [row]=rows
  let bookings=0
  if(row){
    let state
    // JSON parse errors can contain fragments of private booking data.
    try{state=JSON.parse(row.data)}catch{throw new Error('Invalid booking state')}
    if(rows.length!==1||row.id!==1||!Number.isSafeInteger(row.rev)||row.rev<0||
       !Array.isArray(state?.bookings)||!Array.isArray(state.devices)||
       !state.sessions||typeof state.sessions!=='object'||Array.isArray(state.sessions)){
      throw new Error('Unexpected booking state')
    }
    bookings=state.bookings.length
  }
  if(bindings?.some(({owner,email,token})=>!owner||!email||!token||(!row&&owner==='admin'))){
    throw new Error('Unexpected mail binding')
  }
  const records={rows,bindings,bookings}
  if(full){
    // Compare all application tables and their definitions once, before publication.
    records.schema=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all()
    records.other=records.schema.filter(({type,name})=>type==='table'&&name!=='state'&&name!=='mail_bindings')
      .map(({name})=>db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}" ORDER BY rowid`).all())
  }
  return records
}

function verifySnapshot(file,original){
  const copy=new DatabaseSync(file,{readOnly:true})
  try{
    const records=readRecords(copy,!!original)
    if((!records.rows.length&&!records.bindings?.length)||(original&&!isDeepStrictEqual(records,original))){
      throw new Error('SQLite snapshot verification failed')
    }
  }finally{copy.close()}
}

// Publish the complete, verified database before creating mail quota tables.
// A hard link on the same filesystem never replaces a previous backup.
function snapshotBeforeMailQuota(db,file){
  if(file===':memory:'||!file)return
  const target=file+'.pre-mail-quota.bak'
  const exists=existsSync(target)
  const original=readRecords(db,!exists)
  if(exists)return verifySnapshot(target)
  if(!original.rows.length&&!original.bindings?.length)return
  const temporary=target+'.'+randomUUID()+'.tmp'
  const descriptor=openSync(temporary,'wx',0o600)
  try{
    fchmodSync(descriptor,0o600)
    db.prepare('VACUUM INTO ?').run(temporary)
    verifySnapshot(temporary,original)
    fsyncSync(descriptor)
    try{linkSync(temporary,target)}
    catch(error){
      if(error.code!=='EEXIST')throw error
      verifySnapshot(target,original)
    }
    const directory=openSync(dirname(file),'r')
    try{fsyncSync(directory)}finally{closeSync(directory)}
    console.log('PRE_MAIL_QUOTA_BACKUP_OK ADMIN_BOUND='+!!original.bindings?.some(b=>b.owner==='admin')+' BOOKINGS='+original.bookings)
  }finally{
    closeSync(descriptor)
    unlinkSync(temporary)
  }
}

export function connect(file){
  const db = new DatabaseSync(file)
  let mail
  try{
    db.exec('PRAGMA busy_timeout = 5000')
    if(hasTable(db,'state')){
      snapshotBeforeMailQuota(db,file)
    }else{
      if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get())throw new Error('Missing booking state table')
      db.exec(readFileSync(new URL('./drizzle/0000.sql', import.meta.url),'utf8'))
    }
    mail=createMail(db)
  }catch(error){db.close();throw error}
  return {mail,DB:{
    prepare(sql){
      const statement=db.prepare(sql)
      return {
        first:()=>statement.get(),
        bind:(...args)=>({run:()=>({meta:statement.run(...args)})})
      }
    },
    close:()=>db.close()
  }}
}
