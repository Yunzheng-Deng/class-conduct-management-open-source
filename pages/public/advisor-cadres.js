import {OFFICES,roleTitle} from './roles.js';
import {newSubmissionId} from './submission-id.js';

export function createAdvisorCadrePage({state,api,$,$$,esc,heading,openDialog,closeDialog,busy,toast,dateTime}){
  let sequence=0,page=1,semesterClass='';
  const position=user=>user.role==='admin'?'admin':user.role==='cadre'?user.office_name:'student';
  const describe=raw=>JSON.parse(raw).map(user=>user.name+' · '+roleTitle(user)).join('；');

  async function render(){
    const root=$('#content'),classNumber=state.user.classNumber,seq=++sequence;
    if(semesterClass!==classNumber){semesterClass=classNumber;page=1;}
    const active=()=>root.isConnected&&state.view==='cadres'&&state.user.role==='advisor'&&state.user.classNumber===classNumber&&seq===sequence;
    const [data,history]=await Promise.all([api('/cadres'),api('/cadres/history?page='+page)]);
    if(!active())return;
    const users=data.rows,chair=users.find(user=>user.role==='admin');
    const person=user=>`<article class="cadre-person"><div><strong>${esc(user.name)}</strong><p class="muted">${esc(user.student_no)}</p><span class="badge">${esc(roleTitle(user))}</span>${user.status==='disabled'?'<span class="badge void">账号停用</span>':''}</div><div class="cadre-actions"><button type="button" data-advisor-cadre="${esc(user.id)}">${user.role==='student'?'设置职位':'更改职位'}</button></div></article>`;
    root.innerHTML=heading('班委管理','')+
      '<section class="card"><div class="table-title"><h2>现任班干</h2></div><div class="cadre-list">'+users.filter(user=>user.role!=='student').map(person).join('')+'</div></section>'+
      '<section class="card"><div class="table-title"><h2>学生</h2></div><input id="advisor-cadre-search" aria-label="查找学生" placeholder="输入姓名或学号"><div id="advisor-cadre-students" class="cadre-list"></div></section>'+
      '<section class="card"><div class="table-title"><h2>调整记录</h2></div>'+history.rows.map(log=>`<article class="log"><div class="log-head"><strong>${esc(log.advisor_name)}</strong><time>${esc(dateTime(log.operated_at))}</time></div><p>${esc(log.operation_reason)}</p><details><summary>查看调整前后</summary><p>原职位：${esc(describe(log.before_data))}</p><p>新职位：${esc(describe(log.after_data))}</p></details></article>`).join('')+
      (history.rows.length?'':'<div class="empty">暂无调整记录</div>')+
      `<div class="pagination"><span>共 ${history.count} 条 · 第 ${page} 页</span><button type="button" id="advisor-cadre-previous" ${page<=1?'disabled':''}>上一页</button><button type="button" id="advisor-cadre-next" ${page*100>=history.count?'disabled':''}>下一页</button></div></section>`;

    function showDialog(target){
      const submissionId=newSubmissionId();
      const choices=[['student','学生（不担任班干）'],['admin','班长（团支书）'],...OFFICES.map(office=>[office,office])];
      const candidates=users.filter(user=>user.id!==target.id&&user.status==='enabled');
      openDialog('<h2>设置班干职位</h2><p>'+esc(target.name)+' · '+esc(target.student_no)+'</p><form id="advisor-cadre-form"><label for="advisor-cadre-position">职位</label><select id="advisor-cadre-position" name="position">'+choices.map(([value,label])=>'<option value="'+esc(value)+'" '+(value===position(target)?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select><div id="advisor-successor-field" hidden><label for="advisor-successor">接任班长</label><select id="advisor-successor" name="successorId"><option value="">请选择接任班长</option>'+candidates.map(user=>'<option value="'+esc(user.id)+'">'+esc(user.name)+' · '+esc(user.student_no)+'</option>').join('')+'</select></div><p id="advisor-chair-hint" class="muted" hidden></p><div class="form-footer"><button type="submit" class="primary">确认设置</button></div></form>');
      const form=$('#advisor-cadre-form'),picker=$('#advisor-cadre-position'),successor=$('#advisor-successor'),hint=$('#advisor-chair-hint');
      const update=()=>{
        const outgoing=target.role==='admin'&&picker.value!=='admin';
        $('#advisor-successor-field').hidden=!outgoing;
        successor.disabled=!outgoing;successor.required=outgoing;
        hint.hidden=!outgoing&&!(picker.value==='admin'&&target.role!=='admin');
        hint.textContent=outgoing?'当前班长调整职位时，请同时选择接任人。':chair?chair.name+'将交接班长职位，并恢复为学生。':'';
      };
      picker.onchange=update;update();
      form.onsubmit=event=>{
        event.preventDefault();
        busy($('button[type="submit"]',form),async()=>{
          if(!active()){closeDialog();return;}
          const value=picker.value,role=value==='admin'?'admin':value==='student'?'student':'cadre';
          if(value===position(target)){toast('职位没有变化');return;}
          const next=choices.find(([id])=>id===value)[1];
          const incoming=users.find(user=>user.id===successor.value);
          let message=target.name+' → '+next;
          if(target.role==='admin')message+='\n'+incoming.name+' → 班长（团支书）';
          else if(role==='admin')message+='\n'+chair.name+' → 学生';
          if(!confirm('确认调整软件技术'+classNumber+'班的职位？\n\n'+message))return;
          await api('/cadres/manage',{
            targetId:target.id,role,officeName:role==='cadre'?value:'',
            successorId:target.role==='admin'&&role!=='admin'?successor.value:'',
            versions:Object.fromEntries(users.map(user=>[user.id,user.updated_at])),submissionId
          });
          closeDialog();toast('班干职位已更新');
          if(active())await render();
        });
      };
    }
    function bind(){
      $$('[data-advisor-cadre]',root).forEach(button=>button.onclick=()=>showDialog(users.find(user=>user.id===button.dataset.advisorCadre)));
    }
    function showStudents(search=''){
      $('#advisor-cadre-students',root).innerHTML=users.filter(user=>user.role==='student'&&(user.name+' '+user.student_no).includes(search)).map(person).join('')||'<div class="empty">暂无匹配学生</div>';
      bind();
    }
    showStudents();
    $('#advisor-cadre-search',root).oninput=event=>showStudents(event.target.value.trim());
    $('#advisor-cadre-previous',root).onclick=()=>{page--;render().catch(error=>toast(error.message));};
    $('#advisor-cadre-next',root).onclick=()=>{page++;render().catch(error=>toast(error.message));};
  }
  return render;
}
