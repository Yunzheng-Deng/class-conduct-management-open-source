import {pathToFileURL} from 'node:url';
import {createMcpHandler} from '../src/mcp-core.js';
import {callAgentApi,resolveAgentConfig} from './agent-client.mjs';

export function startStdioServer({stdin=process.stdin,stdout=process.stdout,env=process.env,now}={}){
  const mcp=createMcpHandler({
    now,
    invoke:async({method,path,query,body})=>{
      const {site,token}=resolveAgentConfig(env);
      return callAgentApi({site,token,path,method,query,body});
    }
  });

  let buffer=Buffer.alloc(0);
  let useContentLength=false;
  let queue=Promise.resolve();

  function writeMessage(payload){
    const text=JSON.stringify(payload);
    if(useContentLength){
      const bytes=Buffer.byteLength(text,'utf8');
      stdout.write(`Content-Length: ${bytes}\r\n\r\n${text}`);
    }else{
      stdout.write(text+'\n');
    }
  }

  function enqueue(raw){
    queue=queue.then(async()=>{
      let parsed;
      try{parsed=JSON.parse(raw);}
      catch{
        writeMessage({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});
        return;
      }
      if(Array.isArray(parsed)){
        if(!parsed.length){
          writeMessage({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}});
          return;
        }
        const responses=[];
        for(const item of parsed){
          const out=await mcp.handleMessage(item);
          if(out)responses.push(out);
        }
        if(responses.length)writeMessage(responses);
        return;
      }
      const out=await mcp.handleMessage(parsed);
      if(out)writeMessage(out);
    }).catch(error=>{
      process.stderr.write(`[class-conduct-mcp] ${error?.message||error}\n`);
    });
  }

  function drain(){
    while(buffer.length>0){
      const prefix=buffer.subarray(0,32).toString('utf8');
      if(/^Content-Length:/i.test(prefix)){
        useContentLength=true;
        const sep=buffer.indexOf('\r\n\r\n');
        if(sep===-1)return;
        const header=buffer.subarray(0,sep).toString('utf8');
        const match=/Content-Length:\s*(\d+)/i.exec(header);
        if(!match){
          buffer=buffer.subarray(sep+4);
          writeMessage({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid Content-Length header'}});
          continue;
        }
        const length=Number(match[1]);
        const end=sep+4+length;
        if(buffer.length<end)return;
        const bodyText=buffer.subarray(sep+4,end).toString('utf8');
        buffer=buffer.subarray(end);
        enqueue(bodyText);
      }else{
        const nl=buffer.indexOf(0x0a);
        if(nl===-1)return;
        const line=buffer.subarray(0,nl).toString('utf8').replace(/\r$/,'').trim();
        buffer=buffer.subarray(nl+1);
        if(!line)continue;
        enqueue(line);
      }
    }
  }

  stdin.on('data',chunk=>{
    buffer=Buffer.concat([buffer,Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)]);
    drain();
  });
  stdin.on('end',()=>{
    queue.finally(()=>{
      if(stdin===process.stdin)process.exitCode=0;
    });
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  startStdioServer();
}
