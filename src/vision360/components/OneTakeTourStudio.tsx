import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Camera, CheckCircle2, ChevronDown, ChevronUp, Download, Film, Footprints, Play, Square, X } from 'lucide-react';
import JSZip from 'jszip';
import { visionDb, createDefaultVisionProject, createSpaceWithDefaultNode } from '../storage/indexedDbStore';
import { attachBidirectionalWalkEdge, createDefaultCaptureNode, findNearestDirectionForPose } from '../cv/navigationGraph';
import { runPanoramaStitchJob, type RunningStitchJob } from '../workers/stitchClient';
import type { BlobAssetRecord, VisionProject, VisionSpacePreset, VisionFrameRecord, VisionFrameMetrics } from '../types';
import { analyzeFrameQuality } from '../cv/featureVision';
import { stationsConnected, type StationEvidence } from '../cv/stationOverlap';
import type { StationOverlapResult } from '../workers/stationOverlap.worker';
import { angularDistanceSphericalDeg,w3cOrientationToCameraPose, type Mat3 } from '../cv/captureMath';
import { calibrateCameraFov, classifyCameraLens } from '../capabilities';
import { imagePoint, doorDirection } from '../cv/doorCaptureMath';
import { guideState, targetAligned, guideInstruction, guideOffset, wrap180, type ScanPhase } from '../cv/guidedPhotoPlan';
import { findOpeningCandidate, selectSpatialFrameKeys, type LocalCloud, type SpatialFrame } from '../cv/localSpatialPreview';
import { createGaussianPreviewPly } from '../cv/gaussianPreviewPly';

type Chunk = { key:string; mime:string; segment?:string };
type RoomPosition = {id:string;name:string;orderIndex:number;headingYaw?:number;previousId?:string;overlap?:StationEvidence;matchedYaw?:number;matchedFrameKey?:string;evidenceKey?:string};
type Room = {id:string;name:string;preset:VisionSpacePreset;enteredAt:number;positions?:RoomPosition[];activePositionId?:string;scanPhase?:ScanPhase};
type Door = {id:string;sourceId:string;sourcePositionId?:string;targetId:string;anchorKey:string;time:number;arrivalTime?:number;x:number;y:number;yaw:number|null;pitch:number|null};
type DoorDraft = {sourcePositionId:string;blob:Blob;url:string;x:number;y:number;time:number;sourceId:string;yaw:number|null;pitch:number|null};
type RoomFrame = SpatialFrame & {roomId?:string;positionId?:string;transition?:boolean;roll?:number;metrics?:VisionFrameMetrics;targetId?:string;guideYaw?:number};
type Manifest = { version:1; id:string; projectId:string; startedAt:string; frames:RoomFrame[]; chunks:Chunk[]; mime:string; stopped:boolean; durationMs:number; cloud?:LocalCloud|null;rooms?:Room[];doors?:Door[];activeRoomId?:string;activePositionId?:string;roomViewProjectId?:string;captureMode?:'guided-photo'|'guided-video'|'station-video' };
const Viewer=lazy(()=>import('./VisionTourViewer').then(m=>({default:m.VisionTourViewer})));
const GaussianSplatViewer=lazy(()=>import('../spatial3d/GaussianSplatViewer').then(m=>({default:m.GaussianSplatViewer})));
const ROOM_CHOICES: Array<{preset:VisionSpacePreset;name:string}> = [{preset:'living_room',name:'پذیرایی'},{preset:'bedroom',name:'اتاق خواب'},{preset:'kitchen',name:'آشپزخانه'},{preset:'bathroom',name:'سرویس بهداشتی'},{preset:'hallway',name:'راهرو'},{preset:'balcony',name:'بالکن'},{preset:'parking',name:'پارکینگ'},{preset:'other_space',name:'فضای دیگر'}];
const ROOT_ROOM:Room={id:'entry',name:'ورودی ملک',preset:'front_door',enteredAt:0,scanPhase:'walls',positions:[{id:'entry-position-1',name:'نقطه ۱',orderIndex:0,headingYaw:0}],activePositionId:'entry-position-1'};
const positionKey=(roomId:string,positionId:string)=>roomId+'::'+positionId;
function normalizeDraft(m:Manifest):Manifest{
  const rooms=(m.rooms?.length?m.rooms:[ROOT_ROOM]).map(room=>{
    const positions=room.positions?.length?room.positions:[{id:room.id+'-position-1',name:'نقطه ۱',orderIndex:0,headingYaw:0}];
    return {...room,scanPhase:room.scanPhase||'walls',positions,activePositionId:room.activePositionId||positions[0].id};
  });
  const activeRoomId=m.activeRoomId||rooms[0].id,activeRoom=rooms.find(room=>room.id===activeRoomId)||rooms[0];
  const activePositionId=m.activePositionId||activeRoom.activePositionId||activeRoom.positions![0].id;
  const frames=m.frames.map(frame=>({...frame,positionId:frame.positionId||rooms.find(room=>room.id===(frame.roomId||ROOT_ROOM.id))?.positions?.[0]?.id}));
  return {...m,frames,rooms,doors:m.doors||[],activeRoomId,activePositionId};
}
type Props={projectId:string; title:string; propertyDraftKey:string; propertyType?:VisionProject['propertyType']; onClose:()=>void;onLocalDraftSaved?:(info:{rooms:number;frames:number;stations?:number})=>void;onRoomViewsBuilt?:(project:VisionProject)=>Promise<void>|void};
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
function DoorThumbnail({door,label,onEnter}:{door:Door;label:string;onEnter:()=>void}){
  const [url,setUrl]=useState('');
  useEffect(()=>{let cancelled=false,u='';void visionDb.getBlobAsset(door.anchorKey).then(a=>{if(a&&!cancelled){u=URL.createObjectURL(a.blob);setUrl(u);}});return()=>{cancelled=true;if(u)URL.revokeObjectURL(u);};},[door.anchorKey]);
  return <div className="shrink-0 w-44 rounded-2xl overflow-hidden border border-white/10 bg-white/5">
    {url&&<div className="relative"><img src={url} alt={'درگاه '+label} className="w-full block"/><button onClick={onEnter} aria-label={'ورود به '+label} className="absolute -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-[#ECB122] text-black flex items-center justify-center shadow-lg" style={{left:(door.x*100)+'%',top:(door.y*100)+'%'}}><ArrowLeft size={20}/></button></div>}
    <button onClick={onEnter} className="w-full p-3 text-xs font-bold">{label} ←</button>
  </div>;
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
    <p className="text-xs text-stone-400">ابرنقاط رنگیِ ادغام‌شده از {cloud.pairCount||1} اتصال بین موقعیت‌ها؛ مقیاس نسبی است و اندازه‌گیری متریک محسوب نمی‌شود. با کشیدن تصویر بچرخانید.</p>
  </div>;
}
export function OneTakeTourStudio({projectId,title,propertyDraftKey,propertyType,onClose,onLocalDraftSaved,onRoomViewsBuilt}:Props){
  const [stage,setStage]=useState<'loading'|'start'|'capture'|'review'>('loading');
  const [manifest,setManifest]=useState<Manifest|null>(null);
  const [status,setStatus]=useState('در حال بررسی اسکن قبلی...');
  const [error,setError]=useState('');
  const [elapsed,setElapsed]=useState(0);
  const [movePending,setMovePending]=useState<string|null>(null);
  const moveRef=useRef<string|null>(null);
  const requireArrival=(message:string)=>{moveRef.current=message;setMovePending(message);stableAt.current=0;setStatus(message);};
  const arrivalBusy=useRef(false);
  const [checkingArrival,setCheckingArrival]=useState(false);
  const confirmPosition=async()=>{
    if(!moveRef.current||!running.current||arrivalBusy.current)return;
    const p=pose.current;
    if(!p||performance.now()-p.time>1800){setStatus('حسگر جهت هنوز آماده نیست؛ گوشی را حرکت دهید.');return;}
    const m=manifestRef.current,room=m?.rooms?.find(r=>r.id===activeRoomRef.current),position=room?.positions?.find(r=>r.id===activePositionRef.current);
    if(m?.captureMode==='station-video'&&position?.previousId&&!position.overlap?.verified){
      const v=video.current;if(!v||v.readyState<2||p.velocity>13||Math.abs(p.pitch)>18){setStatus('در جای جدید بایستید، گوشی را روبه‌رو و ثابت نگه دارید.');return;}
      arrivalBusy.current=true;setCheckingArrival(true);setStatus('در حال بررسی ارتباط تصویری با ایستگاه قبلی...');
      try{
        const canvas=document.createElement('canvas'),scale=Math.min(1,360/Math.max(v.videoWidth,v.videoHeight));canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale);
        const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx||!canvas.width||!canvas.height)throw new Error('تصویر دوربین آماده نیست.');
        ctx.drawImage(v,0,0,canvas.width,canvas.height);
        const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        const current={rgba,width:canvas.width,height:canvas.height};
        const evidenceImage=await jpeg(canvas);
        const candidates=m.frames.filter(f=>f.positionId===position.previousId&&!f.transition&&f.yaw!==null&&f.pitch!==null&&Math.abs(f.pitch)<18).sort((a,b)=>Math.abs(wrap180(a.yaw!-p.yaw))-Math.abs(wrap180(b.yaw!-p.yaw))).slice(0,5);
        const samples:Array<{rgba:Uint8ClampedArray;width:number;height:number;key:string;yaw:number}>=[];
        for(const candidate of candidates){
          const asset=await visionDb.getBlobAsset(candidate.key);if(!asset)continue;
          const bmp=await createImageBitmap(asset.blob);try{const r=Math.min(1,360/Math.max(bmp.width,bmp.height));canvas.width=Math.round(bmp.width*r);canvas.height=Math.round(bmp.height*r);ctx.drawImage(bmp,0,0,canvas.width,canvas.height);samples.push({rgba:ctx.getImageData(0,0,canvas.width,canvas.height).data,width:canvas.width,height:canvas.height,key:candidate.key,yaw:candidate.yaw!});}finally{bmp.close();}
        }
        if(!running.current)return;
        const best=await new Promise<StationOverlapResult|null>((resolve,reject)=>{
          const matcher=new Worker(new URL('../workers/stationOverlap.worker.ts',import.meta.url),{type:'module'});
          const timer=window.setTimeout(()=>{matcher.terminate();reject(new Error('بررسی ارتباط زمان‌بر شد؛ دوباره تلاش کنید.'));},15000);
          const cleanup=()=>{window.clearTimeout(timer);matcher.terminate();};
          matcher.onmessage=(event:MessageEvent<{best?:StationOverlapResult|null;error?:string}>)=>{cleanup();if(event.data.error)reject(new Error(event.data.error));else resolve(event.data.best||null);};
          matcher.onerror=()=>{cleanup();reject(new Error('پردازش تصویر انجام نشد؛ مرورگر را به‌روز کنید.'));};
          matcher.postMessage({current,candidates:samples},[current.rgba.buffer as ArrayBuffer,...samples.map(x=>x.rgba.buffer as ArrayBuffer)]);
        });
        if(!best){setStatus('ارتباط تصویری کافی نیست؛ به ایستگاه قبلی نزدیک‌تر شوید یا دوربین را به سمت فضای مشترک بگیرید و دوباره بررسی کنید.');return;}
        if(!running.current)return;
        const confirmed=best,evidenceKey='one-take:'+m.id+':station-evidence:'+position.id;await enqueue(old=>({...old,rooms:old.rooms?.map(r=>r.id===room?.id?{...r,positions:r.positions?.map(x=>x.id===position.id?{...x,overlap:confirmed.evidence,matchedYaw:confirmed.yaw,matchedFrameKey:confirmed.frameKey,evidenceKey}:x)}:r)}),record(projectId,evidenceKey,evidenceImage));
      }catch(err){setStatus(err instanceof Error?err.message:'ارتباط تصویری بررسی نشد؛ دوباره تلاش کنید.');return;}finally{arrivalBusy.current=false;setCheckingArrival(false);}
      if(!running.current)return;
    }
    const key=positionKey(activeRoomRef.current,activePositionRef.current);
    if(!manifestRef.current?.frames.some(f=>f.roomId===activeRoomRef.current&&f.positionId===activePositionRef.current))guideOrigins.current[key]=p.yaw;
    moveRef.current=null;setMovePending(null);stableAt.current=0;setStatus('از همین نقطه به آرامی بچرخید و فیلم بگیرید.');
  };
  const [selected,setSelected]=useState(0);
  const [previewUrl,setPreviewUrl]=useState('');
  const [videoUrl,setVideoUrl]=useState('');
  const [busy,setBusy]=useState(false);
  const finishRef=useRef<()=>Promise<void>>(async()=>{});
  const [recording,setRecording]=useState(false);
  const [poseAvailable,setPoseAvailable]=useState(false);
  const [aim,setAim]=useState<{yaw:number;pitch:number;velocity:number}|null>(null);
  const [autoBuild,setAutoBuild]=useState(false);
  const [savedFlash,setSavedFlash]=useState(false);
  const guideOrigins=useRef<Record<string,number>>({});
  const aimUpdated=useRef(0);
  const stableAt=useRef(0);
  const [mode,setMode]=useState<'route'|'cloud'>('route');
  const [splatPreviewBuffer,setSplatPreviewBuffer]=useState<ArrayBuffer|null>(null);
  const [splatPreviewOpen,setSplatPreviewOpen]=useState(false);
  const [splatPreparing,setSplatPreparing]=useState(false);
  const [doorDraft,setDoorDraft]=useState<DoorDraft|null>(null);
  const [targetPreset,setTargetPreset]=useState<VisionSpacePreset>('bedroom');
  const [targetRoomId,setTargetRoomId]=useState<string|null>(null);
  const [doorSaving,setDoorSaving]=useState(false);
  const [pendingEntry,setPendingEntry]=useState<Door|null>(null);
  const [selectedRoom,setSelectedRoom]=useState('entry');
  const [viewProject,setViewProject]=useState<VisionProject|null>(null);
  const [roomViewOpen,setRoomViewOpen]=useState(false);
  const pendingRef=useRef<Door|null>(null);
  const activeRoomRef=useRef('entry');
  const activePositionRef=useRef('entry-position-1');
  const entryMotionRef=useRef({seen:false,stillAt:0,last:null as Uint8Array|null});
  const stitchRef=useRef<RunningStitchJob|null>(null);
  const transitionEndRef=useRef<number|null>(null);
  const doorBusyRef=useRef(false);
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
  const pose=useRef<{rotation:Mat3;yaw:number;pitch:number;roll:number;velocity:number;time:number}|null>(null);
  const yawZero=useRef<number|undefined>(undefined);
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
      if(asset){const check=await visionDb.getBlobAsset(asset.key);if(!check||check.blob.size!==asset.blob.size)throw new Error('عکس در حافظه دستگاه تأیید نشد؛ فضای ذخیره‌سازی مرورگر را بررسی کنید.');}
       publish(next);
       onLocalDraftSaved?.({rooms:next.rooms?.length||1,frames:next.frames.length,stations:next.captureMode==='station-video'?next.rooms?.reduce((n,r)=>n+(r.positions?.length||0),0):undefined});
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
            const restored=normalizeDraft(m);activeRoomRef.current=restored.activeRoomId!;activePositionRef.current=restored.activePositionId!;publish(restored);setSelectedRoom(restored.rooms![0].id);onLocalDraftSaved?.({rooms:restored.rooms!.length,frames:restored.frames.length,stations:restored.captureMode==='station-video'?restored.rooms?.reduce((n,r)=>n+(r.positions?.length||0),0):undefined});setStage('review');setStatus(m.stopped?'اسکن ذخیره‌شده آماده است.':'اسکن ناتمام بازیابی شد؛ فریم‌های ثبت‌شده حفظ شده‌اند.');return;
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
      pose.current={rotation:p.rotCamToWorld,yaw:p.yawDeg,pitch:p.pitchDeg,roll:p.rollDeg,velocity:previous?previous.velocity*0.65+velocity*0.35:0,time:t};
      if(mounted.current&&t-aimUpdated.current>100){aimUpdated.current=t;setPoseAvailable(true);setAim({yaw:p.yawDeg,pitch:p.pitchDeg,velocity:pose.current.velocity});}
    };
    window.addEventListener('deviceorientation',orient,true);
    return()=>{
      cancelled=true;mounted.current=false;running.current=false;
      window.removeEventListener('deviceorientation',orient,true);
      document.body.style.overflow=before;
      if(recorder.current&&recorder.current.state!=='inactive')recorder.current.stop();
      stream.current?.getTracks().forEach(t=>t.stop());
      worker.current?.terminate();stitchRef.current?.cancel();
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
    if(stage!=='review'||!manifest?.stopped||!manifest.chunks.length||new Set(manifest.chunks.map(c=>c.segment||'legacy')).size>1)return;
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
  async function begin(resume=false){
    if(busy||running.current)return;
    const saved=resume?manifestRef.current:null;
    if(resume&&(!saved||!['guided-video','station-video'].includes(saved.captureMode||'')||(!Object.keys(guideOrigins.current).length&&saved.frames.length))){setError('برای حفظ جهت‌ها، ادامه ثبت فقط در همین جلسه ممکن است. عکس‌های قبلی محفوظ‌اند.');return;}
    setBusy(true);setError('');setStatus('در حال باز کردن دوربین...');
    try{
      const orient=window.DeviceOrientationEvent as unknown as {requestPermission?:()=>Promise<string>};
      if(typeof orient?.requestPermission==='function'){
        const permission=await orient.requestPermission();
        if(permission!=='granted')throw new Error('برای نمایش فلش راهنما، اجازه دسترسی به حسگر حرکت گوشی را فعال کنید.');
      }
      if(typeof MediaRecorder==='undefined')throw new Error('این مرورگر فیلم‌برداری وب را پشتیبانی نمی‌کند؛ مرورگر را به‌روز کنید.');
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('دوربین فقط در مرورگر سازگار و HTTPS در دسترس است.');
      const cam=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30}},audio:false});
      if(!mounted.current){cam.getTracks().forEach(t=>t.stop());return;}
      stream.current=cam;storageFailed.current=false;lastCaptured.current=0;
      const track=cam.getVideoTracks()[0],settings=track.getSettings();
      const cal=calibrateCameraFov({lens:classifyCameraLens({deviceId:track.id,label:track.label},0),frameWidth:Number(settings.width)||1280,frameHeight:Number(settings.height)||720,persist:false});
      lens.current={hfovDeg:cal.hfovDeg,vfovDeg:cal.vfovDeg};
      const m:Manifest=normalizeDraft(saved?{...saved,stopped:false,roomViewProjectId:undefined}:{version:1,id:freshId(),projectId,startedAt:now(),frames:[],chunks:[],mime:'',stopped:false,durationMs:0,rooms:[{...ROOT_ROOM,name:'مسیر ملک',positions:[{...ROOT_ROOM.positions![0],name:'ایستگاه ۱ · ورودی'}]}],doors:[],activeRoomId:ROOT_ROOM.id,activePositionId:ROOT_ROOM.activePositionId,captureMode:'station-video'});
      activeRoomRef.current=m.activeRoomId||ROOT_ROOM.id;activePositionRef.current=m.activePositionId||m.rooms![0].positions![0].id;const crossing=(m.doors||[]).find(d=>d.arrivalTime===undefined)||null;pendingRef.current=crossing;setPendingEntry(crossing);setSelectedRoom(activeRoomRef.current);setViewProject(null);setRoomViewOpen(false);
      if(!saved)guideOrigins.current={};stableAt.current=0;setSavedFlash(false);
      await visionDb.saveBlobAssets([record(projectId,manifestKey(m.id),textBlob(m)),record(projectId,pointerKey(projectId),textBlob({id:m.id}))]);
      publish(m);setSelected(0);setElapsed(m.durationMs);setMode('route');
      const mime=['video/webm;codecs=vp8','video/mp4','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
      const rec=new MediaRecorder(cam,{...(mime?{mimeType:mime}:{}),videoBitsPerSecond:1800000});
      const segment=freshId();recorder.current=rec;
      recordingStopped.current=new Promise<void>(resolve=>{rec.onstop=()=>{resolve();if(running.current){setError('ضبط قطع شد؛ بخش ذخیره‌شده محفوظ است.');void finishRef.current();}};});
      rec.ondataavailable=event=>{
        if(!event.data.size||storageFailed.current)return;
        const key='one-take:'+m.id+':video:'+freshId();
        void enqueue(old=>({...old,mime:rec.mimeType||event.data.type,chunks:[...old.chunks,{key,mime:rec.mimeType||event.data.type,segment}]}),record(projectId,key,event.data)).catch(()=>{});
      };
      rec.onerror=()=>{setError('ضبط ویدیو متوقف شد؛ پیش‌نویس ثبت‌شده را ذخیره کنید.');void finishRef.current();};
      elapsedStart.current=performance.now()-m.durationMs;rec.start(3000);running.current=true;setRecording(true);setStage('capture');
      requireArrival(resume?'به موقعیت قبلی بازگردید و پس از ایستادن تأیید کنید.':'از ورودی خانه شروع کنید؛ در اولین نقطه بایستید و «آماده‌ام» را بزنید.');
    }catch(err){
      stream.current?.getTracks().forEach(t=>t.stop());running.current=false;setRecording(false);setError(err instanceof Error?err.message:'دسترسی به دوربین ممکن نشد.');
    }finally{if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{
    if(stage!=='capture'||!video.current||!stream.current)return;
    video.current.srcObject=stream.current;
    void video.current.play().catch(()=>setError('نمایش دوربین ممکن نشد.'));
  },[stage]);
  const discardDoor=()=>{if(doorDraft)URL.revokeObjectURL(doorDraft.url);setDoorDraft(null);doorBusyRef.current=false;};
  const markDoor=async(e:MouseEvent<HTMLVideoElement>)=>{
    if(manifestRef.current?.captureMode==='station-video'||!running.current||pendingRef.current||moveRef.current||doorBusyRef.current||!video.current||video.current.readyState<2)return;
    const current=manifestRef.current;if(current?.captureMode){const room=current.rooms?.find(r=>r.id===activeRoomRef.current);const positions=room?.positions||[];const roomComplete=room?.scanPhase==='complete'&&positions.length>=2;if(!roomComplete){setStatus('ابتدا دور دیوارها، سپس کف و سقف را از تمام موقعیت‌های ثبت‌شده کامل کنید.');return;}}
    const v=video.current,point=imagePoint(e.clientX,e.clientY,v.getBoundingClientRect(),v.videoWidth,v.videoHeight);
    if(!point)return;
    const {x,y}=point;
    doorBusyRef.current=true;
    const p=pose.current&&performance.now()-pose.current.time<1800?pose.current:null;
    const heading=p?doorDirection(x,y,p.rotation,lens.current.hfovDeg,lens.current.vfovDeg):null;
    const c=document.createElement('canvas'),scale=Math.min(1,1280/Math.max(v.videoWidth,v.videoHeight));
    c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
    const ctx=c.getContext('2d');if(!ctx){doorBusyRef.current=false;return;}
    ctx.drawImage(v,0,0,c.width,c.height);
    try{
      const blob=await jpeg(c);
      if(!running.current){doorBusyRef.current=false;return;}
      setDoorDraft({sourcePositionId:activePositionRef.current,blob,url:URL.createObjectURL(blob),x,y,time:Math.round(performance.now()-elapsedStart.current),sourceId:activeRoomRef.current,yaw:heading?.yaw??null,pitch:heading?.pitch??null});
      setTargetPreset('bedroom');setTargetRoomId(null);
    }catch{doorBusyRef.current=false;setError('ثبت درگاه ممکن نشد؛ دوباره روی درب بزنید.');}
  };
  const createDoor=async()=>{
    if(!doorDraft||doorSaving||!manifestRef.current)return;
    setDoorSaving(true);setError('');
    try{
      const m=manifestRef.current,existing=(m.rooms||[]).find(r=>r.id===targetRoomId&&r.id!==doorDraft.sourceId),roomId=existing?.id||'room-'+freshId(),id='door-'+freshId(),anchorKey='one-take:'+m.id+':door:'+id;
      const choice=ROOM_CHOICES.find(c=>c.preset===targetPreset)||ROOM_CHOICES[0];
      const same=(m.rooms||[]).filter(r=>r.preset===choice.preset).length;
      const firstPositionId=roomId+'-position-1';
      const room:Room=existing||{id:roomId,name:choice.name+(same?' '+(same+1):''),preset:choice.preset,enteredAt:doorDraft.time,scanPhase:'walls',positions:[{id:firstPositionId,name:'نقطه ۱',orderIndex:0,headingYaw:0}],activePositionId:firstPositionId};
      const door:Door={id,sourceId:doorDraft.sourceId,sourcePositionId:doorDraft.sourcePositionId,targetId:roomId,anchorKey,time:doorDraft.time,x:doorDraft.x,y:doorDraft.y,yaw:doorDraft.yaw,pitch:doorDraft.pitch};
      await enqueue(old=>({...old,rooms:existing?(old.rooms||[ROOT_ROOM]):[...(old.rooms||[ROOT_ROOM]),room],doors:[...(old.doors||[]),door]}),record(projectId,anchorKey,doorDraft.blob));
      pendingRef.current=door;setPendingEntry(door);entryMotionRef.current={seen:false,stillAt:0,last:null};
      discardDoor();stableAt.current=0;setStatus('از در عبور کنید، در مرکز فضای جدید بایستید و «رسیدم» را بزنید.');
    }catch(err){setError(err instanceof Error?err.message:'درگاه ذخیره نشد.');}finally{setDoorSaving(false);}
  };
  const arrive=async()=>{
    const door=pendingRef.current;
    if(!door||storageFailed.current)return;
    pendingRef.current=null;
    const time=Math.round(performance.now()-elapsedStart.current);
    try{
      const targetRoom=manifestRef.current?.rooms?.find(r=>r.id===door.targetId);
      const targetPosition=targetRoom?.activePositionId||targetRoom?.positions?.[0]?.id||door.targetId+'-position-1';
      await enqueue(old=>({...old,activeRoomId:door.targetId,activePositionId:targetPosition,rooms:(old.rooms||[]).map(r=>r.id===door.targetId&&r.enteredAt===door.time?{...r,enteredAt:time}:r),doors:(old.doors||[]).map(d=>d.id===door.id?{...d,arrivalTime:time}:d)}));
      activeRoomRef.current=door.targetId;const nextRoom=manifestRef.current?.rooms?.find(r=>r.id===door.targetId);activePositionRef.current=nextRoom?.activePositionId||nextRoom?.positions?.[0]?.id||door.targetId+'-position-1';setPendingEntry(null);
      requireArrival('در اولین نقطه فضای جدید بایستید و «آماده‌ام» را بزنید.');
    }catch(err){pendingRef.current=door;setError(err instanceof Error?err.message:'ثبت مقصد ناموفق بود.');}
  };
  const arriveRef=useRef(arrive);arriveRef.current=arrive;
  const addStation=async()=>{
    const m=manifestRef.current,room=m?.rooms?.find(r=>r.id===activeRoomRef.current),p=pose.current;
    if(!m||m.captureMode!=='station-video'||room?.scanPhase!=='complete'||moveRef.current||arrivalBusy.current||!running.current)return;
    if(!p||performance.now()-p.time>1800||p.velocity>13){setStatus('به سمت مسیر ایستگاه بعدی نگاه کنید و گوشی را ثابت نگه دارید.');return;}
    const positions=room.positions||[];if(positions.length>=24){setStatus('حد ۲۴ ایستگاه این برداشت رسید؛ تور را بسازید.');return;}
    const id=room.id+'-station-'+freshId(),previousId=activePositionRef.current;
    arrivalBusy.current=true;setCheckingArrival(true);
    requireArrival('به ایستگاه بعدی بروید؛ فاصله کوتاه و دید مشترک با ایستگاه قبلی داشته باشید. سپس بایستید و ارتباط را بررسی کنید.');
    try{await enqueue(old=>({...old,activePositionId:id,rooms:old.rooms?.map(r=>r.id===room.id?{...r,scanPhase:'walls',activePositionId:id,positions:[...positions,{id,name:'ایستگاه '+(positions.length+1),orderIndex:positions.length,headingYaw:p.yaw,previousId}]}:r)}));activePositionRef.current=id;}catch(err){setError(err instanceof Error?err.message:'ایستگاه جدید ذخیره نشد.');}finally{arrivalBusy.current=false;setCheckingArrival(false);}
  };
  const cancelStation=async()=>{
    const m=manifestRef.current,room=m?.rooms?.find(r=>r.id===activeRoomRef.current),positions=room?.positions||[],position=positions.find(p=>p.id===activePositionRef.current);
    if(m?.captureMode!=='station-video'||!position?.previousId||position.overlap?.verified||arrivalBusy.current||!moveRef.current||!room||!running.current)return;
    if(m.frames.some(f=>f.positionId===position.id))return;
    const previousId=position.previousId;
    arrivalBusy.current=true;setCheckingArrival(true);
    try{await enqueue(old=>({...old,activePositionId:previousId,rooms:old.rooms?.map(r=>r.id===room.id?{...r,positions:positions.filter(p=>p.id!==position.id),activePositionId:previousId,scanPhase:'complete'}:r)}));activePositionRef.current=previousId;requireArrival('به ایستگاه قبلی بازگردید و پس از ایستادن تأیید کنید.');}catch(err){setError(err instanceof Error?err.message:'لغو ایستگاه ممکن نشد.');}finally{arrivalBusy.current=false;setCheckingArrival(false);}
  };
  const advanceStation=async()=>{
    const m=manifestRef.current,room=m?.rooms?.find(r=>r.id===activeRoomRef.current);if(!m||m.captureMode!=='station-video'||!room||moveRef.current||arrivalBusy.current||!running.current)return;
    const phase=room.scanPhase||'walls';if(phase==='complete')return;
    const frames=m.frames.filter(f=>f.positionId===activePositionRef.current&&!f.transition);
    if(guideState(frames,guideOrigins.current[positionKey(room.id,activePositionRef.current)],{hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg},phase).next)return;
    const next:ScanPhase=phase==='walls'?'floor':phase==='floor'?'ceiling':'complete';
    arrivalBusy.current=true;setCheckingArrival(true);moveRef.current='phase-change';stableAt.current=0;
    try{await enqueue(old=>({...old,rooms:old.rooms?.map(r=>r.id===room.id?{...r,scanPhase:next}:r)}));setStatus(next==='complete'?'ایستگاه کامل شد؛ به مسیر بعدی نگاه کنید و ایستگاه جدید اضافه کنید.':next==='floor'?'در همین نقطه بمانید و کف را ثبت کنید.':'در همین نقطه بمانید و سقف را ثبت کنید.');}catch(err){setError(err instanceof Error?err.message:'مرحله ذخیره نشد.');}finally{moveRef.current=null;arrivalBusy.current=false;setCheckingArrival(false);}
  };
  const addNextPosition=async()=>{
    const current=manifestRef.current,roomId=activeRoomRef.current,positionId=activePositionRef.current;
    if(!current||busy||pendingRef.current||moveRef.current)return;
    const room=current.rooms?.find(r=>r.id===roomId);if(!room||room.scanPhase!=='walls')return;
    const positions=room.positions||[];
    const complete=guideState(current.frames.filter(f=>(f.roomId||ROOT_ROOM.id)===roomId&&(f.positionId||positions[0]?.id)===positionId),guideOrigins.current[positionKey(roomId,positionId)],{hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg},'walls',positions.find(p=>p.id===positionId)?.orderIndex||0);
    if(complete.next)return;
    if(positions.length>=8){setStatus('۸ نقطه ثبت شد؛ اگر مسیر کامل است، مرحله کف را آغاز کنید.');return;}
    const id=roomId+'-position-'+(positions.length+1)+'-'+freshId().slice(0,6);
    const headingYaw=pose.current&&performance.now()-pose.current.time<1800?pose.current.yaw:0;
    try{
      await enqueue(m=>({...m,activePositionId:id,rooms:(m.rooms||[]).map(r=>r.id===roomId?{...r,activePositionId:id,positions:[...(r.positions||[]),{id,name:'نقطه '+(positions.length+1),orderIndex:positions.length,headingYaw}]}:r)}));
      activePositionRef.current=id;requireArrival('به سمت راست، حدود یک تا یک‌ونیم متر در امتداد دیوار جلو بروید. پس از رسیدن بایستید و تأیید کنید.');
    }catch(err){setError(err instanceof Error?err.message:'ثبت موقعیت جدید ناموفق بود.');}
  };
  const finishWallPass=async()=>{
    const current=manifestRef.current,roomId=activeRoomRef.current;
    if(!current||busy||pendingRef.current||moveRef.current)return;
    const room=current.rooms?.find(r=>r.id===roomId);if(!room||room.scanPhase!=='walls')return;
    const positions=room.positions||[];
    if(positions.length<2){setStatus('برای بازسازی فضایی، حداقل دو موقعیت با فاصله در همین اتاق لازم است.');return;}
    const allWallsDone=positions.every(position=>!guideState(current.frames.filter(f=>(f.roomId||ROOT_ROOM.id)===roomId&&(f.positionId||positions[0]?.id)===position.id),guideOrigins.current[positionKey(roomId,position.id)],{hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg},'walls',position.orderIndex).next);
    if(!allWallsDone){setStatus('ابتدا چرخش دیوارها را در آخرین موقعیت کامل کنید.');return;}
    const first=positions[0];
    try{
      await enqueue(m=>({...m,activePositionId:first.id,rooms:(m.rooms||[]).map(r=>r.id===roomId?{...r,scanPhase:'floor',activePositionId:first.id}:r)}));
      activePositionRef.current=first.id;requireArrival('برای ثبت کف به نقطه اول برگردید. پس از رسیدن تأیید کنید.');
    }catch(err){setError(err instanceof Error?err.message:'شروع اسکن کف ناموفق بود.');}
  };
  const advanceFloorOrCeiling=async()=>{
    const current=manifestRef.current,roomId=activeRoomRef.current,positionId=activePositionRef.current;
    if(!current||busy||pendingRef.current||moveRef.current)return;
    const room=current.rooms?.find(r=>r.id===roomId);if(!room||(room.scanPhase!=='floor'&&room.scanPhase!=='ceiling'))return;
    const positions=room.positions||[],index=positions.findIndex(p=>p.id===positionId);
    if(index<0)return;
    const phase=room.scanPhase;
    const complete=guideState(current.frames.filter(f=>(f.roomId||ROOT_ROOM.id)===roomId&&(f.positionId||positions[0]?.id)===positionId),guideOrigins.current[positionKey(roomId,positionId)],{hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg},phase,index);
    if(complete.next)return;
    const next=positions[index+1];
    try{
      if(next){
        await enqueue(m=>({...m,activePositionId:next.id,rooms:(m.rooms||[]).map(r=>r.id===roomId?{...r,activePositionId:next.id}:r)}));
        activePositionRef.current=next.id;requireArrival('به '+next.name+' برگردید؛ پس از رسیدن تأیید کنید.');
      }else if(phase==='floor'){
        const first=positions[0];
        await enqueue(m=>({...m,activePositionId:first.id,rooms:(m.rooms||[]).map(r=>r.id===roomId?{...r,scanPhase:'ceiling',activePositionId:first.id}:r)}));
        activePositionRef.current=first.id;requireArrival('کف کامل شد؛ برای ثبت سقف به نقطه اول برگردید و تأیید کنید.');
      }else{
        await enqueue(m=>({...m,rooms:(m.rooms||[]).map(r=>r.id===roomId?{...r,scanPhase:'complete'}:r)}));
        stableAt.current=0;setStatus('این فضا کامل شد؛ روی درگاه اتاق بعدی بزنید تا آن را به تور وصل کنیم.');
      }
    }catch(err){setError(err instanceof Error?err.message:'رفتن به مرحله بعد ناموفق بود.');}
  };
  useEffect(()=>{
    if(stage!=='capture'||!pendingEntry||manifestRef.current?.captureMode)return;
    const c=document.createElement('canvas');c.width=32;c.height=24;
    const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)return;
    const timer=window.setInterval(()=>{
      const v=video.current;if(!v||v.readyState<2||!pendingRef.current)return;
      ctx.drawImage(v,0,0,c.width,c.height);
      const rgba=ctx.getImageData(0,0,c.width,c.height).data,luma=new Uint8Array(c.width*c.height);
      for(let i=0;i<luma.length;i++)luma[i]=Math.round(rgba[4*i]*.299+rgba[4*i+1]*.587+rgba[4*i+2]*.114);
      const motion=entryMotionRef.current,prev=motion.last;motion.last=luma;if(!prev)return;
      let diff=0;for(let i=0;i<luma.length;i++)diff+=Math.abs(luma[i]-prev[i]);diff/=luma.length;
      const t=performance.now();
      if(diff>6){motion.seen=true;motion.stillAt=0;}
      else if(motion.seen&&diff<2.8){if(!motion.stillAt)motion.stillAt=t;if(t-motion.stillAt>2100)void arriveRef.current();}
      else motion.stillAt=0;
    },360);
    return()=>window.clearInterval(timer);
  },[stage,pendingEntry]);
  const finish=async(build=false)=>{
    if(busy)return;
    setBusy(true);running.current=false;setRecording(false);setStatus('در حال ذخیره آخرین تصاویر...');
    try{
      const rec=recorder.current;
      if(rec&&rec.state!=='inactive')rec.stop();
      await Promise.race([recordingStopped.current,new Promise<void>(r=>setTimeout(r,3500))]);
      await frameTask.current?.catch(()=>{});
      await writeQueue.current;
      if(!storageFailed.current)await enqueue(m=>({...m,stopped:true,durationMs:Math.round(performance.now()-elapsedStart.current)}));
      const final=manifestRef.current;if(final)onLocalDraftSaved?.({rooms:final.rooms?.length||1,frames:final.frames.length,stations:final.captureMode==='station-video'?final.rooms?.reduce((n,r)=>n+(r.positions?.length||0),0):undefined});
      setStatus(storageFailed.current?'فریم‌های ذخیره‌شده بازیابی می‌شوند.':'فیلم و فریم‌ها روی همین دستگاه ذخیره شدند.');
      if(build&&!storageFailed.current&&(final?.captureMode==='guided-video'||final?.captureMode==='station-video'))setAutoBuild(true);
    }catch(err){setError(err instanceof Error?err.message:'ذخیره نهایی ناموفق بود.');}
    finally{discardDoor();pendingRef.current=null;setPendingEntry(null);stream.current?.getTracks().forEach(t=>t.stop());recorder.current=null;setStage('review');setBusy(false);}
  };
  finishRef.current=finish;
  useEffect(()=>{
    if(stage!=='capture')return;
    const timer=window.setInterval(()=>{
      const nowMs=performance.now(),time=Math.round(nowMs-elapsedStart.current);
      setElapsed(time);
      if(!running.current||!video.current||video.current.readyState<2||frameTask.current)return;
      if((manifestRef.current?.frames.length||0)>=900||time>30*60*1000){running.current=false;setStatus('حد ثبت این برداشت رسید؛ در حال ذخیره...');void finishRef.current();return;}
      const run=async()=>{
        const v=video.current;if(!v||!running.current)return;
        const active=manifestRef.current;if(!active||pendingRef.current||doorBusyRef.current||moveRef.current)return;
        const room=active.rooms?.find(item=>item.id===activeRoomRef.current)||ROOT_ROOM;
        const guidePositionId=activePositionRef.current;
        const currentPose=pose.current&&nowMs-pose.current.time<1800?pose.current:null;
        if(!currentPose){setStatus('حسگر جهت گوشی در دسترس نیست؛ اجازه دسترسی به حسگر را فعال کنید.');return;}
        const originKey=positionKey(room.id,guidePositionId);
        if(guideOrigins.current[originKey]===undefined)guideOrigins.current[originKey]=currentPose.yaw;
        const positionFrames=active.frames.filter(frame=>(frame.roomId||ROOT_ROOM.id)===room.id&&(frame.positionId||room.positions?.[0]?.id)===guidePositionId&&!frame.transition);
        const position=room.positions?.find(item=>item.id===guidePositionId);
        const plan=guideState(positionFrames,guideOrigins.current[originKey],{hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg},room.scanPhase||'walls',position?.orderIndex||0);
        const target=plan.next;
        if(!target){if(active.captureMode==='station-video'){setStatus(room.scanPhase==='complete'?'ایستگاه کامل شد؛ رو به مسیر بعدی بایستید.':'این مرحله کامل شد؛ در همان نقطه بمانید.');return;}setStatus(room.scanPhase==='walls'?'چرخش این موقعیت کامل شد؛ برای ادامه در امتداد دیوار حرکت کنید یا اسکن دیوارها را پایان دهید.':room.scanPhase==='floor'?'کف این موقعیت کامل شد؛ دکمه موقعیت بعدی را بزنید.':room.scanPhase==='ceiling'?'سقف این موقعیت کامل شد؛ دکمه موقعیت بعدی را بزنید.':'این اتاق کامل شد؛ روی درگاه اتاق بعدی بزنید.');return;}
        if(!targetAligned(target,currentPose.yaw,currentPose.pitch,currentPose.velocity)){stableAt.current=0;setStatus(guideInstruction(target,currentPose.yaw,currentPose.pitch));return;}
        if(currentPose.velocity>13){stableAt.current=0;setStatus('جهت درست است؛ حرکت را متوقف کنید و گوشی را ثابت نگه دارید.');return;}
        if(!stableAt.current){stableAt.current=nowMs;setStatus('جهت درست است؛ در حال تشخیص وضوح تصویر...');return;}
        if(nowMs-stableAt.current<250)return;
        const scale=Math.min(1,1600/Math.max(v.videoWidth,v.videoHeight));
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
         const previousHashes:string[]=[]; // Distinct angles can show similar untextured surfaces.
         const {metrics}=analyzeFrameQuality(rgba,b.width,b.height,currentPose.velocity,undefined,previousHashes);
         if(metrics.isDuplicate){stableAt.current=0;setStatus('این زاویه قبلاً ثبت شده؛ فلش را دنبال کنید تا به بخش بعدی برسید.');return;}
         if(metrics.sharpnessScore<18&&metrics.keypointCount>=8){stableAt.current=0;setStatus('تصویر هنوز واضح نیست؛ گوشی را ثابت‌تر نگه دارید و دوباره تلاش کنید.');return;}
         if(metrics.underexposedRatio>0.65||metrics.overexposedRatio>0.65){stableAt.current=0;setStatus('نور یا کیفیت تصویر مناسب نیست؛ کمی زاویه یا نور محیط را تغییر دهید.');return;}
         // Low-texture floors and ceilings are valid panorama input.
        if(nowMs-lastCaptured.current<550)return;
        const m=manifestRef.current;if(!m)return;
        const image=await jpeg(c);
        const key='one-take:'+m.id+':frame:'+freshId();
        const roomId=room.id;
        const positionId=guidePositionId;
        const meta:RoomFrame={key,timestampMs:time,width:c.width,height:c.height,hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg,rotation:currentPose.rotation,pitch:currentPose.pitch,yaw:currentPose.yaw,roll:currentPose.roll,sharpness:metrics.sharpnessScore,doorway:findOpeningCandidate(rgba,b.width,b.height),roomId,positionId,transition:false,targetId:target.id,guideYaw:plan.origin??currentPose.yaw,metrics};
        await enqueue(old=>({...old,frames:[...old.frames,meta],durationMs:time}),record(projectId,key,image));
        lastCaptured.current=nowMs;
        stableAt.current=0;setSavedFlash(true);if(typeof navigator.vibrate==='function')navigator.vibrate(18);window.setTimeout(()=>{if(mounted.current)setSavedFlash(false);},500);
        if(!pendingRef.current&&!doorBusyRef.current)setStatus('فریم ذخیره شد · '+(manifestRef.current?.frames.length||0)+' عکس');
      };
      frameTask.current=run().catch(err=>{setError(err instanceof Error?err.message:'ذخیره فریم ناموفق بود.');}).finally(()=>{frameTask.current=null;});
    },240);
    return()=>window.clearInterval(timer);
  },[stage]);
  const buildSpatial=async()=>{
    if(busy||!manifest)return;
    setBusy(true);setError('');setStatus('در حال تطبیق عکس‌های دو موقعیت و بازسازی ابرنقاط...');
    try{
      const eligibleRoom=rooms.find(room=>{
        const positionIds=(room.positions||[]).map(position=>position.id);
        return positionIds.filter(id=>manifest.frames.filter(frame=>(frame.roomId||ROOT_ROOM.id)===room.id&&(frame.positionId||positionIds[0])===id&&frame.rotation).length>=4).length>=2;
      });
      if(!eligibleRoom)throw new Error('برای بازسازی فضایی، در یک اتاق حداقل دو موقعیت با چند عکس هم‌پوشان ثبت کنید.');
      const positions=eligibleRoom.positions||[];
      const selectedPositions=positions.filter(position=>manifest.frames.some(frame=>(frame.roomId||ROOT_ROOM.id)===eligibleRoom.id&&(frame.positionId||positions[0]?.id)===position.id&&frame.rotation)).slice(0,3);
      const picks:RoomFrame[]=[];
      for(const position of selectedPositions){
        const group=manifest.frames.filter(frame=>(frame.roomId||ROOT_ROOM.id)===eligibleRoom.id&&(frame.positionId||positions[0]?.id)===position.id&&frame.rotation);
        const selectedKeys=new Set(selectSpatialFrameKeys(group,4));
        picks.push(...group.filter(frame=>selectedKeys.has(frame.key)));
      }
      const frames:Array<{meta:SpatialFrame;blob:Blob}>=[];
      for(const meta of picks){const asset=await visionDb.getBlobAsset(meta.key);if(asset)frames.push({meta:{...meta,roomId:eligibleRoom.id,positionId:meta.positionId||positions[0]?.id},blob:asset.blob});}
      if(frames.length<8)throw new Error('تصاویر کافی از دو موقعیت برای بازسازی فضایی در حافظه یافت نشد.');
      const w=new Worker(new URL('../workers/localSpatialPreview.worker.ts',import.meta.url),{type:'module'});worker.current=w;
      const cloud=await new Promise<LocalCloud|null>((resolve,reject)=>{
        const timeout=window.setTimeout(()=>{w.terminate();reject(new Error('پردازش روی این دستگاه بیش از حد طول کشید.'));},60000);
        w.onmessage=e=>{
          if(e.data.type==='decode-progress'){setStatus('در حال آماده‌سازی تصاویر ('+e.data.done+' از '+e.data.total+')');return;}
         if(e.data.type==='progress'){setStatus('در حال ادغام هندسه ('+e.data.done+' از '+e.data.total+') · '+(e.data.points||0)+' نقطه');return;}
          clearTimeout(timeout);w.terminate();worker.current=null;
          if(e.data.type==='done')resolve(e.data.cloud);else reject(new Error(e.data.message));
        };
        w.onerror=()=>{clearTimeout(timeout);w.terminate();reject(new Error('پردازش فضایی در این مرورگر در دسترس نیست.'));};
        w.postMessage({frames});
      });
      if(!cloud)throw new Error('از این تصاویر نقاط سه‌بعدی قابل‌اعتماد استخراج نشد. تور تصویری شما محفوظ است؛ موقعیت‌ها باید هم‌پوشانی بصری بیشتری داشته باشند.');
      await enqueue(m=>({...m,cloud}));
      setMode('cloud');setStatus('ابرنقاط چندموقعیتی در یک مختصات نسبی ادغام شد؛ این خروجی هنوز مش بسته یا مدل حجمی نهایی نیست.');
    }catch(err){setError(err instanceof Error?err.message:'بازسازی ناموفق بود.');}
    finally{setBusy(false);}
  };
  const openSplatPreview=async()=>{
    const cloud=manifestRef.current?.cloud;
    if(!cloud||splatPreparing)return;
    setSplatPreparing(true);setError('');setStatus('در حال آماده‌سازی نمایشگر سه‌بعدی...');
    try{
      const ply=createGaussianPreviewPly(cloud,6000);
      const buffer=await ply.arrayBuffer();
      setSplatPreviewBuffer(buffer);setSplatPreviewOpen(true);
      setStatus('نمایشگر سه‌بعدی آماده است؛ این نمایش ابرنقاط است، نه سطح بسته و اندازه‌گیری‌شده.');
    }catch(err){setError(err instanceof Error?err.message:'ساخت پیش‌نمایش سه‌بعدی ناموفق بود.');}
    finally{setSplatPreparing(false);}
  };
  const downloadSpatialPly=()=>{
    const cloud=manifestRef.current?.cloud;if(!cloud)return;
    try{
      const url=URL.createObjectURL(createGaussianPreviewPly(cloud,6000));
      const a=document.createElement('a');a.href=url;a.download='bam-yazd-relative-point-cloud.ply';a.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),1500);
    }catch(err){setError(err instanceof Error?err.message:'خروجی PLY ساخته نشد.');}
  };
  const buildRoomViews=async()=>{
    if(busy||!manifestRef.current)return;
    const source=normalizeDraft(manifestRef.current);
    const stationMode=source.captureMode==='station-video';
    const incomplete=source.rooms!.filter(room=>room.scanPhase!=='complete'||(room.positions||[]).length<(stationMode?1:2));
    if(stationMode){const positions=source.rooms!.flatMap(r=>r.positions||[]);if(!stationsConnected(positions.map(p=>p.id),positions.filter(p=>p.previousId).map(p=>({from:p.previousId!,to:p.id,verified:!!p.overlap?.verified})))||positions.some(p=>['walls','floor','ceiling'].some(phase=>guideState(source.frames.filter(f=>f.positionId===p.id),undefined,undefined,phase as ScanPhase).next))){setError('تمام ایستگاه‌ها باید پوشش کامل و ارتباط تصویری تأییدشده داشته باشند.');return;}}

    if(incomplete.length){setError('ثبت همه مراحل هنوز کامل نیست: '+incomplete.map(room=>room.name).join('، '));return;}
    setBusy(true);setError('');setStatus('در حال ساخت نماهای چندموقعیتی...');
    try{
      const rooms=source.rooms!,buildId=freshId();
      let project=createDefaultVisionProject({id:'walkview-'+source.id+'-'+buildId,propertyDraftKey,propertyType,title,minimal:true});
      const roomSceneIds=new Map(rooms.map((room,i)=>[room.id,i===0?'front_door':room.id]));
      const spaces=rooms.map((room,i)=>{
        const id=roomSceneIds.get(room.id)!;
        const base=createSpaceWithDefaultNode({id,projectId:project.id,preset:room.preset,name:room.name,orderIndex:i,isMandatoryStart:i===0,isMandatoryWorkflow:false,existsInProperty:true});
        const positions=room.positions||[];
        const nodes=positions.map((position,index)=>createDefaultCaptureNode({id:id+'_position_'+(index+1),projectId:project.id,spaceId:id,name:position.name,orderIndex:index}));
        return {...base,nodes:nodes.length?nodes:base.nodes};
      });
      project={...project,spaces,activeSpaceId:spaces[0].id,activeNodeId:spaces[0].nodes[0].id,hotspots:[]};
      let ready=0,complete=0;
      for(const [roomIndex,room] of rooms.entries()){
        const spaceId=project.spaces[roomIndex].id;
        const positions=room.positions||[];
        for(const [positionIndex,position] of positions.entries()){
          const space=project.spaces.find(item=>item.id===spaceId)!;
          const node=space.nodes[positionIndex];
          const candidates=source.frames.filter(frame=>(frame.roomId||ROOT_ROOM.id)===room.id&&(frame.positionId||positions[0]?.id)===position.id&&!frame.transition&&frame.rotation&&frame.yaw!==null&&frame.pitch!==null);
          const selected:RoomFrame[]=[];
          for(const candidate of candidates){
            const same=selected.some(frame=>angularDistanceSphericalDeg(frame.yaw!,frame.pitch!,candidate.yaw!,candidate.pitch!)<10);
            if(!same)selected.push(candidate);
            if(selected.length>=120)break;
          }
          if(selected.length<3)continue;
          const inputs:Array<{record:VisionFrameRecord;blob:Blob}>=[];
          for(const frame of selected){
            const asset=await visionDb.getBlobAsset(frame.key);if(!asset)continue;
            const direction=findNearestDirectionForPose(frame.yaw!,frame.pitch!);
            const ring=direction==='floor'?'nadir':direction==='ceiling'?'zenith':frame.pitch!>22?'upper':frame.pitch!< -22?'lower':'horizon';
            const metrics=frame.metrics||{sharpnessScore:frame.sharpness,lumaMean:100,overexposedRatio:0,underexposedRatio:0,stabilityScore:50,angularVelocityDegPerSec:0,keypointCount:0,overlapEstimatePct:0,passed:true,warnings:[]};
            inputs.push({record:{id:frame.key,projectId:project.id,spaceId,nodeId:node.id,direction,slotId:frame.key,ring,sensorYawDeg:frame.yaw!,sensorPitchDeg:frame.pitch!,sensorRollDeg:frame.roll||0,hfovDeg:frame.hfov,vfovDeg:frame.vfov,width:frame.width,height:frame.height,imageBlobKey:frame.key,metrics,capturedAt:new Date(Date.parse(source.startedAt)+frame.timestampMs).toISOString()},blob:asset.blob});
          }
          if(inputs.length<3)continue;
          const task=runPanoramaStitchJob({frames:inputs,outputWidth:2048,outputHeight:1024,preferWebP:true,onProgress:event=>setStatus('ساخت '+room.name+' · '+position.name+' · '+event.stageLabelFa+' '+Math.round(event.percent)+'٪')});
          stitchRef.current=task;
          let result;try{result=await task.promise;}catch{continue;}finally{stitchRef.current=null;}
          const panoKey=project.id+':'+spaceId+':'+node.id+':panorama',lowKey=panoKey+':low',thumbKey=panoKey+':thumb';
          await visionDb.saveBlobAssets([{...record(project.id,panoKey,result.panoramaBlob),spaceId,nodeId:node.id,kind:'panorama'},{...record(project.id,lowKey,result.lowResPanoramaBlob),spaceId,nodeId:node.id,kind:'panorama_preview'},{...record(project.id,thumbKey,result.thumbnailBlob),spaceId,nodeId:node.id,kind:'thumbnail'}]);
          const fields={panoramaBlobKey:panoKey,lowResPanoramaBlobKey:lowKey,thumbnailBlobKey:thumbKey,coverage:result.coverage,stitchDiagnostics:result.diagnostics,status:result.coverage.isComplete360?'ready_360' as const:'ready_partial' as const,confirmed:result.coverage.isComplete360};
          project={...project,spaces:project.spaces.map(item=>item.id===spaceId?{...item,...(positionIndex===0?fields:{}),nodes:item.nodes.map(existing=>existing.id===node.id?{...existing,...fields}:existing)}:item)};
          ready++;if(result.coverage.isComplete360)complete++;
        }
        const updatedSpace=project.spaces.find(item=>item.id===spaceId)!;
        for(let i=0;i<updatedSpace.nodes.length-1;i++){
          const from=updatedSpace.nodes[i],to=updatedSpace.nodes[i+1];
          if(!from.panoramaBlobKey||!to.panoramaBlobKey)continue;
          if(stationMode&&(!positions[i+1]?.overlap?.verified||positions[i+1]?.previousId!==positions[i]?.id))continue;
          const heading=positions[i+1]?.headingYaw??0;
          project=attachBidirectionalWalkEdge({project,sourceSpaceId:spaceId,sourceNodeId:from.id,targetSpaceId:spaceId,targetNodeId:to.id,sourceLabelFa:stationMode?positions[i].name:updatedSpace.name,targetLabelFa:stationMode?positions[i+1].name:updatedSpace.name,forwardYawDeg:heading});
        }
      }
      if(stationMode&&(complete!==source.rooms!.reduce((n,r)=>n+(r.positions||[]).length,0)||project.hotspots.length!==Math.max(0,complete-1)*2))throw new Error('ساخت همه پانوراماها یا اتصال‌ها موفق نبود؛ تصاویر خام محفوظ‌اند.');
      if(!ready||!project.spaces[0]?.nodes[0]?.panoramaBlobKey)throw new Error('برای ساخت تور، حداقل دو موقعیت در هر فضا با عکس‌های کامل لازم است. تصاویر خام قبلی محفوظ هستند.');
      for(const door of source.doors||[]){
        const sourceSceneId=roomSceneIds.get(door.sourceId)||door.sourceId,targetSceneId=roomSceneIds.get(door.targetId)||door.targetId;
        const a=project.spaces.find(space=>space.id===sourceSceneId),b=project.spaces.find(space=>space.id===targetSceneId);
        const sourceRoom=rooms.find(room=>room.id===door.sourceId);const sourceIndex=sourceRoom?.positions?.findIndex(p=>p.id===door.sourcePositionId)??0;const sourceNode=a?.nodes[Math.max(0,sourceIndex)];
        if(door.arrivalTime===undefined||door.yaw===null||door.pitch===null||!sourceNode?.panoramaBlobKey||!b?.nodes[0]?.panoramaBlobKey)continue;
        project=attachBidirectionalWalkEdge({project,sourceSpaceId:a.id,sourceNodeId:sourceNode.id,targetSpaceId:b.id,targetNodeId:b.nodes[0].id,sourceLabelFa:a.name,targetLabelFa:b.name,forwardYawDeg:door.yaw});
        project={...project,hotspots:project.hotspots.map(h=>h.sourceNodeId===sourceNode.id&&h.targetNodeId===b.nodes[0].id?{...h,yaw:door.yaw!,pitch:door.pitch!}:h)};
      }
      await visionDb.saveProject(project);
      await enqueue(m=>({...m,roomViewProjectId:project.id}));
      await onRoomViewsBuilt?.(project);
      setViewProject(project);setRoomViewOpen(true);setStatus(complete+' نقطه از '+ready+' نقطه با پوشش کامل ۳۶۰ ساخته شد.');
    }catch(err){setError(err instanceof Error?err.message:'ساخت تور ناموفق بود.');}finally{setBusy(false);}
  };
  useEffect(()=>{
    if(stage==='review'&&autoBuild&&!busy){setAutoBuild(false);void buildRoomViews();}
  },[stage,autoBuild,busy]);
  const openRoomViews=async()=>{
    const id=manifestRef.current?.roomViewProjectId;if(!id)return;
    try{const p=viewProject?.id===id?viewProject:await visionDb.getProject(id);if(!p)throw new Error('نمای ذخیره‌شده در حافظه یافت نشد.');setViewProject(p);setRoomViewOpen(true);}catch(e){setError(e instanceof Error?e.message:'باز کردن تور ناموفق بود.');}
  };
  const exportZip=async()=>{
    if(!manifest||busy)return;setBusy(true);setError('');
    try{
      const zip=new JSZip();zip.file('manifest.json',JSON.stringify(manifest,null,2));
      for(const room of manifest.rooms||[])for(const position of room.positions||[]){if(position.evidenceKey){const asset=await visionDb.getBlobAsset(position.evidenceKey);if(asset)zip.file('station-evidence/'+position.id+'.jpg',asset.blob);}}
      for(const door of manifest.doors||[]){const asset=await visionDb.getBlobAsset(door.anchorKey);if(asset)zip.file('doors/'+door.id+'.jpg',asset.blob);}
      for(let i=0;i<manifest.frames.length;i++){const asset=await visionDb.getBlobAsset(manifest.frames[i].key);if(asset)zip.file('frames/'+String(i+1).padStart(4,'0')+'.jpg',asset.blob);}
      const segments=new Map<string,{parts:Blob[];mime:string}>();for(const chunk of manifest.chunks){const asset=await visionDb.getBlobAsset(chunk.key);if(!asset)continue;const id=chunk.segment||'legacy';const group=segments.get(id)||{parts:[],mime:chunk.mime};group.parts.push(asset.blob);segments.set(id,group);}
      let segmentNumber=0;for(const group of segments.values())zip.file('video-'+(++segmentNumber)+'.'+(group.mime.includes('mp4')?'mp4':'webm'),new Blob(group.parts,{type:group.mime}));
      const blob=await zip.generateAsync({type:'blob',compression:'STORE'}),url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download='bamyzd-tour-'+manifest.id+'.zip';a.click();window.setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch{setError('ساخت بسته خروجی ناموفق بود.');}finally{setBusy(false);}
  };
  const frames=manifest?.frames||[];
  const openings=frames.reduce<number[]>((list,f,i)=>{if(f.doorway&&(!list.length||f.timestampMs-frames[list[list.length-1]].timestampMs>=4000))list.push(i);return list;},[]);
  const rooms=manifest?.rooms?.length?manifest.rooms:[ROOT_ROOM],currentRoom=rooms.find(r=>r.id===(manifest?.activeRoomId||ROOT_ROOM.id))||rooms[0];
  const activePositionId=manifest?.activePositionId||currentRoom.activePositionId||currentRoom.positions?.[0]?.id||currentRoom.id+'-position-1';
  const currentPosition=(currentRoom.positions||[]).find(position=>position.id===activePositionId);
  const roomFrames=frames.filter(f=>(f.roomId||ROOT_ROOM.id)===currentRoom.id&&(f.positionId||currentRoom.positions?.[0]?.id)===activePositionId&&!f.transition);
  const currentPhase=currentRoom.scanPhase||'walls';
  const guide=guideState(roomFrames,guideOrigins.current[positionKey(currentRoom.id,activePositionId)],{hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg},currentPhase,currentPosition?.orderIndex||0);
  const stationMode=manifest?.captureMode==='station-video';
  const allComplete=rooms.every(r=>r.scanPhase==='complete'&&(r.positions||[]).length>=(stationMode?1:2)&&(!stationMode||(r.positions||[]).every((p,i)=>i===0||p.overlap?.verified)))&&(manifest?.doors||[]).every(d=>d.arrivalTime!==undefined);
  const spatialReady=rooms.some(r=>(r.positions||[]).filter(p=>frames.filter(f=>(f.roomId||ROOT_ROOM.id)===r.id&&(f.positionId||r.positions?.[0]?.id)===p.id&&f.rotation).length>=4).length>=2);
  const direction=guide.next?(aim?guideInstruction(guide.next,aim.yaw,aim.pitch):'حسگر جهت گوشی را فعال کنید تا فلش راهنما نمایش داده شود.'):currentPhase==='walls'?'این نقطه کامل شد؛ دکمه «نقطه بعدی» را بزنید و در امتداد دیوار حرکت کنید.':currentPhase==='floor'?'کف این نقطه ثبت شد؛ فلش راهنما را دنبال کنید و به نقطه بعدی برگردید.':currentPhase==='ceiling'?'سقف این نقطه ثبت شد؛ به نقطه بعدی بروید.':'این اتاق کامل شد؛ دوربین را به سمت درِ اتاق خواب، آشپزخانه یا فضای بعدی بگیرید و روی خودِ درگاه بزنید؛ نوع اتاق را انتخاب کنید، از در عبور کنید و «رسیدم» را بزنید.';
  const phaseLabel=stationMode?(currentPhase==='walls'?'دور کامل دیوارها':currentPhase==='floor'?'کف همین ایستگاه':currentPhase==='ceiling'?'سقف همین ایستگاه':'ایستگاه تکمیل شد'):currentPhase==='walls'?'مرحله ۱ · دور تا دور دیوارها و گوشه‌ها':currentPhase==='floor'?'مرحله ۲ · کف از تمام موقعیت‌ها':currentPhase==='ceiling'?'مرحله ۳ · سقف از تمام موقعیت‌ها':'این اتاق کامل شد';
  const offset=aim?guideOffset(guide.next,aim.yaw,aim.pitch):{x:0,y:0};
  const aimX=offset.x,aimY=offset.y;
  const hit=Boolean(guide.next&&aim&&targetAligned(guide.next,aim.yaw,aim.pitch,aim.velocity));
  const confirmedDoors=(manifest?.doors||[]).filter(d=>d.arrivalTime!==undefined);
  const seek=(ms:number)=>{const v=playback.current;if(!v)return;try{v.currentTime=Number.isFinite(v.duration)?Math.min(v.duration,ms/1000):ms/1000;}catch{}};
  const go=(i:number)=>{const index=Math.min(frames.length-1,Math.max(0,i));if(index<0)return;transitionEndRef.current=null;setSelected(index);setSelectedRoom(frames[index].roomId||ROOT_ROOM.id);seek(frames[index].timestampMs);};
  const goRoom=(id:string)=>{const i=frames.findIndex(f=>(f.roomId||ROOT_ROOM.id)===id&&!f.transition);if(i>=0)go(i);setSelectedRoom(id);};
  const enterDoor=(d:Door)=>{if(d.arrivalTime===undefined)return;const v=playback.current;if(v&&videoUrl){transitionEndRef.current=d.arrivalTime;seek(d.time);void v.play().catch(()=>goRoom(d.targetId));setSelectedRoom(d.targetId);const i=frames.findIndex(f=>f.roomId===d.targetId&&!f.transition);if(i>=0)setSelected(i);}else goRoom(d.targetId);};
  if(roomViewOpen&&viewProject)return <Suspense fallback={<div className="fixed inset-0 z-[9995] bg-[#141416] text-white flex items-center justify-center">در حال آماده‌سازی تور...</div>}><Viewer project={viewProject} editable={false} onClose={()=>setRoomViewOpen(false)} fullscreenPortal/></Suspense>;
  return createPortal(<div dir="rtl" data-testid="one-take-tour-studio" className="fixed inset-0 z-[9995] text-white bg-[#101115] flex flex-col overflow-hidden">
    <header className={stage==='capture'?"absolute z-20 inset-x-0 top-0 flex items-center justify-between p-3 pt-[max(12px,env(safe-area-inset-top))] gap-3 bg-gradient-to-b from-black/80 to-transparent":"shrink-0 flex items-center justify-between p-4 border-b border-white/10 gap-4"}><div><h2 className="font-black text-lg">ثبت تور ملک</h2><p className="text-xs text-stone-300 truncate">{title}</p></div><button disabled={busy} onClick={()=>{if(stage==='capture'){void finish();}else onClose();}} className="p-3 rounded-full bg-white/10" aria-label="بستن"><X size={20}/></button></header>
    {stage==='loading'||stage==='start'?<main className="flex-1 flex flex-col items-center text-center p-5 gap-4 overflow-y-auto justify-safe-center">
      <div className="w-24 h-24 bg-[#ECB122]/15 border border-[#ECB122]/30 rounded-3xl flex items-center justify-center"><Camera size={42} className="text-[#ECB122]"/></div>
      <h3 className="text-2xl font-black">ثبت ایستگاهی ملک</h3>
      <p className="text-stone-300 leading-7 text-sm max-w-xs">از ورودی شروع کنید. دوربین روشن می‌ماند و مسیر را قدم‌به‌قدم نشان می‌دهد.</p>
      <div className="w-full max-w-sm text-right text-sm space-y-3">
        {['در ورودی بایستید و با چرخش بدن، نقاط زرد را ثبت کنید','در همان نقطه کف و سقف را ثبت کنید','به سمت مسیر بعد نگاه کنید و ایستگاه جدید اضافه کنید','در نقطه جدید بایستید؛ سیستم ارتباط تصویری را بررسی می‌کند'].map((instruction,i)=><div key={instruction} className="flex items-center gap-3 rounded-2xl bg-white/5 p-3"><span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#ECB122]/20 text-[#ECB122] font-black">{i+1}</span><b>{instruction}</b></div>)}
      </div>
      {error&&<p role="alert" className="text-red-300 text-sm">{error}</p>}
      <button disabled={busy||stage==='loading'} onClick={()=>void begin()} className="w-full max-w-sm py-4 rounded-2xl bg-[#ECB122] text-[#121216] font-black text-base flex items-center justify-center gap-2 disabled:opacity-50"><Play size={22}/>{busy?'آماده‌سازی...':'شروع فیلم‌برداری'}</button>
      <p className="text-xs text-stone-500">فیلم بدون صدا ضبط می‌شود؛ فریم‌های واضح از دوربین استخراج و روی همین دستگاه محفوظ می‌شوند.</p>
    </main>:stage==='capture'?<>
      <main className="absolute inset-0 min-h-0 bg-black">
          <video ref={video} muted playsInline autoPlay onClick={markDoor} className="h-full w-full object-cover cursor-crosshair" aria-label="دوربین ثبت تصاویر ملک؛ برای ثبت درگاه فضای بعدی پس از تکمیل فضا روی درب بزنید"/>
         <div className="pointer-events-none absolute inset-x-3 top-[max(76px,calc(env(safe-area-inset-top)+68px))] flex items-center justify-between gap-2 bg-black/45 backdrop-blur-md p-3 rounded-2xl"><div className="min-w-0"><span className="block font-bold text-sm truncate">{stationMode?(currentPosition?.orderIndex===0?'ایستگاه ۱ · ورودی':currentPosition?.name):currentRoom.name}</span><span className="block text-[11px] text-stone-200">{phaseLabel} · {currentPosition?.name||"نقطه شروع"} از {currentRoom.positions?.length||1}</span><div className="flex gap-1 mt-2" aria-label="پیشرفت مرحله">{(["walls","floor","ceiling"] as const).map((phase,i)=><span key={phase} className={"h-1 w-8 rounded-full "+(currentPhase==="complete"||i<=["walls","floor","ceiling"].indexOf(currentPhase)?"bg-[#ECB122]":"bg-white/25")}/>)}</div><div className="mt-2 flex gap-1.5 overflow-x-auto max-w-[72vw] pb-1" aria-label="فضاهای ثبت‌شده"><span className="text-[10px] text-stone-300 shrink-0 self-center">{stationMode?'ایستگاه‌ها:':'فضاها:'}</span>{stationMode?(currentRoom.positions||[]).map((p,i)=><span key={p.id} className={'shrink-0 rounded-full px-2 py-1 text-[10px] font-bold '+(p.id===activePositionId?'bg-[#ECB122] text-black':'bg-emerald-500/20 text-emerald-100')}>{i+1}</span>):rooms.map(room=><span key={room.id} className={"shrink-0 rounded-full px-2 py-1 text-[10px] font-bold border "+(room.id===currentRoom.id?"bg-[#ECB122] text-black border-[#ECB122]":room.scanPhase==="complete"?"bg-emerald-500/20 text-emerald-100 border-emerald-300/30":"bg-white/10 text-white/75 border-white/15")}>{room.scanPhase==="complete"?"✓ ":""}{room.name}</span>)}</div></div><span className="text-sm font-bold tabular-nums shrink-0"><span className="text-red-400">● REC</span> {formatTime(elapsed)}</span></div>
          {!movePending&&!pendingEntry&&guide.next&&<div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <div className={"relative w-24 h-24 rounded-full border-2 bg-black/10 "+(hit?"border-emerald-400":"border-white/65")}>
              <span className="absolute left-1/2 top-0 bottom-0 w-px bg-white/35 -translate-x-1/2"/>
              <span className="absolute top-1/2 left-0 right-0 h-px bg-white/35 -translate-y-1/2"/>
              <span className="absolute left-1/2 top-1/2 w-3 h-3 rounded-full border-2 border-white -translate-x-1/2 -translate-y-1/2"/>
              <span className={"absolute left-1/2 top-1/2 w-5 h-5 rounded-full border-2 border-white shadow-lg flex items-center justify-center text-black font-black "+(hit?"bg-emerald-400":"bg-[#ECB122]")} style={{transform:"translate(calc(-50% + "+aimX+"px),calc(-50% + "+aimY+"px))"}}>•</span>
            </div>
            <div className="text-center text-[11px] font-bold text-white bg-black/55 rounded-full px-3 py-1 mt-2">نقطه زرد را به مرکز نزدیک کنید</div>
          </div>}
          <div className="pointer-events-none absolute inset-x-3 bottom-[max(94px,calc(env(safe-area-inset-bottom)+76px))] rounded-2xl bg-black/65 backdrop-blur-md p-3 text-center">
            {movePending||pendingEntry?<div className="space-y-2"><Footprints className="mx-auto text-[#ECB122]" size={28}/><div className="font-bold">{pendingEntry?"از درگاه عبور کنید و در فضای بعد بایستید.":movePending}</div><p className="text-xs text-stone-300">ضبط ویدیو ادامه دارد؛ فریم‌های ایستگاه هنوز ثبت نمی‌شوند.</p>{status!==movePending&&<p role="status" className="text-xs text-[#ECB122]">{status}</p>}</div>:<><div className="flex items-center justify-center gap-3">
              <span className="text-4xl font-black text-[#ECB122]">{!aim?"◎":hit?"✓":Math.abs((guide.next?.pitch??0)-aim.pitch)>(guide.next?.pitchTolerance??0)?((guide.next?.pitch??0)>aim.pitch?"↑":"↓"):(wrap180((guide.next?.yaw??aim.yaw)-aim.yaw)>0?"→":"←")}</span>
              <div className="text-right"><div className="text-sm font-black">{stationMode&&!guide.next?(currentPhase==='complete'?'ایستگاه کامل شد': 'این مرحله کامل شد'):direction}</div><div className="text-xs text-stone-200 mt-1">{guide.count} از {guide.total} جهت ثبت شده</div><div className="text-[11px] text-[#ECB122] font-bold mt-1">{phaseLabel}</div></div>
            </div>
            <div className="h-1.5 rounded-full bg-white/20 mt-2 overflow-hidden"><div className="h-full bg-[#ECB122]" style={{width:(guide.total?guide.count/guide.total*100:0)+"%"}}/></div>
            <p className="text-xs text-stone-200 mt-2">{stationMode&&!guide.next?(currentPhase==='complete'?'به سمت مسیر بعدی نگاه کنید، سپس ایستگاه جدید اضافه کنید.':'در همین ایستگاه بمانید و مرحله بعد را شروع کنید.'):guide.next?(hit?"جهت درست است؛ گوشی را ثابت نگه دارید تا تصویر واضح خودکار ذخیره شود.":!aim?"اجازه حسگر جهت را فعال کنید تا فلش راهنما کار کند.":"فلش و نقطه زرد را دنبال کنید؛ وقتی وسط حلقه سبز شد، گوشی را ثابت نگه دارید."):currentPhase==='walls'?"این نقطه کامل شد؛ دکمه نقطه بعدی را بزنید و در امتداد دیوار حرکت کنید.":currentPhase==='floor'?"این نقطه کف کامل شد؛ به نقطه بعدی کف بروید.":currentPhase==='ceiling'?"این نقطه سقف کامل شد؛ به نقطه بعدی سقف بروید.":"اتاق تمام شد؟ روی درِ اتاق بعدی در تصویر بزنید، نوع اتاق را انتخاب کنید، از در عبور کنید و «رسیدم» را بزنید."}</p><p role="status" className="text-xs mt-1 text-[#ECB122]">{status}</p></>}
            {error&&<p className="text-xs text-red-200 mt-1">{error}</p>}
          </div>
        {doorDraft&&<div className="absolute inset-0 z-30 bg-[#101115]/95 flex flex-col justify-center p-4 gap-3 overflow-y-auto">
          <div className="flex items-center justify-between"><h3 className="font-black text-lg">این درب به کجا می‌رود؟</h3><button disabled={doorSaving} onClick={discardDoor} className="p-3 bg-white/10 rounded-full" aria-label="لغو"><X size={20}/></button></div>
          <div className="relative max-w-[360px] w-full mx-auto"><img src={doorDraft.url} alt="درگاه انتخاب‌شده" className="w-full rounded-xl block max-h-[28vh] object-contain"/><span className="absolute -translate-x-1/2 -translate-y-1/2 bg-[#ECB122] w-9 h-9 rounded-full text-black flex items-center justify-center font-black" style={{left:(doorDraft.x*100)+'%',top:(doorDraft.y*100)+'%'}}>+</span></div>
          <div className="grid grid-cols-2 gap-2">{ROOM_CHOICES.map(room=><button type="button" key={room.preset} onClick={()=>{setTargetPreset(room.preset);setTargetRoomId(null);}} className={'p-3 rounded-xl text-sm font-bold '+(!targetRoomId&&targetPreset===room.preset?'bg-[#ECB122] text-black':'bg-white/10')}>{room.name}</button>)}</div>
          {rooms.filter(r=>r.id!==doorDraft.sourceId).length>0&&<div className="space-y-1"><p className="text-xs text-stone-400">اتصال به فضای ثبت‌شده</p><div className="flex gap-2 overflow-x-auto">{rooms.filter(r=>r.id!==doorDraft.sourceId).map(r=><button key={r.id} onClick={()=>setTargetRoomId(r.id)} className={'shrink-0 p-3 rounded-xl text-xs '+(targetRoomId===r.id?'bg-[#ECB122] text-black':'bg-white/10')}>{r.name}</button>)}</div></div>}
          <button onClick={()=>void createDoor()} disabled={doorSaving} className="w-full rounded-xl bg-[#ECB122] text-black font-black p-4">{doorSaving?'در حال ثبت...':'ورود به فضای بعد'}</button>
        </div>}
      </main>
      <footer className={stage==='capture'?"absolute z-20 inset-x-0 bottom-0 p-3 pb-[max(14px,env(safe-area-inset-bottom))] space-y-2 bg-gradient-to-t from-black/95 via-black/70 to-transparent":"p-4 space-y-3 pb-[max(16px,env(safe-area-inset-bottom))]"}>
         <div className="flex items-center gap-2">
            {stationMode&&movePending&&currentPosition?.previousId&&!currentPosition.overlap?.verified&&!checkingArrival&&<button onClick={()=>void cancelStation()} className="shrink-0 rounded-2xl bg-white/15 px-3 min-h-[54px] text-xs font-bold">لغو ایستگاه</button>}{pendingEntry?<button onClick={()=>void arrive()} className="flex-1 min-h-[54px] rounded-2xl bg-[#ECB122] text-black font-black">رسیدم</button>:movePending?<button disabled={checkingArrival} onClick={()=>void confirmPosition()} className="flex-1 min-h-[54px] rounded-2xl bg-[#ECB122] text-black font-black">{checkingArrival?'بررسی ارتباط...':stationMode&&currentPosition?.previousId&&!currentPosition.overlap?.verified?'بررسی ارتباط و شروع ثبت':'آماده‌ام · ثبت این نقطه'}</button>:guide.next?<div className="flex-1 min-h-[54px] rounded-2xl bg-white/10 border border-white/15 px-3 flex items-center justify-center gap-2 text-center"><span className="w-2.5 h-2.5 rounded-full bg-[#ECB122] animate-pulse"/><span className="font-bold text-sm">{savedFlash?"فریم واضح ذخیره شد":"فیلم‌برداری فعال است"}</span></div>:stationMode?<button type="button" disabled={busy||!recording||checkingArrival||!!moveRef.current} onClick={()=>void(currentPhase==='complete'?addStation():advanceStation())} className="flex-1 min-h-[54px] rounded-2xl bg-[#ECB122] text-black font-black">{currentPhase==='walls'?'ثبت کف همین ایستگاه':currentPhase==='floor'?'ثبت سقف همین ایستگاه':currentPhase==='ceiling'?'تکمیل ایستگاه':'افزودن ایستگاه بعدی'}</button>:currentPhase==='walls'?<div className="flex-1 grid grid-cols-2 gap-2"><button type="button" disabled={busy||!recording||(currentRoom.positions||[]).length>=8} onClick={()=>void addNextPosition()} className="min-h-[54px] rounded-2xl bg-white/15 border border-white/20 text-white font-bold text-xs disabled:opacity-40">نقطه بعدی در امتداد دیوار</button><button type="button" disabled={busy||!recording||(currentRoom.positions||[]).length<2} onClick={()=>void finishWallPass()} className="min-h-[54px] rounded-2xl bg-[#ECB122] text-black font-black text-xs disabled:opacity-40">پایان دیوارها · شروع کف</button></div>:currentPhase==='floor'||currentPhase==='ceiling'?<button type="button" disabled={busy||!recording} onClick={()=>void advanceFloorOrCeiling()} className="flex-1 min-h-[54px] rounded-2xl bg-[#ECB122] text-black font-black">{currentPhase==='floor'?((currentRoom.positions||[]).findIndex(p=>p.id===activePositionId)<(currentRoom.positions||[]).length-1?'نقطه بعدی کف':'پایان کف · شروع سقف'):((currentRoom.positions||[]).findIndex(p=>p.id===activePositionId)<(currentRoom.positions||[]).length-1?'نقطه بعدی سقف':'پایان این فضا')}</button>:<div className="flex-1 min-h-[54px] rounded-2xl bg-white/10 border border-white/15 px-3 flex items-center justify-center text-center text-sm font-bold">فضا کامل شد؛ برای ادامه روی درگاه اتاق بعدی بزنید</div>}
           <button type="button" disabled={busy||doorSaving||checkingArrival} onClick={()=>void finish(allComplete)} className="shrink-0 min-h-[54px] px-3 rounded-2xl bg-white/15 border border-white/20 text-white font-bold text-xs"><Square size={18} className="inline ml-2"/> {allComplete?"اتمام و ساخت تور":"ذخیره و توقف"}</button>
         </div>
      </footer>
    </>:<main className="flex-1 overflow-y-auto p-4 space-y-4 max-w-3xl w-full mx-auto">
      <div className="rounded-2xl border border-white/10 p-4 bg-white/5"><div className="flex items-center gap-2 text-green-300 font-bold"><CheckCircle2 size={20}/> {stationMode?(rooms[0].positions||[]).length+' ایستگاه':rooms.length+' فضا'} · {frames.length} تصویر ذخیره‌شده</div><p className="text-xs leading-6 text-stone-300 mt-1">{status} {manifest?.stopped?'':'پیش‌نویس هنوز نهایی نشده است؛ تصاویر ثبت‌شده محفوظ هستند.'}</p>{error&&<p role="alert" className="text-red-300 text-xs mt-1">{error}</p>}</div>
      <div className="flex gap-2"><button onClick={()=>setMode('route')} className={'flex-1 p-3 rounded-xl font-bold text-sm '+(mode==='route'?'bg-[#ECB122] text-black':'bg-white/10')}>عکس‌های ثبت‌شده</button><button disabled={!manifest?.cloud} onClick={()=>setMode('cloud')} className={'flex-1 p-3 rounded-xl font-bold text-sm disabled:opacity-40 '+(mode==='cloud'?'bg-[#ECB122] text-black':'bg-white/10')}>ابرنقاط سه‌بعدی</button></div>
      {mode==='cloud'&&manifest?.cloud?<div className="space-y-3"><CloudView cloud={manifest.cloud}/><div className="grid grid-cols-2 gap-2"><button disabled={splatPreparing} onClick={()=>void openSplatPreview()} className="rounded-xl bg-[#ECB122] text-black font-black p-3 text-xs disabled:opacity-50">{splatPreparing?'در حال آماده‌سازی...':'نمایشگر سه‌بعدی تعاملی'}</button><button onClick={downloadSpatialPly} className="rounded-xl bg-white/10 border border-white/15 p-3 text-xs font-bold">دانلود مدل PLY</button></div><p className="text-[11px] text-stone-400 leading-5">فایل PLY برای نمایش و بررسی ابرنقاط رنگی ساخته می‌شود. این فایل مش بسته، مدل معماری دقیق یا خروجی واقعی Gaussian Splatting آموزش‌دیده نیست.</p></div>:<>
        {videoUrl?<video ref={playback} src={videoUrl} controls playsInline onTimeUpdate={()=>{const v=playback.current,end=transitionEndRef.current;if(v&&end!==null&&v.currentTime*1000>=end){v.pause();transitionEndRef.current=null;}}} className="w-full rounded-2xl bg-black max-h-[45vh]"/>:previewUrl?<img src={previewUrl} className="w-full rounded-2xl max-h-[45vh] object-contain bg-black" alt="فریم واقعی مسیر"/>:<p className="text-sm text-stone-400">هنوز فریمی ثبت نشده است.</p>}
        {frames.length>0&&<div className="flex items-center gap-3"><button onClick={()=>go(selected-1)} disabled={selected<=0} className="p-3 rounded-xl bg-white/10 disabled:opacity-30"><ArrowRight size={20}/></button><input aria-label="انتخاب نقطه مسیر" className="flex-1 accent-[#ECB122]" type="range" min={0} max={Math.max(0,frames.length-1)} value={selected} onChange={e=>go(Number(e.target.value))}/><button disabled={selected>=frames.length-1} onClick={()=>go(selected+1)} className="p-3 rounded-xl bg-white/10 disabled:opacity-30"><ArrowLeft size={20}/></button></div>}
        {frames.length>0&&<div className="text-center text-xs text-stone-400">فریم {selected+1} از {frames.length} · {formatTime(frames[selected]?.timestampMs||0)}</div>}
        {stationMode&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">ایستگاه‌های ثبت‌شده</h3><div className="flex gap-2 overflow-x-auto">{(rooms[0].positions||[]).map((p,i)=><button key={p.id} onClick={()=>{const index=frames.findIndex(f=>f.positionId===p.id);if(index>=0)go(index);}} className="shrink-0 rounded-xl bg-white/10 p-3 text-xs">{i===0?'ورودی':p.name} {i===0||p.overlap?.verified?'✓':'در انتظار اتصال'}</button>)}</div></div>}{!stationMode&&rooms.length>0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">فضاهای ملک</h3><div className="flex gap-2 overflow-x-auto">{rooms.map(r=><button onClick={()=>goRoom(r.id)} key={r.id} className={'shrink-0 p-3 rounded-xl text-xs font-bold '+(selectedRoom===r.id?'bg-[#ECB122] text-black':'bg-white/10')}>{r.name}</button>)}</div></div>}
        {confirmedDoors.length>0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">روی درب بزنید و وارد فضای بعد شوید</h3><div className="flex gap-2 overflow-x-auto">{confirmedDoors.filter(d=>d.sourceId===selectedRoom).map(d=><DoorThumbnail key={d.id} door={d} label={rooms.find(r=>r.id===d.targetId)?.name||'فضای بعد'} onEnter={()=>enterDoor(d)}/>)}{confirmedDoors.filter(d=>d.targetId===selectedRoom).map(d=><button key={d.id+'-back'} className="shrink-0 px-4 rounded-xl bg-white/10 text-xs" onClick={()=>goRoom(d.sourceId)}>بازگشت به {rooms.find(r=>r.id===d.sourceId)?.name}</button>)}</div></div>}
        {openings.length>0&&confirmedDoors.length===0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">درگاه‌های احتمالی در مسیر</h3><div className="flex gap-2 overflow-x-auto">{openings.map((i,n)=><button key={frames[i].key} onClick={()=>go(i)} className="shrink-0 rounded-xl bg-white/10 px-4 py-3 text-xs">درگاه {n+1} · {formatTime(frames[i].timestampMs)}</button>)}</div><p className="text-xs text-stone-400">پیشنهاد تصویری است؛ برای بررسی هر درگاه روی آن بزنید.</p></div>}
      </>}
      {Boolean(manifest?.captureMode)&&!allComplete&&<div className="rounded-2xl p-4 border border-amber-400/40 text-amber-100 text-sm space-y-2"><p>ثبت هنوز کامل نیست. عکس‌های گرفته‌شده محفوظ هستند.</p>{Object.keys(guideOrigins.current).length>0&&<button disabled={busy} onClick={()=>void begin(true)} className="w-full rounded-xl bg-[#ECB122] text-black font-black p-3">ادامه ثبت همین برداشت</button>}</div>}
      <button disabled={busy||frames.length<3||(Boolean(manifest?.captureMode)&&!allComplete)} onClick={()=>void buildRoomViews()} className="w-full py-4 rounded-2xl bg-[#ECB122] text-black font-black disabled:opacity-40">{busy?'در حال پردازش...':'ساخت تور ۳۶۰ ایستگاهی'}</button>
      {manifest?.roomViewProjectId&&<button disabled={busy} onClick={()=>void openRoomViews()} className="w-full p-3 rounded-xl bg-green-800 font-bold">بازدید از تور ذخیره‌شده</button>}
      {spatialReady&&<button disabled={busy} onClick={()=>void buildSpatial()} className="w-full p-3 rounded-xl border border-white/15 text-sm font-bold disabled:opacity-40">آزمایش بازسازی ابرنقاط سه‌بعدی</button>}
      <p className="text-xs text-stone-400 leading-6">خروجی فعلی تور تصویری ۳۶۰ متصل است، نه مدل حجمی سه‌بعدی. تصاویر خام برای بازسازی بعدی محفوظ می‌مانند.</p>
      <button disabled={busy||!frames.length} onClick={()=>void exportZip()} className="w-full rounded-xl bg-white/10 p-3 flex items-center justify-center gap-2 text-sm"><Download size={18}/> دانلود فیلم، فریم‌ها و داده‌ها</button>
      <button disabled={busy} onClick={()=>{if(window.confirm('برداشت جدید آغاز شود؟ فایل‌های برداشت قبلی حذف نمی‌شوند.'))void begin();}} className="w-full p-3 rounded-xl border border-white/15 text-sm flex items-center justify-center gap-2"><Film size={18}/> ثبت جدید</button>
    </main>}
    {splatPreviewOpen&&splatPreviewBuffer&&<div className="fixed inset-0 z-[10020] bg-[#141416] flex flex-col" dir="rtl">
      <header className="shrink-0 min-h-[58px] px-4 py-2 border-b border-white/10 flex items-center justify-between gap-3">
        <div><div className="font-black text-sm">نمایش سه‌بعدی ابرنقاط</div><div className="text-[10px] text-stone-400">مقیاس نسبی · بدون سطح بسته یا اندازه‌گیری متریک</div></div>
        <button type="button" onClick={()=>setSplatPreviewOpen(false)} className="shrink-0 rounded-xl bg-white/10 px-4 py-2 text-sm font-bold">بازگشت</button>
      </header>
      <div className="flex-1 min-h-0">
        <Suspense fallback={<div className="h-full flex items-center justify-center text-sm text-stone-300">در حال بارگذاری نمایشگر سه‌بعدی...</div>}>
          <GaussianSplatViewer localModelBuffer={splatPreviewBuffer} localModelFormat="ply" propertyTitle={title} onFallbackPanorama={()=>setSplatPreviewOpen(false)}/>
        </Suspense>
      </div>
    </div>}
  </div>,document.body);
}
