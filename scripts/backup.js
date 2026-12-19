'use strict';
const path=require('node:path');
const fs=require('node:fs');
require('dotenv').config({path:path.resolve(__dirname,'..','.env')});
const Database=require('better-sqlite3');
const {parseKey,encryptFile}=require('./backup-crypto');
const source=path.resolve(process.env.DATABASE_FILE||path.join(process.env.WEENY_DATA_DIR||path.join(__dirname,'..','.data'),'clinic.sqlite'));
const target=process.argv[2]?path.resolve(process.argv[2]):'';
if(!target){console.error('Usage: npm run db:backup -- <encrypted-backup-file.rdcb>');process.exit(1);}
if(target===source){console.error('Backup path must differ from the live database.');process.exit(1);}
if(!fs.existsSync(source)){console.error(`Database file not found: ${source}`);process.exit(1);}
if(fs.existsSync(target)){console.error(`Backup target already exists: ${target}`);process.exit(1);}
let secret=process.env.BACKUP_ENCRYPTION_KEY;
if(!secret&&process.env.NODE_ENV!=='production'){try{secret=JSON.parse(fs.readFileSync(path.join(path.dirname(source),'dev-secrets.json'),'utf8')).backup;}catch{}}
let key;try{key=parseKey(secret);}catch(e){console.error(e.message);process.exit(1);}
fs.mkdirSync(path.dirname(target),{recursive:true});
const raw=`${target}.working-${process.pid}.sqlite`,encrypted=`${target}.working-${process.pid}.rdcb`;
const db=new Database(source,{readonly:true,fileMustExist:true});
db.backup(raw).then(async()=>{const check=new Database(raw,{readonly:true,fileMustExist:true});const result=check.pragma('integrity_check',{simple:true});check.close();if(result!=='ok')throw new Error(`Backup integrity check failed: ${result}`);await encryptFile(raw,encrypted,key);if(fs.existsSync(target))throw new Error(`Backup target already exists: ${target}`);fs.renameSync(encrypted,target);console.log(`Encrypted database backup created and checked: ${target}`);}).catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{db.close();for(const file of [raw,encrypted])try{fs.rmSync(file,{force:true});}catch{}});
