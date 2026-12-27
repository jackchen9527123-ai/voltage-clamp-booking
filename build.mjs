import {readFileSync as read,writeFileSync as write,mkdirSync,cpSync} from 'node:fs'
mkdirSync('dist/server',{recursive:true})
cpSync('drizzle','dist/server/drizzle',{recursive:true})
const contact=read('contact.js','utf8')+'\n'
let html=read('index.html','utf8').replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+read('style.css')+'</style>').replace('<script src="/app.js"></script>',()=>'<script>'+contact+read('export.js')+'\n'+read('app.js')+'</script>')
write('dist/server/index.js','const page='+JSON.stringify(html)+';\n'+contact+read('worker.js'))
