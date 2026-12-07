export const OFFICES=['学习委员','劳动委员','生活委员','宣传委员','副班长','纪律委员','体育委员','心理委员'];
export const canManageCadres=user=>user?.role==='advisor'||user?.role==='admin'||user?.role==='cadre'&&(user.officeName||user.office_name)==='副班长';
export function roleTitle(user){
  if(user.role==='advisor')return '导员';
  if(user.role==='admin')return '班长（团支书）';
  if(user.role==='cadre')return user.officeName||user.office_name||'班委';
  return '学生';
}
