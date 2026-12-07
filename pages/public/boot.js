(function(){
  function show(message){
    var loading=document.getElementById('startup-loading');
    if(!loading)return;
    loading.textContent=message+' ';
    var retry=document.createElement('button');
    retry.type='button';
    retry.textContent='重新加载';
    retry.onclick=function(){location.reload();};
    loading.appendChild(retry);
  }
  var timer=setTimeout(function(){show('加载时间较长，请检查网络后重试。');},15000);
  try{
    // Use a module script so browsers without module support still get a message.
    var script=document.createElement('script');
    if(!('noModule' in script)){
      clearTimeout(timer);
      show('当前浏览器版本较旧，请换用手机自带浏览器。');
      return;
    }
    script.type='module';
    script.src='/app.js';
    script.onerror=function(){
      clearTimeout(timer);
      show('页面文件加载失败，请检查网络后重试。');
    };
    document.head.appendChild(script);
  }catch(error){
    clearTimeout(timer);
    show('无法启动，请重新加载。');
  }
})();
