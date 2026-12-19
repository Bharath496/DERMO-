'use strict';

const crypto=require('node:crypto');
const fs=require('node:fs');
const {pipeline}=require('node:stream/promises');
const MAGIC=Buffer.from('RDCB1');
const HEADER_LENGTH=MAGIC.length+12;
const TAG_LENGTH=16;

function parseKey(value){const key=Buffer.from(String(value||''),'base64');if(key.length!==32)throw new Error('BACKUP_ENCRYPTION_KEY must be base64 for exactly 32 random bytes.');return key;}
async function encryptFile(source,target,key){
  const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);
  const out=fs.createWriteStream(target,{flags:'wx',mode:0o600});
  try{
    await new Promise((resolve,reject)=>out.write(Buffer.concat([MAGIC,nonce]),e=>e?reject(e):resolve()));
    await pipeline(fs.createReadStream(source),cipher,out,{end:false});
    await new Promise((resolve,reject)=>out.write(cipher.getAuthTag(),e=>e?reject(e):resolve()));
    await new Promise((resolve,reject)=>out.end(e=>e?reject(e):resolve()));
  }catch(e){out.destroy();throw e;}
}
async function decryptFile(source,target,key){
  const stat=fs.statSync(source);if(stat.size<HEADER_LENGTH+TAG_LENGTH)throw new Error('Backup file is truncated.');
  const fd=fs.openSync(source,'r');let header,tag;
  try{header=Buffer.alloc(HEADER_LENGTH);fs.readSync(fd,header,0,HEADER_LENGTH,0);tag=Buffer.alloc(TAG_LENGTH);fs.readSync(fd,tag,0,TAG_LENGTH,stat.size-TAG_LENGTH);}finally{fs.closeSync(fd);}
  if(!header.subarray(0,MAGIC.length).equals(MAGIC))throw new Error('Not a Ramkumar Dermo Clinic encrypted backup.');
  const decipher=crypto.createDecipheriv('aes-256-gcm',key,header.subarray(MAGIC.length));decipher.setAuthTag(tag);
  const out=fs.createWriteStream(target,{flags:'wx',mode:0o600});
  try{await pipeline(fs.createReadStream(source,{start:HEADER_LENGTH,end:stat.size-TAG_LENGTH-1}),decipher,out);}
  catch(e){out.destroy();try{fs.rmSync(target,{force:true});}catch{}throw new Error('Backup authentication failed. Check BACKUP_ENCRYPTION_KEY and file integrity.');}
}
module.exports={MAGIC,parseKey,encryptFile,decryptFile};
