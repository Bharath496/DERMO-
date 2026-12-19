'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const Database=require('better-sqlite3');
const {parseKey,encryptFile,decryptFile}=require('../scripts/backup-crypto');

test('encrypted backup files round-trip and reject tampering or a wrong key',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rdc-backup-'));
  const source=path.join(dir,'source.sqlite'),encrypted=path.join(dir,'backup.rdcb'),restored=path.join(dir,'restored.sqlite');
  const data=Buffer.concat([Buffer.from('SQLite format 3\0'),crypto.randomBytes(1024)]),key=crypto.randomBytes(32);
  try{
    fs.writeFileSync(source,data);await encryptFile(source,encrypted,key);
    const envelope=fs.readFileSync(encrypted);assert.equal(envelope.subarray(0,5).toString(),'RDCB1');assert.notEqual(envelope.subarray(17,-16).includes(data.subarray(0,16)),true);
    await decryptFile(encrypted,restored,key);assert.deepEqual(fs.readFileSync(restored),data);
    await assert.rejects(()=>decryptFile(encrypted,path.join(dir,'wrong.sqlite'),crypto.randomBytes(32)),/authentication failed/);
    const tampered=Buffer.from(envelope);tampered[20]^=1;fs.writeFileSync(encrypted,tampered);
    await assert.rejects(()=>decryptFile(encrypted,path.join(dir,'tampered.sqlite'),key),/authentication failed/);
    assert.throws(()=>parseKey('not-a-backup-key'),/32 random bytes/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('backup and restore commands create an integrity-checked database copy without overwriting',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rdc-backup-cli-'));
  const source=path.join(dir,'source.sqlite'),backup=path.join(dir,'clinic.rdcb'),restored=path.join(dir,'restored.sqlite');
  const db=new Database(source);db.exec('CREATE TABLE schema_migrations(version INTEGER); INSERT INTO schema_migrations VALUES(2); CREATE TABLE sample(value TEXT); INSERT INTO sample VALUES(\'clinic data\');');db.close();
  const key=crypto.randomBytes(32).toString('base64'),env={...process.env,DATABASE_FILE:source,BACKUP_ENCRYPTION_KEY:key};
  try{
    execFileSync(process.execPath,[path.join(__dirname,'..','scripts','backup.js'),backup],{env,stdio:'pipe'});
    execFileSync(process.execPath,[path.join(__dirname,'..','scripts','restore.js'),backup,restored],{env,stdio:'pipe'});
    const copy=new Database(restored,{readonly:true});assert.equal(copy.pragma('integrity_check',{simple:true}),'ok');assert.equal(copy.prepare('SELECT value FROM sample').get().value,'clinic data');copy.close();
    assert.throws(()=>execFileSync(process.execPath,[path.join(__dirname,'..','scripts','restore.js'),backup,restored],{env,stdio:'pipe'}));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
