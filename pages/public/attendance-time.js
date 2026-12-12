export const POINTS_PER_LESSON=2;
export function absencePoints(lessons){
  return Number.isInteger(lessons)&&lessons>0&&lessons<=10000/POINTS_PER_LESSON
    ? lessons*POINTS_PER_LESSON : null;
}

// Old entries keep their original numeric arrays; new entries contain one literal description.
export function attendanceTimeText(value){
  let periods=value;
  if(typeof periods==='string'){try{periods=JSON.parse(periods);}catch{return periods;}}
  if(!Array.isArray(periods)||!periods.length)return '';
  if(periods.length===1&&typeof periods[0]==='string')return periods[0];
  return periods.every(Number.isInteger)?`第${periods.join('、')}节`:'';
}
export function attendancePeriodKey(value){
  const text=attendanceTimeText(value).trim();
  const match=/^第\s*(\d+(?:\s*[、,，]\s*\d+)*)\s*节$/.exec(text);
  if(!match)return text;
  const numbers=[...new Set(match[1].split(/[、,，]/).map(item=>Number(item.trim())))];
  if(numbers.some(n=>!Number.isInteger(n)||n<1||n>30))return text;
  return `第${numbers.sort((a,b)=>a-b).join('、')}节`;
}
