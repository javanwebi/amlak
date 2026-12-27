import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface SphericalCanvasHandle { zoomBy(delta:number):void; lookAt(yaw:number,pitch:number):void }
interface Props { src:string; yaw?:number; pitch?:number; hfov?:number; label:string; onError?:()=>void }
const rad=Math.PI/180;
const wrap=(x:number)=>((x+180)%360+360)%360-180;
const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x));

/** CPU fallback for devices without WebGL: each viewport pixel is a calibrated
 * perspective ray into the equirectangular image, not a cropped flat photo. */
export const SphericalCanvas=forwardRef<SphericalCanvasHandle,Props>(function SphericalCanvas({src,yaw=0,pitch=0,hfov=95,label,onError},ref){
 const canvasRef=useRef<HTMLCanvasElement|null>(null);
 const pose=useRef({yaw,pitch,hfov});
 const pixels=useRef<ImageData|null>(null);
 const frame=useRef(0);
 const dragging=useRef<{id:number;x:number;y:number}|null>(null);
 const errorRef=useRef(onError);errorRef.current=onError;
 const [loading,setLoading]=useState(true);
 const [failed,setFailed]=useState(false);
 const draw=()=>{
   frame.current=0;
   const canvas=canvasRef.current,source=pixels.current;if(!canvas||!source)return;
   const rect=canvas.getBoundingClientRect();if(rect.width<1||rect.height<1)return;
   const scale=Math.min(1,640/Math.max(rect.width,rect.height));
   const w=Math.max(1,Math.round(rect.width*scale)),h=Math.max(1,Math.round(rect.height*scale));
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
   const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)return;
   const output=ctx.createImageData(w,h),dst=output.data,s=source.data,sw=source.width,sh=source.height;
   const a=pose.current.yaw*rad,b=pose.current.pitch*rad;
   const sa=Math.sin(a),ca=Math.cos(a),sb=Math.sin(b),cb=Math.cos(b);
   const f=w/(2*Math.tan(pose.current.hfov*rad/2));
   for(let y=0;y<h;y++){
     const v=(h/2-y-0.5)/f;
     for(let x=0;x<w;x++){
       const u=(x+0.5-w/2)/f;
       const rx=sa*cb+ca*u-sa*sb*v;
       const ry=sb+cb*v;
       const rz=ca*cb-sa*u-ca*sb*v;
       const lng=Math.atan2(rx,rz),lat=Math.atan2(ry,Math.hypot(rx,rz));
       const sx=((Math.floor((lng/(2*Math.PI)+0.5)*sw)%sw)+sw)%sw;
       const sy=clamp(Math.floor((0.5-lat/Math.PI)*sh),0,sh-1);
       const i=(sy*sw+sx)*4,j=(y*w+x)*4;
       dst[j]=s[i];dst[j+1]=s[i+1];dst[j+2]=s[i+2];dst[j+3]=255;
     }
   }
   ctx.putImageData(output,0,0);
   canvas.dataset.yaw=pose.current.yaw.toFixed(1);
   canvas.dataset.pitch=pose.current.pitch.toFixed(1);
   canvas.dataset.hfov=pose.current.hfov.toFixed(1);
 };
 const schedule=()=>{if(!frame.current)frame.current=requestAnimationFrame(draw);};
 const move=(dx:number,dy:number)=>{
   const w=canvasRef.current?.clientWidth||320;
   const sensitivity=pose.current.hfov/w;
   pose.current.yaw=wrap(pose.current.yaw-dx*sensitivity);
   pose.current.pitch=clamp(pose.current.pitch+dy*sensitivity,-89,89);
   schedule();
 };
 const zoomBy=(delta:number)=>{pose.current.hfov=clamp(pose.current.hfov+delta,40,120);schedule();};
 useImperativeHandle(ref,()=>({zoomBy,lookAt:(nextYaw,nextPitch)=>{pose.current.yaw=wrap(nextYaw);pose.current.pitch=clamp(nextPitch,-89,89);schedule();}}));
 useEffect(()=>{
   pose.current={yaw,pitch,hfov};schedule();
 },[yaw,pitch,hfov]);
 useEffect(()=>{
   let cancelled=false;pixels.current=null;setLoading(true);setFailed(false);
   const img=new Image();
   img.onerror=()=>{if(!cancelled){setFailed(true);setLoading(false);errorRef.current?.();}};
   img.onload=()=>{
     if(cancelled)return;
     try{
       const shrink=Math.min(1,2048/img.naturalWidth,1024/img.naturalHeight);
       const source=document.createElement('canvas');
       source.width=Math.round(img.naturalWidth*shrink);
       source.height=Math.round(img.naturalHeight*shrink);
       if(source.width<2||source.height<1)throw Error('تصویر خالی است');
       const ctx=source.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Canvas ناسازگار');
       ctx.drawImage(img,0,0,source.width,source.height);
       pixels.current=ctx.getImageData(0,0,source.width,source.height);
       setLoading(false);schedule();
     }catch{setLoading(false);setFailed(true);errorRef.current?.();}
   };
   img.src=src;
   return()=>{cancelled=true;img.onload=null;img.onerror=null;pixels.current=null;if(frame.current){cancelAnimationFrame(frame.current);frame.current=0;}};
 },[src]);
 useEffect(()=>{
   const c=canvasRef.current;if(!c)return;
   const observer=new ResizeObserver(schedule);observer.observe(c);
   return()=>{observer.disconnect();if(frame.current)cancelAnimationFrame(frame.current);frame.current=0;};
 },[]);
 return <div className="relative w-full h-full overflow-hidden bg-[#181814]">
   <canvas ref={canvasRef} aria-label={label+'؛ با کشیدن به چهار جهت بچرخید'} role="img" tabIndex={0} data-testid="spherical-cpu-view" className="block w-full h-full cursor-grab active:cursor-grabbing touch-none outline-none"
    onPointerDown={e=>{dragging.current={id:e.pointerId,x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);}}
    onPointerMove={e=>{const d=dragging.current;if(!d||d.id!==e.pointerId)return;move(e.clientX-d.x,e.clientY-d.y);dragging.current={...d,x:e.clientX,y:e.clientY};}}
    onPointerUp={()=>{dragging.current=null;}} onPointerCancel={()=>{dragging.current=null;}} onLostPointerCapture={()=>{dragging.current=null;}}
    onWheel={e=>zoomBy(e.deltaY>0?5:-5)}
    onKeyDown={e=>{const delta=10;if(e.key==='ArrowLeft')pose.current.yaw=wrap(pose.current.yaw-delta);else if(e.key==='ArrowRight')pose.current.yaw=wrap(pose.current.yaw+delta);else if(e.key==='ArrowUp')pose.current.pitch=clamp(pose.current.pitch+delta,-89,89);else if(e.key==='ArrowDown')pose.current.pitch=clamp(pose.current.pitch-delta,-89,89);else return;e.preventDefault();schedule();}}/>
   {loading&&<p role="status" className="absolute inset-0 grid place-items-center text-white text-sm">در حال بارگذاری نما...</p>}
   {failed&&<p role="alert" className="absolute inset-0 grid place-items-center text-white text-sm">تصویر این فضا بارگذاری نشد.</p>}
 </div>;
});
