import {createMail} from './mail.mjs'
import {DatabaseSync} from 'node:sqlite'
import {closeSync,existsSync,fchmodSync,fsyncSync,linkSync,openSync,readFileSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

// Publish a verified snapshot before starting delivery with the new provider.
// Hard-linking on the same filesystem is atomic and never replaces an existing backup.
function snapshotBeforeEmailJS(db,file){
  if(file===':memory:'||!file)return
  const target=file+'.pre-emailjs.bak'
  if(existsSync(target))return
  const rows='SELECT id,rev,data FROM state ORDER BY id'
  const original=db.prepare(rows).all()
  if(!original.length)return
  const temporary=target+'.'+randomUUID()+'.tmp'
  const descriptor=openSync(temporary,'wx',0o600)
  try{
    fchmodSync(descriptor,0o600)
    db.prepare('VACUUM INTO ?').run(temporary)
    const copy=new DatabaseSync(temporary,{readOnly:true})
    try{
      if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||
         JSON.stringify(copy.prepare(rows).all())!==JSON.stringify(original)){
        throw new Error('SQLite snapshot verification failed')
      }
    }finally{
      copy.close()
    }
    fsyncSync(descriptor)
    try{linkSync(temporary,target)}
    catch(error){if(error.code!=='EEXIST')throw error}
    console.log('PRE_EMAILJS_BACKUP_OK')
  }finally{
    closeSync(descriptor)
    unlinkSync(temporary)
  }
}


export function connect(file){
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout = 5000')
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='state'").get()){
    db.exec(readFileSync(new URL('./drizzle/0000.sql', import.meta.url),'utf8'))
  }else{
    try{snapshotBeforeEmailJS(db,file)}
    catch(error){db.close();throw error}
  }
  const mail=createMail(db)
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
