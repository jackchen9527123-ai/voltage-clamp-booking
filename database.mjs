import {createAccounts,hasBlockExpiry} from './accounts.mjs'
import {createMail} from './mail.mjs'
import {DatabaseSync} from 'node:sqlite'
import {closeSync,existsSync,fchmodSync,fsyncSync,linkSync,openSync,readFileSync,statfsSync,unlinkSync} from 'node:fs'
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
  const users=hasTable(db,'accounts')?db.prepare('SELECT count(*) AS count FROM accounts').get().count:0
  const records={rows,bindings,bookings,users}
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
    if((!records.rows.length&&!records.bindings?.length&&!records.users)||(original&&!isDeepStrictEqual(records,original))){
      throw new Error('SQLite snapshot verification failed')
    }
  }finally{copy.close()}
}

// Publish the complete, verified database before adding a new subsystem.
// A hard link on the same filesystem never replaces a previous backup.
function snapshotBefore(db,file,feature){
  if(file===':memory:'||!file)return
  const target=file+'.pre-'+feature+'.bak'
  const exists=existsSync(target)
  const original=readRecords(db,!exists)
  if(exists)return verifySnapshot(target)
  if(!original.rows.length&&!original.bindings?.length&&!original.users)return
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
    console.log('PRE_'+feature.toUpperCase()+'_BACKUP_OK ADMIN_BOUND='+!!original.bindings?.some(b=>b.owner==='admin')+' BOOKINGS='+original.bookings)
  }finally{
    closeSync(descriptor)
    unlinkSync(temporary)
  }
}

function createFeedback(db,file){
  db.exec(`
    CREATE TABLE IF NOT EXISTS booking_feedback (
      booking INTEGER PRIMARY KEY,
      normal INTEGER NOT NULL CHECK(normal IN (0,1)),
      note TEXT NOT NULL,
      submitted INTEGER NOT NULL,
      photo BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS feedback_summary ON booking_feedback(normal,submitted);
  `)
  // The covering index keeps photos out of the frequently refreshed calendar.
  const list=db.prepare('SELECT booking,normal,submitted FROM booking_feedback')
  // The workbook needs just these fields, never the photo or submission time.
  const details=db.prepare('SELECT normal,note FROM booking_feedback WHERE booking=?')
  const read=db.prepare('SELECT normal,note,submitted,photo FROM booking_feedback WHERE booking=?')
  // An empty BLOB represents no attachment in the existing NOT NULL column.
  // Commit only against the booking revision whose ownership and end time were checked.
  const write=db.prepare(`
    INSERT INTO booking_feedback(booking,normal,note,submitted,photo)
    SELECT ?,?,?,?,COALESCE(?,zeroblob(0)) FROM state WHERE id=1 AND rev=?
    ON CONFLICT(booking) DO NOTHING
  `)
  const full='照片存储空间不足，请联系管理员清理空间后重试'
  return {
    summary(){
      return new Map(list.all().map(r=>[r.booking,{normal:!!r.normal,submittedAt:r.submitted}]))
    },
    details(id){
      const r=details.get(id)
      return r&&{normal:!!r.normal,note:r.note}
    },
    get(id){
      const r=read.get(id)
      return r&&{normal:!!r.normal,note:r.note,submittedAt:r.submitted,photo:r.photo}
    },
    insert(id,normal,note,submittedAt,photo,rev){
      // Reserve 24 MiB for bookings and mail, with overhead for SQLite pages.
      if(photo?.byteLength&&file&&file!==':memory:'){
        const {bavail,bsize}=statfsSync(file)
        if(bavail*bsize < 24*1024*1024+photo.byteLength+64*1024)throw Error(full)
      }
      try{
        return write.run(id,Number(normal),note,submittedAt,photo,rev).changes===1
      }catch(e){
        if(e.errcode===13)throw Error(photo?full:'存储空间不足，请联系管理员') // SQLITE_FULL
        throw e
      }
    }
  }
}

export function connect(file){
  const db = new DatabaseSync(file)
  let mail,feedback,accounts
  try{
    db.exec('PRAGMA busy_timeout = 5000')
    if(hasTable(db,'state')){
      if(!hasTable(db,'booking_feedback'))snapshotBefore(db,file,'feedback')
      if(!hasTable(db,'accounts'))snapshotBefore(db,file,'accounts')
      else if(!hasTable(db,'account_resets'))snapshotBefore(db,file,'management')
      else if(!hasTable(db,'booking_blocks'))snapshotBefore(db,file,'permissions')
      else if(!hasBlockExpiry(db))snapshotBefore(db,file,'expiry')
      else if(!hasTable(db,'booking_block_history'))snapshotBefore(db,file,'history')
      else if(!hasTable(db,'contact_grants'))snapshotBefore(db,file,'contacts')
    }else{
      if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get())throw new Error('Missing booking state table')
      db.exec(readFileSync(new URL('./drizzle/0000.sql', import.meta.url),'utf8'))
    }
    mail=createMail(db)
    feedback=createFeedback(db,file)
    accounts=createAccounts(db)
  }catch(error){db.close();throw error}
  return {mail,feedback,accounts,DB:{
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
