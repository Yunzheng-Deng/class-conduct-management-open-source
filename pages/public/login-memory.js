const studentKey='conduct.rememberedStudentNo';
const storeName='credentials';
const entryKey='remembered-login';
const encoder=new TextEncoder(),decoder=new TextDecoder();

export function lastStudentNo(){try{return localStorage.getItem(studentKey)||'';}catch{return '';}}
export function rememberStudentNo(studentNo){try{localStorage.setItem(studentKey,String(studentNo));}catch{}}
async function access(mode,operation){
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('conduct-login-memory',1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(storeName))request.result.createObjectStore(storeName);};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('浏览器暂时无法保存登录设置'));
  });
  return new Promise((resolve,reject)=>{
    let result;const transaction=db.transaction(storeName,mode),request=operation(transaction.objectStore(storeName));
    request.onsuccess=()=>{result=request.result;};
    transaction.oncomplete=()=>{db.close();resolve(result);};transaction.onerror=()=>{db.close();reject(transaction.error);};transaction.onabort=()=>{db.close();reject(transaction.error||Error('登录设置未保存'));};
  });
}
export async function forgetPassword(){await access('readwrite',store=>store.delete(entryKey));}
export async function loadRememberedLogin(){
  try{
    const record=await access('readonly',store=>store.get(entryKey));
    if(!record||record.version!==1)return null;
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv},record.key,record.cipher);
    const value=JSON.parse(decoder.decode(plain));
    return typeof value.studentNo==='string'&&typeof value.password==='string'?value:null;
  }catch{return null;}
}
export async function rememberLogin(studentNo,password,enabled){
  rememberStudentNo(studentNo);
  if(!enabled){await forgetPassword();return;}
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,encoder.encode(JSON.stringify({studentNo,password})));
  // Browser storage keeps a non-exportable key and encrypted bytes, never a plaintext password.
  await access('readwrite',store=>store.put({version:1,key,iv,cipher},entryKey));
}
export async function updateRememberedLogin(studentNo,password){
  const old=await loadRememberedLogin();if(old?.studentNo===studentNo)await rememberLogin(studentNo,password,true);
}
