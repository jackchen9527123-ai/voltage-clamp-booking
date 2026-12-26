import {readFileSync as read,writeFileSync as write,mkdirSync,cpSync} from 'node:fs'
mkdirSync('dist/server',{recursive:true})
cpSync('drizzle','dist/server/drizzle',{recursive:true})
let html=read('index.html','utf8').replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+read('style.css')+'</style>').replace('<script src="/app.js"></script>',()=>'<script>'+read('app.js')+'</script>')
write('dist/server/index.js','const page='+JSON.stringify(html)+';\n'+read('worker.js'))
