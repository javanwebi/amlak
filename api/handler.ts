import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';
const appPromise=createApp();
export default async function handler(req:IncomingMessage,res:ServerResponse) {
  const url=new URL(req.url??'/api/handler','http://localhost');
  const path=url.searchParams.get('__amlakPath');
  if(url.pathname==='/api/handler' && path){
    const segments=path.split('/');
    if(segments.some(s=>!s||s==='.'||s==='..'||s.includes('\\'))){res.statusCode=400;res.end('Invalid API path');return;}
    url.pathname='/api/'+segments.map(encodeURIComponent).join('/');
  }
  url.searchParams.delete('__amlakPath');req.url=url.pathname+url.search;
  const app=await appPromise;
  app(req,res);
}
