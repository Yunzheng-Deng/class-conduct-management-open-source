const prefix='conduct-entry-draft:';
const key=(user,semester)=>prefix+user+':'+semester;
export function loadDraft(user,semester){
  try{const value=JSON.parse(localStorage.getItem(key(user,semester))||'null');return value&&value.schema===1&&Array.isArray(value.memberIds)?value:null;}catch{return null;}
}
export function saveDraft(user,semester,value){
  try{
    if(!value.memberIds.length&&!String(value.source||'').trim())localStorage.removeItem(key(user,semester));
    else localStorage.setItem(key(user,semester),JSON.stringify({...value,schema:1,updatedAt:new Date().toISOString()}));
    return true;
  }catch{return false;}
}
export function clearDraft(user,semester){try{localStorage.removeItem(key(user,semester));}catch{}}
