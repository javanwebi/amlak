import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Camera, CheckCircle2, ChevronDown, ChevronUp, Download, Film, Footprints, Play, Square, X } from 'lucide-react';
import JSZip from 'jszip';
import { visionDb } from '../storage/indexedDbStore';
import type { BlobAssetRecord } from '../types';
import { analyzeFrameQuality, dHashHammingDistance } from '../cv/featureVision';
import { angularDistanceSphericalDeg,w3cOrientationToCameraPose, type Mat3 } from '../cv/captureMath';
import { calibrateCameraFov, classifyCameraLens } from '../capabilities';
import { findOpeningCandidate, type LocalCloud, type SpatialFrame } from '../cv/localSpatialPreview';

type Chunk = { key:string; mime:string };
type Manifest = { version:1; id:string; projectId:string; startedAt:string; frames:SpatialFrame[]; chunks:Chunk[]; mime:string; stopped:boolean; durationMs:number; cloud?:LocalCloud|null };
type Props={projectId:string; title:string; onClose:()=>void};
const now=()=>new Date().toISOString();
const manifestKey=(id:string)=>'one-take:'+id+':manifest';
const pointerKey=(id:string)=>'one-take:'+id+':latest';
const textBlob=(value:unknown)=>new Blob([JSON.stringify(value)],{type:'application/json'});
const jpeg=(canvas:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('ذخیره فریم ممکن نشد.')),'image/jpeg',0.84));
const sec=(ms:number)=>Math.floor(ms/1000);
const formatTime=(ms:number)=>String(Math.floor(sec(ms)/60)).padStart(2,'0')+':'+String(sec(ms)%60).padStart(2,'0');
const freshId=()=>crypto.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
function record(projectId:string,key:string,blob:Blob):BlobAssetRecord{
  return {projectId,spaceId:'one-take',key,kind:'walkthrough_asset',mimeType:blob.type,sizeBytes:blob.size,blob,createdAt:now()};
}
function CloudView({cloud}:{cloud:LocalCloud}){
  const ref=useRef<HTMLCanvasElement>(null);
  const [yaw,setYaw]=useState(0),[pitch,setPitch]=useState(0);
  const drag=useRef<{x:number;y:number;id:number}|null>(null);
  useEffect(()=>{
    const c=ref.current,ctx=c?.getContext('2d');if(!c||!ctx)return;
    const w=c.width,h=c.height;
    ctx.fillStyle='#111318';ctx.fillRect(0,0,w,h);
    const pts=cloud.points;
    const center=pts.reduce((a,p)=>[a[0]+p.x/pts.length,a[1]+p.y/pts.length,a[2]+p.z/pts.length],[0,0,0]);
    const radius=Math.max(0.01,...pts.map(p=>Math.hypot(p.x-center[0],p.y-center[1],p.z-center[2])));
    const projected=pts.map(p=>{
      const x=(p.x-center[0])/radius,y=(p.y-center[1])/radius,z=(p.z-center[2])/radius;
      const xx=Math.cos(yaw)*x+Math.sin(yaw)*z,zz=-Math.sin(yaw)*x+Math.cos(yaw)*z;
      return {...p,x:xx,y:Math.cos(pitch)*y-Math.sin(pitch)*zz,z:Math.sin(pitch)*y+Math.cos(pitch)*zz};
    }).sort((a,b)=>a.z-b.z);
    projected.forEach(p=>{const scale=0.9/(2.8-p.z);ctx.fillStyle=p.color;ctx.beginPath();ctx.arc(w/2+p.x*w*scale,h/2-p.y*w*scale,3.8,0,2*Math.PI);ctx.fill();});
  },[cloud,yaw,pitch]);
  return <div className="space-y-2"><canvas ref={ref} width={640} height={420} className="w-full rounded-2xl border border-white/10 touch-none"
      onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY,id:e.pointerId};e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{if(!drag.current)return;setYaw(v=>v+(e.clientX-drag.current!.x)*0.012);setPitch(v=>Math.max(-1.5,Math.min(1.5,v+(e.clientY-drag.current!.y)*0.012)));drag.current={x:e.clientX,y:e.clientY,id:e.pointerId};}}
      onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}/>
    <p className="text-xs text-stone-400">ابرنقاط رنگی از تطبیق واقعی دو تصویر؛ مقیاس نسبی و بدون اندازه‌گیری متریک. با کشیدن تصویر بچرخانید.</p>
  </div>;
}
export function OneTakeTourStudio({projectId,title,onClose}:Props){
  const [stage,setStage]=useState<'loading'|'start'|'capture'|'review'>('loading');
  const [manifest,setManifest]=useState<Manifest|null>(null);
  const [status,setStatus]=useState('در حال بررسی اسکن قبلی...');
  const [error,setError]=useState('');
  const [elapsed,setElapsed]=useState(0);
  const [selected,setSelected]=useState(0);
  const [previewUrl,setPreviewUrl]=useState('');
  const [videoUrl,setVideoUrl]=useState('');
  const [busy,setBusy]=useState(false);
  const finishRef=useRef<()=>Promise<void>>(async()=>{});
  const [recording,setRecording]=useState(false);
  const [poseAvailable,setPoseAvailable]=useState(false);
  const [scanDir,setScanDir]=useState<'middle'|'floor'|'ceiling'>('middle');
  const [mode,setMode]=useState<'route'|'cloud'>('route');
  const video=useRef<HTMLVideoElement>(null);
  const playback=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const recorder=useRef<MediaRecorder|null>(null);
  const manifestRef=useRef<Manifest|null>(null);
  const mounted=useRef(true);
  const running=useRef(false);
  const elapsedStart=useRef(0);
  const writeQueue=useRef<Promise<void>>(Promise.resolve());
  const frameTask=useRef<Promise<void>|null>(null);
  const storageFailed=useRef(false);
  const recordingStopped=useRef<Promise<void>>(Promise.resolve());
  const worker=useRef<Worker|null>(null);
  const pose=useRef<{rotation:Mat3;yaw:number;pitch:number;velocity:number;time:number}|null>(null);
  const yawZero=useRef<number|undefined>(undefined);
  const lastHash=useRef('');
  const lastPose=useRef<{yaw:number;pitch:number}|null>(null);
  const lastCaptured=useRef(0);
  const lens=useRef({hfovDeg:65,vfovDeg:50});
  const captureCanvas=useRef<HTMLCanvasElement|null>(null);
  const sampleCanvas=useRef<HTMLCanvasElement|null>(null);
  const publish=(m:Manifest)=>{manifestRef.current=m;if(mounted.current)setManifest(m);};
  function enqueue(update:(m:Manifest)=>Manifest,asset?:BlobAssetRecord){
    const task=writeQueue.current.then(async()=>{
      if(storageFailed.current)throw new Error('ذخیره محلی متوقف شده است.');
      const current=manifestRef.current;if(!current)throw new Error('اسکن فعال نیست.');
      const next=update(current);
      await visionDb.saveBlobAssets([...(asset?[asset]:[]),record(projectId,manifestKey(next.id),textBlob(next))]);
      publish(next);
    });
    writeQueue.current=task.catch(err=>{storageFailed.current=true;running.current=false;if(mounted.current){setError(err instanceof Error?err.message:'حافظه دستگاه در دسترس نیست.');if(recorder.current?.state==='recording')recorder.current.stop();}});
    return task;
  }
  useEffect(()=>{
    mounted.current=true;
    const before=document.body.style.overflow;document.body.style.overflow='hidden';
    let cancelled=false;
    (async()=>{
      try{
        const pointer=await visionDb.getBlobAsset(pointerKey(projectId));
        const p=pointer?JSON.parse(await pointer.blob.text()) as {id:string}:null;
        const saved=p?await visionDb.getBlobAsset(manifestKey(p.id)):null;
        if(cancelled)return;
        if(saved){
          const m=JSON.parse(await saved.blob.text()) as Manifest;
          if(m.version===1&&m.projectId===projectId&&Array.isArray(m.frames)&&Array.isArray(m.chunks)){
            publish(m);setStage('review');setStatus(m.stopped?'اسکن ذخیره‌شده آماده است.':'اسکن ناتمام بازیابی شد؛ فریم‌های ثبت‌شده حفظ شده‌اند.');return;
          }
        }
        setStage('start');setStatus('از ورودی خانه شروع کنید.');
      }catch{if(!cancelled){setError('بازیابی حافظه ممکن نشد. اسکن جدید را پس از بررسی فضای ذخیره آغاز کنید.');setStage('start');}}
    })();
    const orient=(e:DeviceOrientationEvent)=>{
      if(e.alpha===null||e.beta===null||e.gamma===null)return;
      const p=w3cOrientationToCameraPose({alphaDeg:e.alpha,betaDeg:e.beta,gammaDeg:e.gamma,screenAngleDeg:window.screen.orientation?.angle||0,yawZeroWorldDeg:yawZero.current});
      if(yawZero.current===undefined)yawZero.current=p.worldYawDeg;
      const t=performance.now(),previous=pose.current;
      const velocity=previous?angularDistanceSphericalDeg(previous.yaw,previous.pitch,p.yawDeg,p.pitchDeg)/Math.max(0.016,(t-previous.time)/1000):0;
      pose.current={rotation:p.rotCamToWorld,yaw:p.yawDeg,pitch:p.pitchDeg,velocity:previous?previous.velocity*0.65+velocity*0.35:0,time:t};
      if(mounted.current){setPoseAvailable(true);setScanDir(p.pitchDeg>40?'ceiling':p.pitchDeg< -40?'floor':'middle');}
    };
    window.addEventListener('deviceorientation',orient,true);
    return()=>{
      cancelled=true;mounted.current=false;running.current=false;
      window.removeEventListener('deviceorientation',orient,true);
      document.body.style.overflow=before;
      if(recorder.current&&recorder.current.state!=='inactive')recorder.current.stop();
      stream.current?.getTracks().forEach(t=>t.stop());
      worker.current?.terminate();
    };
  },[projectId]);

  useEffect(()=>{
    let cancelled=false,url='';
    const key=manifest?.frames[selected]?.key;
    if(!key){setPreviewUrl('');return;}
    void visionDb.getBlobAsset(key).then(asset=>{
      if(!asset||cancelled)return;
      url=URL.createObjectURL(asset.blob);setPreviewUrl(url);
    }).catch(()=>{if(!cancelled)setPreviewUrl('');});
    return()=>{cancelled=true;if(url)URL.revokeObjectURL(url);};
  },[manifest?.frames[selected]?.key]);
  useEffect(()=>{
    let cancelled=false,url='';
    setVideoUrl('');
    if(stage!=='review'||!manifest?.stopped||!manifest.chunks.length)return;
    (async()=>{
      const parts:Blob[]=[];
      for(const chunk of manifest.chunks){
        const asset=await visionDb.getBlobAsset(chunk.key);if(cancelled)return;
        if(!asset)return;parts.push(asset.blob);
      }
      if(cancelled)return;
      url=URL.createObjectURL(new Blob(parts,{type:manifest.mime||parts[0]?.type||'video/webm'}));setVideoUrl(url);
    })().catch(()=>{});
    return()=>{cancelled=true;if(url)URL.revokeObjectURL(url);};
  },[stage,manifest?.id,manifest?.stopped]);
  async function begin(){
    if(busy||running.current)return;
    setBusy(true);setError('');setStatus('در حال باز کردن دوربین...');
    try{
      const orient=window.DeviceOrientationEvent as unknown as {requestPermission?:()=>Promise<string>};
      if(typeof orient?.requestPermission==='function'){
        try{await orient.requestPermission();}catch{/* quality capture still available */}
      }
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('دوربین فقط در مرورگر سازگار و HTTPS در دسترس است.');
      const cam=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30}},audio:false});
      if(!mounted.current){cam.getTracks().forEach(t=>t.stop());return;}
      stream.current=cam;storageFailed.current=false;lastHash.current='';lastPose.current=null;lastCaptured.current=0;
      const track=cam.getVideoTracks()[0],settings=track.getSettings();
      const cal=calibrateCameraFov({lens:classifyCameraLens({deviceId:track.id,label:track.label},0),frameWidth:Number(settings.width)||1280,frameHeight:Number(settings.height)||720,persist:false});
      lens.current={hfovDeg:cal.hfovDeg,vfovDeg:cal.vfovDeg};
      let rec:MediaRecorder|null=null;
      if(typeof MediaRecorder!=='undefined'){
        try{const mime=['video/webm;codecs=vp8','video/mp4','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));rec=new MediaRecorder(cam,{...(mime?{mimeType:mime}:{}),videoBitsPerSecond:1800000});}catch{/* still take frames */}
      }
      const m:Manifest={version:1,id:freshId(),projectId,startedAt:now(),frames:[],chunks:[],mime:rec?.mimeType||'',stopped:false,durationMs:0};
      await visionDb.saveBlobAssets([record(projectId,manifestKey(m.id),textBlob(m)),record(projectId,pointerKey(projectId),textBlob({id:m.id}))]);
      publish(m);setSelected(0);setElapsed(0);setMode('route');setStage('capture');
      elapsedStart.current=performance.now();running.current=true;setRecording(true);setStatus('آرام راه بروید و گوشی را به اطراف بچرخانید.');
      if(rec){
        recorder.current=rec;
        let chunkNumber=0;
        recordingStopped.current=new Promise<void>(resolve=>{
          rec!.onstop=()=>resolve();
          rec!.onerror=()=>{setStatus('ضبط ویدیو متوقف شد؛ عکس‌ها همچنان ثبت می‌شوند.');resolve();};
        });
        rec.ondataavailable=ev=>{
          if(!ev.data.size)return;
          const key='one-take:'+m.id+':video:'+chunkNumber++;
          void enqueue(current=>({...current,chunks:[...current.chunks,{key,mime:ev.data.type}]}),record(projectId,key,ev.data)).catch(()=>{});
        };
        try{rec.start(1200);}catch{recorder.current=null;recordingStopped.current=Promise.resolve();setStatus('ضبط فیلم پشتیبانی نشد؛ فریم‌های واضح ثبت می‌شوند.');}
      }
    }catch(err){
      stream.current?.getTracks().forEach(t=>t.stop());running.current=false;setRecording(false);setError(err instanceof Error?err.message:'دسترسی به دوربین ممکن نشد.');
    }finally{if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{
    if(stage!=='capture'||!video.current||!stream.current)return;
    video.current.srcObject=stream.current;
    void video.current.play().catch(()=>setError('نمایش دوربین ممکن نشد.'));
  },[stage]);
  const finish=async()=>{
    if(busy)return;
    setBusy(true);running.current=false;setRecording(false);setStatus('در حال ذخیره آخرین تصاویر...');
    try{
      const rec=recorder.current;
      if(rec&&rec.state!=='inactive')rec.stop();
      await Promise.race([recordingStopped.current,new Promise<void>(r=>setTimeout(r,3500))]);
      await frameTask.current?.catch(()=>{});
      await writeQueue.current;
      if(!storageFailed.current)await enqueue(m=>({...m,stopped:true,durationMs:Math.round(performance.now()-elapsedStart.current)}));
      setStatus(storageFailed.current?'فریم‌های ذخیره‌شده بازیابی می‌شوند.':'اسکن روی همین دستگاه ذخیره شد.');
    }catch(err){setError(err instanceof Error?err.message:'ذخیره نهایی ناموفق بود.');}
    finally{stream.current?.getTracks().forEach(t=>t.stop());recorder.current=null;setStage('review');setBusy(false);}
  };
  finishRef.current=finish;
  useEffect(()=>{
    if(stage!=='capture')return;
    const timer=window.setInterval(()=>{
      const nowMs=performance.now(),time=Math.round(nowMs-elapsedStart.current);
      setElapsed(time);
      if(!running.current||!video.current||video.current.readyState<2||frameTask.current)return;
      if((manifestRef.current?.frames.length||0)>=480||time>12*60*1000){running.current=false;setStatus('حد ثبت این برداشت رسید؛ در حال ذخیره...');void finishRef.current();return;}
      const run=async()=>{
        const v=video.current;if(!v||!running.current)return;
        const currentPose=pose.current&&nowMs-pose.current.time<1800?pose.current:null;
        if(currentPose&&currentPose.velocity>55){setStatus('آرام‌تر بچرخانید تا تصویر تار نشود.');return;}
        const scale=Math.min(1,1280/Math.max(v.videoWidth,v.videoHeight));
        const c=captureCanvas.current||document.createElement('canvas');captureCanvas.current=c;
        c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
        const ctx=c.getContext('2d');if(!ctx||!c.width||!c.height)return;
        ctx.drawImage(v,0,0,c.width,c.height);
        const b=sampleCanvas.current||document.createElement('canvas');sampleCanvas.current=b;
        const r=Math.min(1,320/Math.max(c.width,c.height));
        b.width=Math.round(c.width*r);b.height=Math.round(c.height*r);
        const bc=b.getContext('2d',{willReadFrequently:true});if(!bc)return;
        bc.drawImage(c,0,0,b.width,b.height);
        const rgba=bc.getImageData(0,0,b.width,b.height).data;
        const {metrics}=analyzeFrameQuality(rgba,b.width,b.height,currentPose?.velocity||0);
        if(metrics.sharpnessScore<18){setStatus('تصویر تار است؛ یک لحظه گوشی را ثابت نگه دارید.');return;}
        if(metrics.underexposedRatio>0.48||metrics.overexposedRatio>0.45){setStatus('نور محیط کافی نیست؛ آرام به بخش روشن‌تر بچرخید.');return;}
        const angle=currentPose&&lastPose.current?angularDistanceSphericalDeg(currentPose.yaw,currentPose.pitch,lastPose.current.yaw,lastPose.current.pitch):0;
        const changed=!lastHash.current||dHashHammingDistance(lastHash.current,metrics.dHash||'')>5;
        if(!changed&&angle<10){setStatus('آرام حرکت کنید؛ این تصویر قبلاً ثبت شده.');return;}
        if(time-lastCaptured.current<430)return;
        const m=manifestRef.current;if(!m)return;
        const image=await jpeg(c);
        const key='one-take:'+m.id+':frame:'+freshId();
        const meta:SpatialFrame={key,timestampMs:time,width:c.width,height:c.height,hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg,rotation:currentPose?.rotation||null,pitch:currentPose?.pitch??null,yaw:currentPose?.yaw??null,sharpness:metrics.sharpnessScore,doorway:findOpeningCandidate(rgba,b.width,b.height)};
        await enqueue(old=>({...old,frames:[...old.frames,meta],durationMs:time}),record(projectId,key,image));
        lastHash.current=metrics.dHash||'';lastPose.current=currentPose;lastCaptured.current=time;
        setStatus('تصویر واضح ذخیره شد؛ آرام ادامه دهید.');
      };
      frameTask.current=run().catch(err=>{setError(err instanceof Error?err.message:'ذخیره فریم ناموفق بود.');}).finally(()=>{frameTask.current=null;});
    },480);
    return()=>window.clearInterval(timer);
  },[stage]);
  const buildSpatial=async()=>{
    if(busy||!manifest)return;
    setBusy(true);setError('');setStatus('در حال تطبیق تصاویر و بازسازی ابرنقاط...');
    try{
      const valid=manifest.frames.filter(f=>f.rotation);
      if(valid.length<3)throw new Error('برای بازسازی فضایی به فریم‌های دارای داده حسگر نیاز است؛ اجازه حسگر گوشی را فعال کنید.');
      const limit=Math.min(valid.length,24);
      const picks=Array.from({length:limit},(_,i)=>valid[Math.round(i*(valid.length-1)/Math.max(1,limit-1))]);
      const frames:Array<{meta:SpatialFrame;blob:Blob}>=[];
      for(const meta of picks){const asset=await visionDb.getBlobAsset(meta.key);if(asset)frames.push({meta,blob:asset.blob});}
      if(frames.length<3)throw new Error('تصاویر کافی در حافظه یافت نشد.');
      const w=new Worker(new URL('../workers/localSpatialPreview.worker.ts',import.meta.url),{type:'module'});worker.current=w;
      const cloud=await new Promise<LocalCloud|null>((resolve,reject)=>{
        const timeout=window.setTimeout(()=>{w.terminate();reject(new Error('پردازش روی این دستگاه بیش از حد طول کشید.'));},45000);
        w.onmessage=e=>{
          if(e.data.type==='progress'){setStatus('در حال تطبیق تصاویر ('+e.data.done+' از '+e.data.total+')');return;}
          clearTimeout(timeout);w.terminate();worker.current=null;
          if(e.data.type==='done')resolve(e.data.cloud);else reject(new Error(e.data.message));
        };
        w.onerror=()=>{clearTimeout(timeout);w.terminate();reject(new Error('پردازش فضایی در این مرورگر در دسترس نیست.'));};
        w.postMessage({frames});
      });
      if(!cloud)throw new Error('جفت تصویر قابل اعتماد برای مدل فضایی پیدا نشد. تور تصویری شما محفوظ است.');
      await enqueue(m=>({...m,cloud}));
      setMode('cloud');setStatus('پیش‌نمایش فضایی محدود ساخته شد.');
    }catch(err){setError(err instanceof Error?err.message:'بازسازی ناموفق بود.');}
    finally{setBusy(false);}
  };
  const exportZip=async()=>{
    if(!manifest||busy)return;setBusy(true);setError('');
    try{
      const zip=new JSZip();zip.file('manifest.json',JSON.stringify(manifest,null,2));
      for(let i=0;i<manifest.frames.length;i++){const f=await visionDb.getBlobAsset(manifest.frames[i].key);if(f)zip.file('frames/'+String(i+1).padStart(4,'0')+'.jpg',f.blob);}
      const chunks:Blob[]=[];for(const c of manifest.chunks){const a=await visionDb.getBlobAsset(c.key);if(a)chunks.push(a.blob);}
      if(chunks.length)zip.file('video.'+(manifest.mime.includes('mp4')?'mp4':'webm'),new Blob(chunks,{type:manifest.mime}));
      const blob=await zip.generateAsync({type:'blob',compression:'STORE'}),url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download='bamyzd-tour-'+manifest.id+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch{setError('ساخت بسته خروجی ناموفق بود.');}finally{setBusy(false);}
  };
  const frames=manifest?.frames||[];
  const openings=frames.reduce<number[]>((list,f,i)=>{if(f.doorway&&(!list.length||f.timestampMs-frames[list[list.length-1]].timestampMs>=4000))list.push(i);return list;},[]);
  const floor=frames.some(f=>f.pitch!==null&&f.pitch< -45),ceiling=frames.some(f=>f.pitch!==null&&f.pitch>45);
  const go=(i:number)=>{const index=Math.min(frames.length-1,Math.max(0,i));setSelected(index);if(playback.current&&frames[index]&&Number.isFinite(playback.current.duration)){playback.current.currentTime=Math.min(playback.current.duration,frames[index].timestampMs/1000);}};
  return createPortal(<div dir="rtl" data-testid="one-take-tour-studio" className="fixed inset-0 z-[9995] text-white bg-[#101115] flex flex-col overflow-hidden">
    <header className="shrink-0 flex items-center justify-between p-4 border-b border-white/10 gap-4"><div><h2 className="font-black text-lg">اسکن یکپارچه ملک</h2><p className="text-xs text-stone-400 truncate">{title}</p></div><button disabled={busy} onClick={()=>{if(stage==='capture'){void finish();}else onClose();}} className="p-3 rounded-full bg-white/10" aria-label="بستن"><X size={20}/></button></header>
    {stage==='loading'||stage==='start'?<main className="flex-1 flex flex-col justify-center items-center text-center p-6 gap-5">
      <div className="w-24 h-24 bg-[#ECB122]/15 border border-[#ECB122]/30 rounded-3xl flex items-center justify-center"><Camera size={42} className="text-[#ECB122]"/></div>
      <h3 className="text-2xl font-black">یک بار شروع کن، کل خانه را بگیر</h3>
      <p className="text-stone-300 leading-7 text-sm max-w-xs">از ورودی راه بروید، آرام به اطراف بچرخید و کف و سقف را هم نشان دهید. تصاویر واضح به‌طور خودکار ذخیره می‌شوند.</p>
      {error&&<p role="alert" className="text-red-300 text-sm">{error}</p>}
      <button disabled={busy||stage==='loading'} onClick={()=>void begin()} className="w-full max-w-sm py-4 rounded-2xl bg-[#ECB122] text-[#121216] font-black text-base flex items-center justify-center gap-2 disabled:opacity-50"><Play size={22}/>{busy?'آماده‌سازی...':'شروع فیلم‌برداری تور'}</button>
      <p className="text-xs text-stone-500">بدون انتخاب اتاق و بدون آپلود اجباری؛ ذخیره روی همین دستگاه.</p>
    </main>:stage==='capture'?<>
      <main className="flex-1 relative min-h-0 bg-black">
        <video ref={video} muted playsInline autoPlay className="h-full w-full object-contain"/>
        <div className="absolute inset-x-3 top-3 flex items-center justify-between"><span className="px-3 py-2 bg-black/75 rounded-full text-sm font-bold tabular-nums"><span className={'inline-block w-2 h-2 rounded-full ml-2 '+(recording?'bg-red-500':'bg-stone-500')}/>{formatTime(elapsed)}</span><span className="px-3 py-2 bg-black/75 rounded-full text-xs">{frames.length} فریم واضح</span></div>
        <div className="absolute inset-x-4 bottom-5 bg-black/80 rounded-2xl p-4 text-center"><div className="font-bold text-sm">{error||status}</div><div className="text-xs text-stone-300 mt-2">{!poseAvailable?'حسگر جهت در دسترس نیست؛ ثبت تصویر ادامه دارد.':scanDir==='floor'?'در حال مشاهده کف':scanDir==='ceiling'?'در حال مشاهده سقف':'برای پوشش کامل به طرفین، کف و سقف بچرخید.'}</div></div>
      </main>
      <footer className="p-4 space-y-3 pb-[max(16px,env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-xl bg-white/10 p-2 flex flex-col items-center gap-1"><Footprints size={18}/><span>مسیر · {frames.length}</span></div>
          <div className={'rounded-xl p-2 flex flex-col items-center gap-1 '+(floor?'bg-green-800':'bg-white/10')}><ChevronDown size={18}/><span>کف {floor?'✓':'در انتظار'}</span></div>
          <div className={'rounded-xl p-2 flex flex-col items-center gap-1 '+(ceiling?'bg-green-800':'bg-white/10')}><ChevronUp size={18}/><span>سقف {ceiling?'✓':'در انتظار'}</span></div>
        </div><button disabled={busy} onClick={()=>void finish()} className="w-full rounded-2xl min-h-[56px] bg-[#ECB122] text-black font-black flex items-center justify-center gap-2"><Square size={20}/>{busy?'در حال ذخیره...':'پایان و ذخیره اسکن'}</button>
      </footer>
    </>:<main className="flex-1 overflow-y-auto p-4 space-y-4 max-w-3xl w-full mx-auto">
      <div className="rounded-2xl border border-white/10 p-4 bg-white/5"><div className="flex items-center gap-2 text-green-300 font-bold"><CheckCircle2 size={20}/> {frames.length} تصویر ذخیره‌شده</div><p className="text-xs leading-6 text-stone-300 mt-1">{status} {manifest?.stopped?'':'ویدیوی کامل ممکن است قابل پخش نباشد؛ تصاویر حفظ شده‌اند.'}</p>{error&&<p role="alert" className="text-red-300 text-xs mt-1">{error}</p>}</div>
      <div className="flex gap-2"><button onClick={()=>setMode('route')} className={'flex-1 p-3 rounded-xl font-bold text-sm '+(mode==='route'?'bg-[#ECB122] text-black':'bg-white/10')}>تور تصویری مسیر</button><button disabled={!manifest?.cloud} onClick={()=>setMode('cloud')} className={'flex-1 p-3 rounded-xl font-bold text-sm disabled:opacity-40 '+(mode==='cloud'?'bg-[#ECB122] text-black':'bg-white/10')}>ابرنقاط سه‌بعدی</button></div>
      {mode==='cloud'&&manifest?.cloud?<CloudView cloud={manifest.cloud}/>:<>
        {videoUrl?<video ref={playback} src={videoUrl} controls playsInline className="w-full rounded-2xl bg-black max-h-[45vh]"/>:previewUrl?<img src={previewUrl} className="w-full rounded-2xl max-h-[45vh] object-contain bg-black" alt="فریم واقعی مسیر"/>:<p className="text-sm text-stone-400">هنوز فریمی ثبت نشده است.</p>}
        {frames.length>0&&<div className="flex items-center gap-3"><button onClick={()=>go(selected-1)} disabled={selected<=0} className="p-3 rounded-xl bg-white/10 disabled:opacity-30"><ArrowRight size={20}/></button><input aria-label="انتخاب نقطه مسیر" className="flex-1 accent-[#ECB122]" type="range" min={0} max={Math.max(0,frames.length-1)} value={selected} onChange={e=>go(Number(e.target.value))}/><button disabled={selected>=frames.length-1} onClick={()=>go(selected+1)} className="p-3 rounded-xl bg-white/10 disabled:opacity-30"><ArrowLeft size={20}/></button></div>}
        {frames.length>0&&<div className="text-center text-xs text-stone-400">ایستگاه {selected+1} از {frames.length} · {formatTime(frames[selected]?.timestampMs||0)}</div>}
        {openings.length>0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">درگاه‌های احتمالی در مسیر</h3><div className="flex gap-2 overflow-x-auto">{openings.map((i,n)=><button key={frames[i].key} onClick={()=>go(i)} className="shrink-0 rounded-xl bg-white/10 px-4 py-3 text-xs">درگاه {n+1} · {formatTime(frames[i].timestampMs)}</button>)}</div><p className="text-xs text-stone-400">پیشنهاد تصویری است؛ برای بررسی هر درگاه روی آن بزنید.</p></div>}
      </>}
      <button disabled={busy||frames.length<3} onClick={()=>void buildSpatial()} className="w-full py-4 rounded-2xl bg-[#ECB122] text-black font-black disabled:opacity-40">{busy?'در حال پردازش...':'ساخت پیش‌نمایش فضایی روی گوشی'}</button>
      <p className="text-xs text-stone-400 leading-6">پیمایش تصویری از فریم‌های واقعی است. پردازش فضایی بدون GPU پولی، فعلاً ابرنقاط محدود می‌سازد؛ مدل فوتورئال کل خانه و تشخیص قطعی اتاق‌ها هنوز آماده نیست.</p>
      <button disabled={busy||!frames.length} onClick={()=>void exportZip()} className="w-full rounded-xl bg-white/10 p-3 flex items-center justify-center gap-2 text-sm"><Download size={18}/> خروجی تصاویر، ویدیو و داده‌ها</button>
      <button disabled={busy} onClick={()=>{if(window.confirm('برداشت جدید آغاز شود؟ فایل‌های برداشت قبلی حذف نمی‌شوند.'))void begin();}} className="w-full p-3 rounded-xl border border-white/15 text-sm flex items-center justify-center gap-2"><Film size={18}/> برداشت جدید</button>
    </main>}
  </div>,document.body);
}
