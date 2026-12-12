export const DEFAULT_OVERVIEW_SORT={key:'student_no',dir:'asc'};

const NUMERIC_KEYS=new Set(['leave_count','absent_count','late_count','plus','minus','total']);

export function nextOverviewSort(current,key){
  const active=current||DEFAULT_OVERVIEW_SORT;
  if(active.key===key)return {key,dir:active.dir==='asc'?'desc':'asc'};
  return {key,dir:NUMERIC_KEYS.has(key)?'desc':'asc'};
}

export function filterAndSortOverview(rows,{search='',belowBase=false,baseTenths=2900,sort=DEFAULT_OVERVIEW_SORT}={}){
  const list=Array.isArray(rows)?rows:[];
  const keyword=String(search||'').trim();
  const filtered=list.filter(r=>{
    if(belowBase&&Number(r.total)>=baseTenths)return false;
    if(keyword&&!(String(r.student_no||'')+' '+String(r.name||'')).includes(keyword))return false;
    return true;
  });
  const key=sort?.key||'student_no';
  const dir=sort?.dir==='desc'?-1:1;
  return filtered.slice().sort((a,b)=>{
    let diff=0;
    if(NUMERIC_KEYS.has(key)){
      diff=(Number(a[key]||0)-Number(b[key]||0))*dir;
    }else{
      diff=String(a.student_no||'').localeCompare(String(b.student_no||''))*dir;
    }
    return diff||String(a.student_no||'').localeCompare(String(b.student_no||''));
  });
}
