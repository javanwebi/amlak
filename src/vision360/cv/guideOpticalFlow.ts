import { estimateRotationRansac, type FeatureSet, type FeatureMatch } from './featureVision';
export type GuideFlowFrame={gray:Uint8Array;width:number;height:number};
const sq=(x:number)=>x*x;
function patch(frame:GuideFlowFrame,x:number,y:number){
 const a:number[]=[];let sum=0;
 for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++){const v=frame.gray[(y+j)*frame.width+x+i];a.push(v);sum+=v;}
 const mean=sum/a.length;
 const centered=a.map(v=>v-mean),variance=centered.reduce((n,v)=>n+v*v,0)/a.length;
 return {centered,variance};
}
function search(a:GuideFlowFrame,b:GuideFlowFrame,x:number,y:number,range:number){
 const p=patch(a,x,y);if(p.variance<54)return null;
 let best=Infinity,second=Infinity,bx=x,by=y;
 const cost=(xx:number,yy:number)=>{
   let sum=0,sum2=0,cross=0,k=0;
   for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++){const v=b.gray[(yy+j)*b.width+xx+i];sum+=v;sum2+=v*v;cross+=v*p.centered[k++];}
   const variance=sum2-sum*sum/49;if(variance<49*25)return Infinity;
   return 1-cross/Math.sqrt(variance*p.variance*49);
 };
 const candidates:{x:number;y:number;c:number}[]=[];
 for(let dy=-range;dy<=range;dy+=2)for(let dx=-range;dx<=range;dx+=2){
   const xx=x+dx,yy=y+dy;if(xx<4||yy<4||xx>=b.width-4||yy>=b.height-4)continue;
   const c=cost(xx,yy);candidates.push({x:xx,y:yy,c});if(c<best){best=c;bx=xx;by=yy;}
 }
 const coarseX=bx,coarseY=by;
 for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
   const xx=coarseX+dx,yy=coarseY+dy;if(xx<4||yy<4||xx>=b.width-4||yy>=b.height-4)continue;
   const c=cost(xx,yy);if(c<best){best=c;bx=xx;by=yy;}
 }
 for(const v of candidates)if(sq(v.x-bx)+sq(v.y-by)>16)second=Math.min(second,v.c);
 if(!Number.isFinite(best)||best>.22||second-best<.045)return null;
 return {x:bx,y:by,cost:best};
}
export function matchGuideFlow(a:GuideFlowFrame,b:GuideFlowFrame){
 const source:FeatureSet={width:a.width,height:a.height,keypoints:[],descriptors:new Uint32Array(0)};
 const target:FeatureSet={width:b.width,height:b.height,keypoints:[],descriptors:new Uint32Array(0)};
 const matches:FeatureMatch[]=[];
 if(a.width!==b.width||a.height!==b.height||a.width<40||a.height<40)return {source,target,matches};
 const range=Math.min(16,Math.floor(Math.min(a.width,a.height)*.13)),step=Math.max(15,Math.floor(Math.max(a.width,a.height)/9));
 for(let y=range+5;y<a.height-range-5;y+=step)for(let x=range+5;x<a.width-range-5;x+=step){
   const p=search(a,b,x,y,range);if(!p)continue;
   const reverse=search(b,a,p.x,p.y,range);if(!reverse||Math.hypot(reverse.x-x,reverse.y-y)>2)continue;
   const i=matches.length;source.keypoints.push({x,y,score:1,angle:0});target.keypoints.push({x:p.x,y:p.y,score:1,angle:0});matches.push({idxA:i,idxB:i,distance:Math.round(p.cost*100)});
 }
 return {source,target,matches};
}
export function estimateGuideFlow(a:GuideFlowFrame,b:GuideFlowFrame,hfov:number){
 const {source,target,matches}=matchGuideFlow(a,b);
 if(matches.length<7)return null;
 const result=estimateRotationRansac(source,target,matches,hfov,hfov,0,0,90,2.4);
 return result.inlierCount>=7&&result.inlierCount/matches.length>=.65&&result.meanErrorDeg<=1.8&&result.confidence>=.3?result:null;
}
