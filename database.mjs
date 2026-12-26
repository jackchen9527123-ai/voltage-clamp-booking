import {createMail} from './mail.mjs'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'

export function connect(file){
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout = 5000')
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='state'").get()){
    db.exec(readFileSync(new URL('./drizzle/0000.sql', import.meta.url),'utf8'))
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
