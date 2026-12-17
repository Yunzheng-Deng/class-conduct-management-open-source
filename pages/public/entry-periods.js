import {parsePeriods,formatPeriods} from './period-picker.js';

export function entryPeriods(value){
  const selected=new Set();
  for(const part of (Array.isArray(value)?value:[value])){
    const text=String(part??'').replace(/\s/g,'');
    const exact=parsePeriods(text);
    if(exact?.size){
      for(const k of exact)selected.add(k);
      continue;
    }
    for(const key of text.split(/[、,，]/)){
      const n=key.replace(/[一二三四五六七八]/g,c=>'一二三四五六七八'.indexOf(c)+1);
      const block=n.match(/^第?([1-4])节?大课(?:第?([12])(?:节小课|小节|小课|节))?$/);
      const single=n.match(/^第?([1-8])(?:节小课|小节|小课|节)?$/);
      if(block){
        const end=Number(block[1])*2;
        if(block[2]!=='2')selected.add(String(end-1));
        if(block[2]!=='1')selected.add(String(end));
      }else if(single)selected.add(single[1]);
      else return [];
    }
  }
  return [...selected].map(k=>Number(k)||k);
}

export function entryTime(periods){
  return formatPeriods(new Set(periods.map(String)));
}

export function entryLessons(periods){
  return periods.length;
}
