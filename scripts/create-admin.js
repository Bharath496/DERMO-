'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
require('dotenv').config({path:path.resolve(__dirname,'..','.env')});
const Database = require('better-sqlite3');

const email = String(process.argv[2] || '').trim().toLowerCase();
const reset = process.argv[3] === '--reset';
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error('Usage: npm run admin:create -- admin@example.com'); process.exit(1); }
const file = path.resolve(process.env.DATABASE_FILE || path.join(process.env.WEENY_DATA_DIR || path.join(__dirname,'..','.data'),'clinic.sqlite'));
fs.mkdirSync(path.dirname(file),{recursive:true});
const db=new Database(file);db.exec(`CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT NOT NULL UNIQUE COLLATE NOCASE,password_hash TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT(datetime('now')),last_login_at TEXT)`);
function hiddenPassword(prompt){return new Promise((resolve,reject)=>{if(!process.stdin.isTTY||!process.stdin.setRawMode)return reject(new Error('Run this command in an interactive terminal.'));process.stdout.write(prompt);process.stdin.setEncoding('utf8');process.stdin.setRawMode(true);process.stdin.resume();let value='';const onData=key=>{if(key==='\u0003'){process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');process.exit(130);}if(key==='\r'||key==='\n'){process.stdin.removeListener('data',onData);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');resolve(value);return;}if(key==='\u007f'||key==='\b'){value=value.slice(0,-1);return;}if(key.length===1&&key>=' '){value+=key;}};process.stdin.on('data',onData);});}
const passwordPrompt = process.env.ADMIN_INITIAL_PASSWORD
  ? Promise.resolve(process.env.ADMIN_INITIAL_PASSWORD)
  : hiddenPassword('Choose a unique admin password (12+ characters): ');
passwordPrompt.then(password=>{
  if(password.length<12){console.error('Use at least 12 characters.');db.close();process.exit(1);}
  const salt=crypto.randomBytes(16),hash=crypto.scryptSync(password,salt,64).toString('hex');
  try{if(reset){const result=db.prepare('UPDATE admins SET password_hash=? WHERE email=?').run(`${salt.toString('hex')}:${hash}`,email);if(!result.changes)throw Object.assign(new Error('No administrator exists with that email.'),{code:'ADMIN_NOT_FOUND'});console.log(`Administrator password reset: ${email}`);}else{db.prepare('INSERT INTO admins(email,password_hash) VALUES(?,?)').run(email,`${salt.toString('hex')}:${hash}`);console.log(`Administrator created: ${email}`);}}
  catch(e){console.error(e.code==='SQLITE_CONSTRAINT_UNIQUE'?'That email already has an admin account.':e.message);process.exitCode=1;}
  db.close();
}).catch(e=>{console.error(e.message);process.exitCode=1;});
