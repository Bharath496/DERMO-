'use strict';
const path=require('node:path');
const fs=require('node:fs');
const Database=require('better-sqlite3');
require('dotenv').config({path:path.resolve(__dirname,'..','.env')});
const {parseKey,decryptFile}=require('./backup-crypto');
const source=process.argv[2]?path.resolve(process.argv[2]):'';
const target=process.argv[3]?path.resolve(process.argv[3]):'';
if(!source||!target){console.error('Usage: npm run db:restore -- <encrypted-backup.rdcb> <new-database-file.sqlite>');process.exit(1);}
if(source===target){console.error('Backup and restore paths must differ.');process.exit(1);}
if(!fs.existsSync(source)){console.error(`Backup file not found: ${source}`);process.exit(1);}
if(fs.existsSync(target)){console.error(`Restore target already exists. Preserve the current database and choose a new path: ${target}`);process.exit(1);}
let secret=process.env.BACKUP_ENCRYPTION_KEY;
if(!secret&&process.env.NODE_ENV!=='production'){try{secret=JSON.parse(fs.readFileSync(path.join(__dirname,'..','.data','dev-secrets.json'),'utf8')).backup;}catch{}}
let key;try{key=parseKey(secret);}catch(e){console.error(e.message);process.exit(1);}
fs.mkdirSync(path.dirname(target),{recursive:true});
const temp=`${target}.restore-${process.pid}.sqlite`;
decryptFile(source,temp,key).then(()=>{
  const db=new Database(temp,{readonly:true,fileMustExist:true});
  try{const integrity=db.pragma('integrity_check',{simple:true});if(integrity!=='ok')throw new Error(`Restored database integrity check failed: ${integrity}`);if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version>=2 LIMIT 1').get())throw new Error('Backup does not contain the expected clinic schema.');}
  finally{db.close();}
  if(fs.existsSync(target))throw new Error(`Restore target already exists: ${target}`);
  fs.renameSync(temp,target);console.log(`Encrypted backup restored and checked: ${target}`);
}).catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{try{fs.rmSync(temp,{force:true});}catch{}});
