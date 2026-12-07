// Old entries keep their original numeric arrays; new entries contain one literal description.
export function attendanceTimeText(value){
  let periods=value;
  if(typeof periods==='string'){try{periods=JSON.parse(periods);}catch{return periods;}}
  if(!Array.isArray(periods)||!periods.length)return '';
  if(periods.length===1&&typeof periods[0]==='string')return periods[0];
  return periods.every(Number.isInteger)?`第${periods.join('、')}节`:'';
}
