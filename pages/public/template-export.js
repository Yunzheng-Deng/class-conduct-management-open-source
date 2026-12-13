import {templatePdf} from './template-pdf.js';

export function createTemplateExport({state,download,toast,busy,api,openDialog,esc}){
  return async function exportTemplateReport(format,button){
    return busy(button,async()=>{
      const classNumber=state.user.classNumber||'10001';
      if(format==='xlsx'&&typeof window!=='undefined'&&window.YunBanJiDownload&&openDialog){
        const linkData=await api('/class-report-link',{semesterId:state.semester,format:'xlsx'});
        openDialog(`<h2>Excel 下载链接已生成</h2><p class="muted">5 分钟内有效，复制到手机浏览器打开即可自动下载表格：</p><input id="export-link-input" readonly value="${esc(linkData.url)}" style="margin-bottom:14px"><div class="form-footer"><button type="button" id="copy-export-link" class="primary">复制下载链接</button><button type="button" id="direct-save-export">直接保存到手机</button></div>`);
        const input=document.getElementById('export-link-input');
        document.getElementById('copy-export-link').onclick=async()=>{
          try{await navigator.clipboard.writeText(linkData.url);}catch{input?.select();document.execCommand?.('copy');}
          toast('已复制下载链接，请粘贴到浏览器打开');
        };
        document.getElementById('direct-save-export').onclick=()=>busy(document.getElementById('direct-save-export'),async()=>{
          const response=await fetch(linkData.url);
          if(!response.ok)throw Error('下载失败，请复制链接到浏览器打开');
          const file=await response.blob();
          download(file,linkData.filename);
          toast('正在保存到手机下载目录');
        });
        return;
      }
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
