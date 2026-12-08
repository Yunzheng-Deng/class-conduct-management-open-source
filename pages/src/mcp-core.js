export const SERVER_INFO={name:'class-conduct-mcp',version:'1.0.0'};
export const SUPPORTED_PROTOCOLS=['2025-06-18','2025-03-26','2024-11-05'];

export const MCP_INSTRUCTIONS=`班级考勤操行分系统 MCP 服务（封装 /api/agent/v1）。使用约定：
1. 解析“今天、昨天、本周”等相对日期前，先调 get_context 按返回的 beijingTime（北京时间）换算为 YYYY-MM-DD。
2. 考勤默认扣分标准：迟到 1 次扣 2 分（deductionPoints: 2）；旷课一小节扣 2 分（deductionPoints: 2）；旷课一大节/两小节扣 4 分（deductionPoints: 4）；请假不扣分，reason 仅填纯原因（如“生病”“身体不适”，不要写“因…请假”）。
3. 写入前先调 list_students 获取 member_id。遇到同名多人、查无此人或课节单位不清（如只说“旷了一节”未区分大节/小节）时，必须先请用户核对，严禁猜测写入。
4. 新增、更正、作废均须先调 preview_write 展示学生、日期、课节、分值变化（deltaTenths 以十分之一分为单位，-20 表示扣 2 分），获用户明确确认后再调 commit_write（confirmed: true）。用户取消时不调用 commit_write。
5. 从图片、表格、文档批量登记时，由客户端提取待核对清单，每行指回原材料出处（图片区域/表名行号/文档段落）并对识别不清的字段标“待核对”；经用户核实后再分批（每批最多 12 条）提交结构化字段。`;

const weekdays=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];

export function beijingTime(nowDate=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{
    timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(nowDate).map(part=>[part.type,part.value]));
  const date=`${parts.year}-${parts.month}-${parts.day}`;
  const time=`${parts.hour}:${parts.minute}:${parts.second}`;
  const weekday=weekdays[new Date(`${date}T00:00:00+08:00`).getUTCDay()];
  return {timezone:'Asia/Shanghai',date,time,weekday,iso:`${date}T${time}+08:00`};
}

const classProperty={type:'string',description:'可选班级编号，须与令牌签发班级一致'};
const studentsProperty={type:'array',items:{type:'string'},maxItems:47,description:'可选，按学号或完整姓名匹配（可传多个）'};
const operationSchema={
  type:'object',
  required:['type','action'],
  properties:{
    type:{type:'string',enum:['attendance','score'],description:'attendance=考勤，score=手工操行分'},
    action:{type:'string',enum:['create','update','void'],description:'create=新增，update=更正，void=作废'},
    memberId:{type:'string',description:'新增必填，由 list_students 返回的 member_id'},
    id:{type:'string',description:'更正/作废必填，目标记录 ID'},
    version:{type:'integer',minimum:1,description:'更正/作废必填，当前记录版本号'},
    explanation:{type:'string',description:'更正/作废必填，操作原因说明'},
    date:{type:'string',description:'日期 YYYY-MM-DD（create/update 必填）'},
    kind:{type:'string',enum:['leave','absent','late'],description:'考勤类型：leave 请假、absent 旷课、late 迟到'},
    timeText:{type:'string',description:'考勤课节说明（如“上午第一大节”），与 periods 二选一'},
    periods:{type:'array',items:{type:'integer',minimum:1,maximum:12},description:'数字课节数组（如 [3,4]），与 timeText 二选一'},
    reason:{type:'string',description:'请假填纯原因（不含“因…请假”）；操行分填事由'},
    deductionPoints:{type:'number',minimum:0,description:'迟到/旷课扣分值（正数，如迟到 2、旷课一小节 2、旷课一大节 4）'},
    points:{type:'number',description:'手工操行分加减值（最多一位小数，加分正数、扣分负数）'},
    source:{type:'string',description:'手工操行分来源说明（可选）'},
    confirmDuplicate:{type:'boolean',description:'确认为有意重复事项时传 true'}
  },
  additionalProperties:false
};

export const TOOLS=[
  {
    name:'get_context',
    description:'获取当前令牌所属班级、登录账号与权限角色、当前学期 ID，以及权威北京时间当天日期与星期。解析“今天/本周”等相对日期前先调用。',
    inputSchema:{type:'object',properties:{class:classProperty},additionalProperties:false},
    annotations:{title:'查询班级与当前上下文',readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name:'list_semesters',
    description:'列出令牌所属班级的当前学期和已归档学期（归档学期只读）。',
    inputSchema:{type:'object',properties:{class:classProperty},additionalProperties:false},
    annotations:{title:'查询学期列表',readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name:'list_students',
    description:'查询班级名单、学号、姓名及写入所需的 member_id。可传 students 按学号或完整姓名批量查询；学生令牌仅返回本人。若返回 missing（未找到）或 ambiguous（同名多人），必须先请用户核对。',
    inputSchema:{
      type:'object',
      properties:{class:classProperty,semester:{type:'string',description:'学期 ID，省略时默认当前学期'},students:studentsProperty},
      additionalProperties:false
    },
    annotations:{title:'查询班级名单',readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name:'query_scores',
    description:'查询个人、多人或全班的学期操行分汇总（summary，分值单位为十分之一分，如 2900=290.0 分）及加扣分明细（rows，每页 100 条）。',
    inputSchema:{
      type:'object',
      properties:{
        class:classProperty,semester:{type:'string'},students:studentsProperty,
        date:{type:'string',description:'单日 YYYY-MM-DD（不可与 from/to 同传）'},
        from:{type:'string',description:'开始日期 YYYY-MM-DD（含当日）'},
        to:{type:'string',description:'结束日期 YYYY-MM-DD（含当日）'},
        status:{type:'string',enum:['valid','void']},
        page:{type:'integer',minimum:1,maximum:100000}
      },
      additionalProperties:false
    },
    annotations:{title:'查询操行分与统计',readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name:'query_attendance',
    description:'查询考勤明细（rows，每页 100 条）和有效考勤统计（totals）。无具体日期的历史汇总仅计入整学期统计，指定 date 或 from/to 时自动排除。',
    inputSchema:{
      type:'object',
      properties:{
        class:classProperty,semester:{type:'string'},students:studentsProperty,
        date:{type:'string',description:'单日 YYYY-MM-DD（不可与 from/to 同传）'},
        from:{type:'string',description:'开始日期 YYYY-MM-DD（含当日）'},
        to:{type:'string',description:'结束日期 YYYY-MM-DD（含当日）'},
        kind:{type:'string',enum:['leave','absent','late']},
        status:{type:'string',enum:['valid','void']},
        page:{type:'integer',minimum:1,maximum:100000}
      },
      additionalProperties:false
    },
    annotations:{title:'查询考勤与统计',readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
  },
  {
    name:'preview_write',
    description:'预览 1 至 12 条考勤或手工操行分的新增/更正/作废操作，不改动正式数据。返回 15 分钟有效 previewId 与逐条分值变化（deltaTenths）。迟到默认扣 2 分，旷课一小节扣 2 分、一大节（两小节）扣 4 分；请假不扣分且 reason 只填纯原因。批内任一行无效整批拒绝。',
    inputSchema:{
      type:'object',
      required:['semesterId','operations'],
      properties:{
        class:classProperty,
        semesterId:{type:'string',description:'当前学期 ID（归档学期不可写入）'},
        operations:{type:'array',minItems:1,maxItems:12,items:operationSchema,description:'1 至 12 条写入操作'}
      },
      additionalProperties:false
    },
    annotations:{title:'预览考勤与操行分写入',readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}
  },
  {
    name:'commit_write',
    description:'确认并正式提交已生成的写入预览。必须先向用户展示 preview_write 影响并获明确同意后方可调用，confirmed 必须为 true。同一 previewId 重复提交幂等返回原回执。',
    inputSchema:{
      type:'object',
      required:['previewId','confirmed'],
      properties:{
        class:classProperty,
        previewId:{type:'string',description:'preview_write 返回的 previewId'},
        confirmed:{type:'boolean',description:'必须为 true，确认写入正式数据'}
      },
      additionalProperties:false
    },
    annotations:{title:'确认提交考勤与操行分写入',readOnlyHint:false,destructiveHint:true,idempotentHint:true,openWorldHint:false}
  }
];

function toolResult(payload,isError=false){
  return {isError,content:[{type:'text',text:JSON.stringify(payload,null,2)}]};
}

function assertObject(value,label='参数'){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(new Error(`${label}必须为对象`),{status:400});
  return value;
}

function assertAllowedKeys(obj,allowed){
  for(const key of Object.keys(obj)){
    if(!allowed.includes(key))throw Object.assign(new Error(`不支持参数 ${key}`),{status:400});
  }
}

function buildStudentQuery(args,allowed){
  assertAllowedKeys(args,allowed);
  const query={};
  for(const key of allowed){
    if(args[key]===undefined)continue;
    if(key==='students'){
      if(!Array.isArray(args.students)||args.students.some(item=>typeof item!=='string'||!item.trim()))
        throw Object.assign(new Error('students 须为非空字符串数组'),{status:400});
      if(args.students.length)query.student=args.students;
    }else if(key==='page'){
      if(!Number.isInteger(args.page)||args.page<1||args.page>100000)
        throw Object.assign(new Error('page 须为 1 至 100000 的整数'),{status:400});
      query.page=String(args.page);
    }else{
      if(typeof args[key]!=='string')throw Object.assign(new Error(`${key} 须为字符串`),{status:400});
      query[key]=args[key];
    }
  }
  return query;
}

function analyzeStudentLookup(selectors,rows){
  const missing=[],ambiguous=[];
  for(const raw of selectors){
    const selector=raw.trim();
    const matched=rows.filter(row=>row.student_no===selector||row.name===selector);
    if(matched.length===0)missing.push(selector);
    else if(matched.length>1)ambiguous.push({
      query:selector,
      matches:matched.map(row=>({member_id:row.member_id,student_no:row.student_no,name:row.name}))
    });
  }
  return {missing,ambiguous,needsDisambiguation:missing.length>0||ambiguous.length>0};
}

export function negotiateProtocol(requested){
  if(typeof requested==='string'&&SUPPORTED_PROTOCOLS.includes(requested))return requested;
  return SUPPORTED_PROTOCOLS[0];
}

export function createMcpHandler({invoke,now=()=>new Date()}){
  async function callTool(name,rawArgs){
    const args=rawArgs===undefined?{}:assertObject(rawArgs,'arguments');
    if(name==='get_context'){
      assertAllowedKeys(args,['class']);
      const query=args.class!==undefined?{class:args.class}:{};
      const res=await invoke({method:'GET',path:'/context',query});
      if(!res.ok)return toolResult({status:res.status,...res.body},true);
      return toolResult({...res.body,beijingTime:beijingTime(now())});
    }
    if(name==='list_semesters'){
      assertAllowedKeys(args,['class']);
      const query=args.class!==undefined?{class:args.class}:{};
      const res=await invoke({method:'GET',path:'/semesters',query});
      return res.ok?toolResult(res.body):toolResult({status:res.status,...res.body},true);
    }
    if(name==='list_students'){
      const query=buildStudentQuery(args,['class','semester','students']);
      const res=await invoke({method:'GET',path:'/students',query});
      if(!res.ok)return toolResult({status:res.status,...res.body},true);
      const selectors=Array.isArray(args.students)?args.students:[];
      if(!selectors.length)return toolResult(res.body);
      return toolResult({...res.body,lookup:analyzeStudentLookup(selectors,res.body.rows||[])});
    }
    if(name==='query_scores'){
      const query=buildStudentQuery(args,['class','semester','students','date','from','to','status','page']);
      const res=await invoke({method:'GET',path:'/scores',query});
      return res.ok?toolResult(res.body):toolResult({status:res.status,...res.body},true);
    }
    if(name==='query_attendance'){
      const query=buildStudentQuery(args,['class','semester','students','date','from','to','kind','status','page']);
      const res=await invoke({method:'GET',path:'/attendance',query});
      return res.ok?toolResult(res.body):toolResult({status:res.status,...res.body},true);
    }
    if(name==='preview_write'){
      assertAllowedKeys(args,['class','semesterId','operations']);
      if(typeof args.semesterId!=='string'||!args.semesterId.trim())
        return toolResult({status:400,error:'semesterId 不能为空'},true);
      if(!Array.isArray(args.operations)||args.operations.length<1||args.operations.length>12)
        return toolResult({status:400,error:'operations 须包含 1 至 12 条操作'},true);
      const query=args.class!==undefined?{class:args.class}:{};
      const res=await invoke({method:'POST',path:'/preview',query,body:{semesterId:args.semesterId,operations:args.operations}});
      return res.ok?toolResult(res.body):toolResult({status:res.status,...res.body},true);
    }
    if(name==='commit_write'){
      assertAllowedKeys(args,['class','previewId','confirmed']);
      if(args.confirmed!==true)
        return toolResult({status:400,code:'CONFIRMATION_REQUIRED',error:'提交前须先向用户展示预览并明确确认，将 confirmed 设为 true'},true);
      if(typeof args.previewId!=='string'||!args.previewId.trim())
        return toolResult({status:400,error:'previewId 不能为空'},true);
      const query=args.class!==undefined?{class:args.class}:{};
      const res=await invoke({method:'POST',path:'/commit',query,body:{previewId:args.previewId,confirmed:true}});
      return res.ok?toolResult(res.body):toolResult({status:res.status,...res.body},true);
    }
    return null;
  }

  async function handleMessage(msg){
    if(!msg||typeof msg!=='object'||Array.isArray(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'){
      return {jsonrpc:'2.0',id:msg&&typeof msg==='object'&&'id' in msg?msg.id:null,error:{code:-32600,message:'Invalid Request'}};
    }
    const isNotification=!Object.hasOwn(msg,'id')||msg.id===undefined;
    const id=msg.id;
    const ok=result=>({jsonrpc:'2.0',id,result});
    const err=(code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
    if(isNotification){
      return null;
    }
    try{
      switch(msg.method){
        case 'initialize':{
          const protocolVersion=negotiateProtocol(msg.params?.protocolVersion);
          return ok({protocolVersion,capabilities:{tools:{}},serverInfo:SERVER_INFO,instructions:MCP_INSTRUCTIONS});
        }
        case 'ping':
          return ok({});
        case 'tools/list':
          return ok({tools:TOOLS});
        case 'tools/call':{
          const params=assertObject(msg.params,'params');
          if(typeof params.name!=='string'||!params.name)return err(-32602,'Tool name is required');
          const result=await callTool(params.name,params.arguments);
          if(result===null)return err(-32602,`Unknown tool: ${params.name}`);
          return ok(result);
        }
        default:
          return err(-32601,`Method not found: ${msg.method}`);
      }
    }catch(error){
      if(error?.status)return ok(toolResult({status:error.status,error:error.message,...error.extra},true));
      return err(-32603,error?.message||'Internal error');
    }
  }

  return {handleMessage};
}
