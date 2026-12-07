import {templatePdf} from './template-pdf.js';

export function createTemplateExport({state,download,toast,busy,api}){
  return async function exportTemplateReport(format,button){
    return busy(button,async()=>{
      const classNumber=state.user.classNumber||'10001';
      const target=new URL('/api/class-report',location.origin);
      if(state.user.role==='advisor')target.searchParams.set('class',classNumber);
      const response=await fetch(target,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Conduct-Request':'1'},body:JSON.stringify({semesterId:state.semester,format})});
      if(!response.ok){const error=await response.json().catch(()=>({}));if(response.status===401)await api('/me');throw Error(error.error||'按原表导出未完成，请重试');}
      const encoded=/filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('content-disposition')||'')?.[1];
      const filename=encoded?decodeURIComponent(encoded):`软件技术${classNumber}班考勤操行分记录表.${format}`;
      const type=response.headers.get('content-type')||'';
      const file=format==='pdf'&&type.includes('application/json')?await templatePdf((await response.json()).rows,classNumber):await response.blob();
      download(file,filename);toast('文件已生成，请在下载列表查看');
    });
  };
}

