import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Camera, CheckCircle2, ChevronDown, ChevronUp, Download, Film, Footprints, Play, Square, X } from 'lucide-react';
import JSZip from 'jszip';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { visionDb, createDefaultVisionProject, createSpaceWithDefaultNode } from '../storage/indexedDbStore';
import { attachBidirectionalWalkEdge, findNearestDirectionForPose } from '../cv/navigationGraph';
import { runPanoramaStitchJob, type RunningStitchJob } from '../workers/stitchClient';
import type { BlobAssetRecord, VisionProject, VisionSpacePreset, VisionFrameRecord, VisionFrameMetrics } from '../types';
import { analyzeFrameQuality, dHashHammingDistance } from '../cv/featureVision';
import { angularDistanceSphericalDeg,w3cOrientationToCameraPose, type Mat3 } from '../cv/captureMath';
import { calibrateCameraFov, classifyCameraLens } from '../capabilities';
import { imagePoint, doorDirection } from '../cv/doorCaptureMath';
import { findOpeningCandidate, selectSpatialPreviewFrames, type LocalCloud, type SpatialFrame } from '../cv/localSpatialPreview';

type Chunk = { key:string; mime:string };
type Room = {id:string;name:string;preset:VisionSpacePreset;enteredAt:number};
type Door = {id:string;sourceId:string;targetId:string;anchorKey:string;time:number;arrivalTime?:number;x:number;y:number;yaw:number|null;pitch:number|null};
type DoorDraft = {blob:Blob;url:string;x:number;y:number;time:number;sourceId:string;yaw:number|null;pitch:number|null};
type RoomFrame = SpatialFrame & {roomId?:string;transition?:boolean;roll?:number;metrics?:VisionFrameMetrics};
type Manifest = { version:1; id:string; projectId:string; startedAt:string; frames:RoomFrame[]; chunks:Chunk[]; mime:string; stopped:boolean; durationMs:number; cloud?:LocalCloud|null;rooms?:Room[];doors?:Door[];activeRoomId?:string;roomViewProjectId?:string };
const Viewer=lazy(()=>import('./VisionTourViewer').then(m=>({default:m.VisionTourViewer})));
const ROOM_CHOICES: Array<{preset:VisionSpacePreset;name:string}> = [{preset:'living_room',name:'پذیرایی'},{preset:'bedroom',name:'اتاق خواب'},{preset:'kitchen',name:'آشپزخانه'},{preset:'bathroom',name:'سرویس بهداشتی'},{preset:'hallway',name:'راهرو'},{preset:'balcony',name:'بالکن'},{preset:'parking',name:'پارکینگ'},{preset:'other_space',name:'فضای دیگر'}];
const ROOT_ROOM:Room={id:'entry',name:'ورودی ملک',preset:'front_door',enteredAt:0};
function normalizeDraft(m:Manifest):Manifest{return {...m,rooms:m.rooms?.length?m.rooms:[ROOT_ROOM],doors:m.doors||[],activeRoomId:m.activeRoomId||ROOT_ROOM.id};}
type Props={projectId:string; title:string; onClose:()=>void;onLocalDraftSaved?:(info:{rooms:number;frames:number})=>void};
const now=()=>new Date().toISOString();
const manifestKey=(id:string)=>'one-take:'+id+':manifest';
const pointerKey=(id:string)=>'one-take:'+id+':latest';
const textBlob=(value:unknown)=>new Blob([JSON.stringify(value)],{type:'application/json'});
const jpeg=(canvas:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('ذخیره فریم ممکن نشد.')),'image/jpeg',0.84));
const sec=(ms:number)=>Math.floor(ms/1000);
const signedAngle=(angle:number)=>((angle+180)%360+360)%360-180;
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
function CloudView({cloud,rooms}:{cloud:LocalCloud;rooms?:Room[]}){
  const hostRef=useRef<HTMLDivElement>(null);
  const [selectedRoom,setSelectedRoom]=useState(cloud.roomClouds?.[0]?.roomId||'');
  const roomClouds=cloud.roomClouds||[];
  const activeRoom=roomClouds.find(room=>room.roomId===selectedRoom)||roomClouds[0];
  const points=activeRoom?.points||cloud.points;

  useEffect(()=>{
    if(!roomClouds.some(room=>room.roomId===selectedRoom))setSelectedRoom(roomClouds[0]?.roomId||'');
  },[roomClouds,selectedRoom]);

  useEffect(()=>{
    const host=hostRef.current;
    if(!host||!points.length)return;
    let disposed=false;
    let frame=0;
    const scene=new THREE.Scene();
    scene.background=new THREE.Color('#111318');
    const camera=new THREE.PerspectiveCamera(55,1,0.001,1000);
    const renderer=new THREE.WebGLRenderer({antialias:false,alpha:false,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.5));
    renderer.setClearColor('#111318',1);
    renderer.domElement.className='block h-full w-full touch-none';
    renderer.domElement.setAttribute('aria-label','نمای سه‌بعدی ابرنقاط بازسازی‌شده؛ برای چرخش و بزرگ‌نمایی لمس کنید');
    host.replaceChildren(renderer.domElement);

    const center=new THREE.Vector3();
    for(const p of points)center.add(new THREE.Vector3(p.x,p.y,p.z));
    center.multiplyScalar(1/points.length);
    let radius=0;
    for(const p of points)radius=Math.max(radius,new THREE.Vector3(p.x,p.y,p.z).distanceTo(center));
    radius=Math.max(radius,0.01);
    const positions=new Float32Array(points.length*3);
    const colors=new Float32Array(points.length*3);
    for(let i=0;i<points.length;i++){
      const p=points[i],v=i*3;
      positions[v]=(p.x-center.x)/radius;
      positions[v+1]=(p.y-center.y)/radius;
      positions[v+2]=(p.z-center.z)/radius;
      const match=p.color.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);
      colors[v]=match?Number(match[1])/255:0.82;
      colors[v+1]=match?Number(match[2])/255:0.84;
      colors[v+2]=match?Number(match[3])/255:0.88;
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
    geometry.computeBoundingSphere();
    const material=new THREE.PointsMaterial({size:0.012,vertexColors:true,sizeAttenuation:true,transparent:false});
    const cloudObject=new THREE.Points(geometry,material);
    scene.add(cloudObject);

    const grid=new THREE.GridHelper(2.4,12,0x59616d,0x303640);
    grid.position.y=-0.72;
    scene.add(grid);
    scene.add(new THREE.HemisphereLight(0xffffff,0x38404a,1.2));
    camera.position.set(1.7,1.25,2.1);
    camera.lookAt(0,0,0);
    const controls=new OrbitControls(camera,renderer.domElement);
    controls.enableDamping=true;
    controls.dampingFactor=0.075;
    controls.enablePan=true;
    controls.minDistance=0.45;
    controls.maxDistance=8;
    controls.target.set(0,0,0);
    controls.update();

    const resize=()=>{
      if(disposed)return;
      const width=Math.max(1,host.clientWidth),height=Math.max(260,host.clientHeight);
      renderer.setSize(width,height,false);
      camera.aspect=width/height;
      camera.updateProjectionMatrix();
    };
    const observer=new ResizeObserver(resize);
    observer.observe(host);
    resize();
    const tick=()=>{
      if(disposed)return;
      controls.update();
      renderer.render(scene,camera);
      frame=window.requestAnimationFrame(tick);
    };
    tick();
    return ()=>{
      disposed=true;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      scene.clear();
    };
  },[points]);

  return <div className="space-y-2">
    {roomClouds.length>1&&<label className="block text-xs text-stone-300">نمای سه‌بعدی هر اتاق
      <select value={activeRoom?.roomId||''} onChange={e=>setSelectedRoom(e.target.value)} className="mt-1 w-full rounded-xl bg-[#202329] border border-white/15 p-3 text-white">
        {roomClouds.map(room=><option key={room.roomId} value={room.roomId}>{rooms?.find(item=>item.id===room.roomId)?.name||room.roomId} · {room.points.length.toLocaleString('fa-IR')} نقطه</option>)}
      </select>
    </label>}
    <div ref={hostRef} className="h-[min(62vh,520px)] min-h-[300px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#111318]"/>
    <p className="text-xs text-stone-400">این نمایشگر ابرنقاط را در فضای سه‌بعدی واقعی WebGL نمایش می‌دهد؛ با یک انگشت بچرخانید و با دو انگشت بزرگ‌نمایی کنید. مقیاس فعلاً نسبی است و این مدل هنوز سطح پیوسته یا اندازه‌گیری متریک نیست.</p>
    {activeRoom&&<p className="text-[11px] text-stone-500">{activeRoom.pairCount} جفت فریم ادغام‌شده · {activeRoom.inliers.toLocaleString('fa-IR')} نقطه بازسازی‌شده</p>}
  </div>;
}
export function OneTakeTourStudio({projectId,title,onClose,onLocalDraftSaved}:Props){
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
  const [capturedTargets,setCapturedTargets]=useState<string[]>([]);
  const [guidePose,setGuidePose]=useState({yaw:0,pitch:0});
  const guideOrigin=useRef<number|null>(null);
  const arrivingRef=useRef(false);
  const capturedTargetsRef=useRef<Set<string>>(new Set());
  const targetNames=['جلو','راست جلو','راست','راست عقب','پشت','چپ عقب','چپ','چپ جلو'];
  const [mode,setMode]=useState<'route'|'cloud'>('route');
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
            const restored=normalizeDraft(m);activeRoomRef.current=restored.activeRoomId!;publish(restored);setSelectedRoom(restored.rooms![0].id);onLocalDraftSaved?.({rooms:restored.rooms!.length,frames:restored.frames.length});setStage('review');setStatus(m.stopped?'اسکن ذخیره‌شده آماده است.':'اسکن ناتمام بازیابی شد؛ فریم‌های ثبت‌شده حفظ شده‌اند.');return;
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
      if(mounted.current){setPoseAvailable(true);if(running.current){if(guideOrigin.current===null)guideOrigin.current=p.yawDeg;const yaw=Math.round(signedAngle(p.yawDeg-guideOrigin.current)/3)*3,pitch=Math.round(p.pitchDeg/3)*3;setGuidePose(old=>old.yaw===yaw&&old.pitch===pitch?old:{yaw,pitch});}setScanDir(p.pitchDeg>40?'ceiling':p.pitchDeg< -40?'floor':'middle');}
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
      stream.current=cam;storageFailed.current=false;lastHash.current='';lastPose.current=null;lastCaptured.current=0;guideOrigin.current=null;arrivingRef.current=false;setGuidePose({yaw:0,pitch:0});capturedTargetsRef.current=new Set();setCapturedTargets([]);
      const track=cam.getVideoTracks()[0],settings=track.getSettings();
      const cal=calibrateCameraFov({lens:classifyCameraLens({deviceId:track.id,label:track.label},0),frameWidth:Number(settings.width)||1280,frameHeight:Number(settings.height)||720,persist:false});
      lens.current={hfovDeg:cal.hfovDeg,vfovDeg:cal.vfovDeg};
      let rec:MediaRecorder|null=null;
      if(typeof MediaRecorder!=='undefined'){
        try{const mime=['video/webm;codecs=vp8','video/mp4','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));rec=new MediaRecorder(cam,{...(mime?{mimeType:mime}:{}),videoBitsPerSecond:1800000});}catch{/* still take frames */}
      }
      const m:Manifest={version:1,id:freshId(),projectId,startedAt:now(),frames:[],chunks:[],mime:rec?.mimeType||'',stopped:false,durationMs:0,rooms:[ROOT_ROOM],doors:[],activeRoomId:ROOT_ROOM.id};
      activeRoomRef.current=ROOT_ROOM.id;pendingRef.current=null;setPendingEntry(null);setSelectedRoom(ROOT_ROOM.id);setViewProject(null);setRoomViewOpen(false);
      await visionDb.saveBlobAssets([record(projectId,manifestKey(m.id),textBlob(m)),record(projectId,pointerKey(projectId),textBlob({id:m.id}))]);
      publish(m);setSelected(0);setElapsed(0);setMode('route');setStage('capture');
      elapsedStart.current=performance.now();running.current=true;setRecording(true);setStatus('در نقطه شروع بایستید؛ گوشی را آرام در همان نقطه بچرخانید.');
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
  const discardDoor=()=>{if(doorDraft)URL.revokeObjectURL(doorDraft.url);setDoorDraft(null);doorBusyRef.current=false;};
  const markDoor=async(e:MouseEvent<HTMLVideoElement>)=>{
    if(!running.current||pendingRef.current||doorBusyRef.current||!video.current||video.current.readyState<2)return;
    const v=video.current,rect=v.getBoundingClientRect();
    const displayScale=Math.max(rect.width/v.videoWidth,rect.height/v.videoHeight),width=v.videoWidth*displayScale,height=v.videoHeight*displayScale;
    const point=imagePoint(e.clientX,e.clientY,{left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-height)/2,width,height},v.videoWidth,v.videoHeight);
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
      setDoorDraft({blob,url:URL.createObjectURL(blob),x,y,time:Math.round(performance.now()-elapsedStart.current),sourceId:activeRoomRef.current,yaw:heading?.yaw??null,pitch:heading?.pitch??null});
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
      const room:Room=existing||{id:roomId,name:choice.name+(same?' '+(same+1):''),preset:choice.preset,enteredAt:doorDraft.time};
      const door:Door={id,sourceId:doorDraft.sourceId,targetId:roomId,anchorKey,time:doorDraft.time,x:doorDraft.x,y:doorDraft.y,yaw:doorDraft.yaw,pitch:doorDraft.pitch};
      await enqueue(old=>({...old,rooms:existing?(old.rooms||[ROOT_ROOM]):[...(old.rooms||[ROOT_ROOM]),room],doors:[...(old.doors||[]),door]}),record(projectId,anchorKey,doorDraft.blob));
      pendingRef.current=door;setPendingEntry(door);entryMotionRef.current={seen:false,stillAt:0,last:null};
      discardDoor();setStatus('به فضای جدید بروید؛ پس از رسیدن چند لحظه مکث کنید.');
    }catch(err){setError(err instanceof Error?err.message:'درگاه ذخیره نشد.');}finally{setDoorSaving(false);}
  };
  const arrive=async()=>{
    const door=pendingRef.current;
    if(!door||storageFailed.current||arrivingRef.current)return;
    arrivingRef.current=true;
    const time=Math.round(performance.now()-elapsedStart.current);
    try{
      await enqueue(old=>({...old,activeRoomId:door.targetId,rooms:(old.rooms||[]).map(r=>r.id===door.targetId&&r.enteredAt===door.time?{...r,enteredAt:time}:r),doors:(old.doors||[]).map(d=>d.id===door.id?{...d,arrivalTime:time}:d)}));
      activeRoomRef.current=door.targetId;pendingRef.current=null;setPendingEntry(null);lastHash.current='';lastPose.current=null;
      guideOrigin.current=null;setGuidePose({yaw:0,pitch:0});capturedTargetsRef.current=new Set();setCapturedTargets([]);
      setStatus('فضای جدید ثبت شد؛ در مرکز اتاق بایستید، گوشی را در همان نقطه آرام ۳۶۰ درجه بچرخانید و سپس کف و سقف را بگیرید.');
    }catch(err){pendingRef.current=door;setError(err instanceof Error?err.message:'ثبت مقصد ناموفق بود.');}finally{arrivingRef.current=false;}
  };
  const arriveRef=useRef(arrive);arriveRef.current=arrive;
  useEffect(()=>{
    if(stage!=='capture'||!pendingEntry)return;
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
      const final=manifestRef.current;if(final)onLocalDraftSaved?.({rooms:final.rooms?.length||1,frames:final.frames.length});
      setStatus(storageFailed.current?'فریم‌های ذخیره‌شده بازیابی می‌شوند.':'اسکن روی همین دستگاه ذخیره شد.');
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
      if((manifestRef.current?.frames.length||0)>=480||time>12*60*1000){running.current=false;setStatus('حد ثبت این برداشت رسید؛ در حال ذخیره...');void finishRef.current();return;}
      const run=async()=>{
        const v=video.current;if(!v||!running.current)return;
        const currentPose=pose.current&&nowMs-pose.current.time<1800?pose.current:null;
        if(currentPose&&currentPose.velocity>55){setStatus('آرام‌تر بچرخانید تا تصویر تار نشود.');return;}
        const roomId=activeRoomRef.current,transition=Boolean(pendingRef.current||doorBusyRef.current||arrivingRef.current),targetSet=capturedTargetsRef.current;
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
        if(currentPose&&guideOrigin.current===null&&!transition)guideOrigin.current=currentPose.yaw;
        const localYaw=currentPose?signedAngle(currentPose.yaw-(guideOrigin.current??currentPose.yaw)):0;
        const sector=(Math.round(localYaw/45)+8)%8;
        const directionKey=!transition&&currentPose?(currentPose.pitch>48?'ceiling':currentPose.pitch< -48?'floor':Math.abs(currentPose.pitch)<=20&&Math.abs(signedAngle(localYaw-sector*45))<=15?String(sector):'unknown'):'unknown';
        const newTarget=directionKey!=='unknown'&&!targetSet.has(directionKey);
        const changed=!lastHash.current||dHashHammingDistance(lastHash.current,metrics.dHash||'')>5;
        if(!newTarget&&!changed&&angle<10){setStatus('آرام حرکت کنید؛ این تصویر قبلاً ثبت شده.');return;}
        if(time-lastCaptured.current<430)return;
        const m=manifestRef.current;if(!m)return;
        const image=await jpeg(c);
        const key='one-take:'+m.id+':frame:'+freshId();
        const meta:RoomFrame={key,timestampMs:time,width:c.width,height:c.height,hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg,rotation:currentPose?.rotation||null,pitch:currentPose?.pitch??null,yaw:currentPose?.yaw??null,roll:currentPose?.roll??0,sharpness:metrics.sharpnessScore,doorway:findOpeningCandidate(rgba,b.width,b.height),roomId,transition,metrics};
        await enqueue(old=>({...old,frames:[...old.frames,meta],durationMs:time}),record(projectId,key,image));
        if(targetSet===capturedTargetsRef.current){
          lastHash.current=metrics.dHash||'';lastPose.current=currentPose;lastCaptured.current=time;
          if(newTarget){targetSet.add(directionKey);setCapturedTargets(Array.from(targetSet));}
          if(!pendingRef.current&&!doorBusyRef.current)setStatus('تصویر واضح ذخیره شد؛ آرام ادامه دهید.');
        }
      };
      frameTask.current=run().catch(err=>{setError(err instanceof Error?err.message:'ذخیره فریم ناموفق بود.');}).finally(()=>{frameTask.current=null;});
    },480);
    return()=>window.clearInterval(timer);
  },[stage]);
  const buildSpatial=async()=>{
    if(busy||!manifest)return;
    setBusy(true);setError('');setStatus('در حال تطبیق تصاویر و بازسازی ابرنقاط...');
    try{
      const picks=selectSpatialPreviewFrames(manifest.frames,24,96);
      if(picks.length<3)throw new Error('برای پیش‌نمایش فضایی، حداقل هشت جهت متمایز و دارای حسگر از یک نقطه ثابت در هر فضا لازم است. اجازه حسگر گوشی را فعال کنید و همان فضا را با حرکت آرام دوباره ثبت کنید.');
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
      if(!cloud)throw new Error('هیچ توالی چندفریمی قابل اعتماد برای بازسازی اتاق‌ها پیدا نشد. تور تصویری شما محفوظ است.');
      await enqueue(m=>({...m,cloud}));
      setMode('cloud');setStatus((cloud.roomClouds?.length||1)+' اتاق با ادغام چندفریمی بازسازی شد؛ مقیاس مدل نسبی است.');
    }catch(err){setError(err instanceof Error?err.message:'بازسازی ناموفق بود.');}
    finally{setBusy(false);}
  };
  const buildRoomViews=async()=>{
    if(busy||!manifestRef.current)return;
    const source=normalizeDraft(manifestRef.current);
    setBusy(true);setError('');setStatus('در حال ساخت نمای فضاها...');
    try{
      const rooms=source.rooms!,buildId=freshId();
      let project=createDefaultVisionProject({id:'walkview-'+source.id+'-'+buildId,title,minimal:true});
      const spaces=rooms.map((room,i)=>createSpaceWithDefaultNode({id:room.id,projectId:project.id,preset:room.preset,name:room.name,orderIndex:i,isMandatoryStart:i===0,isMandatoryWorkflow:false,existsInProperty:true}));
      project={...project,spaces,activeSpaceId:spaces[0].id,activeNodeId:spaces[0].nodes[0].id,hotspots:[]};
      let ready=0;
      for(const [index,room] of rooms.entries()){
        const space=project.spaces[index],node=space.nodes[0];
        const candidates=source.frames.filter(f=>(f.roomId||ROOT_ROOM.id)===room.id&&!f.transition&&f.rotation&&f.yaw!==null&&f.pitch!==null);
        const selected:RoomFrame[]=[];
        for(const candidate of candidates){
          const same=selected.some(f=>angularDistanceSphericalDeg(f.yaw!,f.pitch!,candidate.yaw!,candidate.pitch!)<10);
          if(!same)selected.push(candidate);
          if(selected.length>=40)break;
        }
        if(selected.length<8)continue;
        const inputs:Array<{record:VisionFrameRecord;blob:Blob}>=[];
        for(const f of selected){
          const asset=await visionDb.getBlobAsset(f.key);if(!asset)continue;
          const direction=findNearestDirectionForPose(f.yaw!,f.pitch!);
          const ring=direction==='floor'?'nadir':direction==='ceiling'?'zenith':f.pitch!>22?'upper':f.pitch!< -22?'lower':'horizon';
          const metrics=f.metrics||{sharpnessScore:f.sharpness,lumaMean:100,overexposedRatio:0,underexposedRatio:0,stabilityScore:50,angularVelocityDegPerSec:0,keypointCount:0,overlapEstimatePct:0,passed:true,warnings:[]};
          inputs.push({record:{id:f.key,projectId:project.id,spaceId:room.id,nodeId:node.id,direction,slotId:f.key,ring,sensorYawDeg:f.yaw!,sensorPitchDeg:f.pitch!,sensorRollDeg:f.roll||0,hfovDeg:f.hfov,vfovDeg:f.vfov,width:f.width,height:f.height,imageBlobKey:f.key,metrics,capturedAt:new Date(Date.parse(source.startedAt)+f.timestampMs).toISOString()},blob:asset.blob});
        }
        if(inputs.length<8)continue;
        const task=runPanoramaStitchJob({frames:inputs,outputWidth:2048,outputHeight:1024,preferWebP:true,onProgress:e=>setStatus('ساخت '+room.name+' · '+e.stageLabelFa+' '+Math.round(e.percent)+'٪')});
        stitchRef.current=task;
        let result;try{result=await task.promise;}catch{continue;}finally{stitchRef.current=null;}
        const panoKey=project.id+':'+room.id+':panorama',lowKey=panoKey+':low',thumbKey=panoKey+':thumb';
        await visionDb.saveBlobAssets([{...record(project.id,panoKey,result.panoramaBlob),spaceId:room.id,nodeId:node.id,kind:'panorama'},{...record(project.id,lowKey,result.lowResPanoramaBlob),spaceId:room.id,nodeId:node.id,kind:'panorama_preview'},{...record(project.id,thumbKey,result.thumbnailBlob),spaceId:room.id,nodeId:node.id,kind:'thumbnail'}]);
        const fields={panoramaBlobKey:panoKey,lowResPanoramaBlobKey:lowKey,thumbnailBlobKey:thumbKey,coverage:result.coverage,stitchDiagnostics:result.diagnostics,status:result.coverage.isComplete360?'ready_360' as const:'ready_partial' as const,confirmed:result.coverage.isComplete360};
        project={...project,spaces:project.spaces.map(sp=>sp.id===room.id?{...sp,...fields,nodes:[{...node,...fields}]}:sp)};
        ready++;
      }
      if(!ready||!project.spaces[0]?.nodes[0]?.panoramaBlobKey)throw new Error('برای ساخت تور ۳۶۰، در هر اتاق حداقل ۸ جهت متمایز را از یک نقطه ثابت ثبت کنید؛ اطراف، کف و سقف را بپوشانید و اجازه حسگر را فعال کنید. تور ویدیویی محفوظ است.');
      for(const door of source.doors||[]){
        const a=project.spaces.find(s=>s.id===door.sourceId),b=project.spaces.find(s=>s.id===door.targetId);
        if(door.arrivalTime===undefined||door.yaw===null||door.pitch===null||!a?.nodes[0]?.panoramaBlobKey||!b?.nodes[0]?.panoramaBlobKey)continue;
        project=attachBidirectionalWalkEdge({project,sourceSpaceId:a.id,sourceNodeId:a.nodes[0].id,targetSpaceId:b.id,targetNodeId:b.nodes[0].id,sourceLabelFa:a.name,targetLabelFa:b.name,forwardYawDeg:door.yaw});
        project={...project,hotspots:project.hotspots.map(h=>h.sourceNodeId===a.nodes[0].id&&h.targetNodeId===b.nodes[0].id?{...h,yaw:door.yaw!,pitch:door.pitch!}:h)};
      }
      await visionDb.saveProject(project);await enqueue(m=>({...m,roomViewProjectId:project.id}));
      setViewProject(project);setRoomViewOpen(true);setStatus(ready+' از '+rooms.length+' فضا دارای نمای تصویری است؛ بخش‌های ناقص نیازمند اسکن بیشتر هستند.');
    }catch(err){setError(err instanceof Error?err.message:'ساخت نمای فضاها ناموفق بود.');}finally{setBusy(false);}
  };
  const openRoomViews=async()=>{
    const id=manifestRef.current?.roomViewProjectId;if(!id)return;
    try{const p=viewProject?.id===id?viewProject:await visionDb.getProject(id);if(!p)throw new Error('نمای ذخیره‌شده در حافظه یافت نشد.');setViewProject(p);setRoomViewOpen(true);}catch(e){setError(e instanceof Error?e.message:'باز کردن تور ناموفق بود.');}
  };
  const exportZip=async()=>{
    if(!manifest||busy)return;setBusy(true);setError('');
    try{
      const zip=new JSZip();zip.file('manifest.json',JSON.stringify(manifest,null,2));
      for(const door of manifest.doors||[]){const a=await visionDb.getBlobAsset(door.anchorKey);if(a)zip.file('doors/'+door.id+'.jpg',a.blob);}
      for(let i=0;i<manifest.frames.length;i++){const f=await visionDb.getBlobAsset(manifest.frames[i].key);if(f)zip.file('frames/'+String(i+1).padStart(4,'0')+'.jpg',f.blob);}
      const chunks:Blob[]=[];for(const c of manifest.chunks){const a=await visionDb.getBlobAsset(c.key);if(a)chunks.push(a.blob);}
      if(chunks.length)zip.file('video.'+(manifest.mime.includes('mp4')?'mp4':'webm'),new Blob(chunks,{type:manifest.mime}));
      const blob=await zip.generateAsync({type:'blob',compression:'STORE'}),url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download='bamyzd-tour-'+manifest.id+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch{setError('ساخت بسته خروجی ناموفق بود.');}finally{setBusy(false);}
  };
  const frames=manifest?.frames||[];
  const openings=frames.reduce<number[]>((list,f,i)=>{if(f.doorway&&(!list.length||f.timestampMs-frames[list[list.length-1]].timestampMs>=4000))list.push(i);return list;},[]);
  const rooms=manifest?.rooms?.length?manifest.rooms:[ROOT_ROOM],currentRoom=rooms.find(r=>r.id===(manifest?.activeRoomId||ROOT_ROOM.id))||rooms[0];
  const roomFrames=frames.filter(f=>(f.roomId||ROOT_ROOM.id)===currentRoom.id&&!f.transition);
  const floor=roomFrames.some(f=>f.pitch!==null&&f.pitch< -45),ceiling=roomFrames.some(f=>f.pitch!==null&&f.pitch>45);
  const nextTarget=[...targetNames.map((_,i)=>String(i)),'floor','ceiling'].find(key=>!capturedTargets.includes(key));
  const targetYaw=nextTarget==='floor'||nextTarget==='ceiling'?guidePose.yaw:Number(nextTarget??0)*45;
  const yawDelta=signedAngle(targetYaw-guidePose.yaw),pitchDelta=(nextTarget==='floor'?-65:nextTarget==='ceiling'?65:0)-guidePose.pitch;
  const nextLabel=nextTarget==='floor'?'کف':nextTarget==='ceiling'?'سقف':nextTarget!==undefined?targetNames[Number(nextTarget)]:'';
  const confirmedDoors=(manifest?.doors||[]).filter(d=>d.arrivalTime!==undefined);
  const seek=(ms:number)=>{const v=playback.current;if(!v)return;try{v.currentTime=Number.isFinite(v.duration)?Math.min(v.duration,ms/1000):ms/1000;}catch{}};
  const go=(i:number)=>{const index=Math.min(frames.length-1,Math.max(0,i));if(index<0)return;transitionEndRef.current=null;setSelected(index);setSelectedRoom(frames[index].roomId||ROOT_ROOM.id);seek(frames[index].timestampMs);};
  const goRoom=(id:string)=>{const i=frames.findIndex(f=>(f.roomId||ROOT_ROOM.id)===id&&!f.transition);if(i>=0)go(i);setSelectedRoom(id);};
  const enterDoor=(d:Door)=>{if(d.arrivalTime===undefined)return;const v=playback.current;if(v&&videoUrl){transitionEndRef.current=d.arrivalTime;seek(d.time);void v.play().catch(()=>goRoom(d.targetId));setSelectedRoom(d.targetId);const i=frames.findIndex(f=>f.roomId===d.targetId&&!f.transition);if(i>=0)setSelected(i);}else goRoom(d.targetId);};
  if(roomViewOpen&&viewProject)return <Suspense fallback={<div className="fixed inset-0 z-[9995] bg-[#141416] text-white flex items-center justify-center">در حال آماده‌سازی تور...</div>}><Viewer project={viewProject} editable={false} onClose={()=>setRoomViewOpen(false)} fullscreenPortal/></Suspense>;
  return createPortal(<div dir="rtl" data-testid="one-take-tour-studio" className={"fixed inset-0 z-[9995] text-white bg-black overflow-hidden flex flex-col "+(stage==='capture'?'':'pt-24')}>
    <header className="absolute top-0 inset-x-0 z-40 flex items-center justify-between px-4 pt-[max(14px,env(safe-area-inset-top))] pb-8 gap-4 bg-gradient-to-b from-black/85 via-black/45 to-transparent"><div><h2 className="font-black text-lg">اسکن یکپارچه ملک</h2><p className="text-xs text-stone-400 truncate">{title}</p></div><button disabled={busy} onClick={()=>{if(stage==='capture'){void finish();}else onClose();}} className="p-3 rounded-full bg-white/10" aria-label="بستن"><X size={20}/></button></header>
    {stage==='loading'||stage==='start'?<main className="flex-1 overflow-y-auto flex flex-col justify-center items-center text-center p-6 gap-5">
      <div className="w-24 h-24 bg-[#ECB122]/15 border border-[#ECB122]/30 rounded-3xl flex items-center justify-center"><Camera size={42} className="text-[#ECB122]"/></div>
      <h3 className="text-2xl font-black">یک بار شروع کن، کل خانه را بگیر</h3>
      <p className="text-stone-300 leading-7 text-sm max-w-xs">از ورودی شروع کنید. در هر اتاق در یک نقطه ثابت بایستید و گوشی را آرام ۳۶۰ درجه بچرخانید؛ سپس کف و سقف را ثبت کنید. برای رفتن به اتاق بعد روی در آن بزنید. فیلم‌برداری قطع نمی‌شود.</p>
      {error&&<p role="alert" className="text-red-300 text-sm">{error}</p>}
      <button disabled={busy||stage==='loading'} onClick={()=>void begin()} className="w-full max-w-sm py-4 rounded-2xl bg-[#ECB122] text-[#121216] font-black text-base flex items-center justify-center gap-2 disabled:opacity-50"><Play size={22}/>{busy?'آماده‌سازی...':'شروع فیلم‌برداری تور'}</button>
      <p className="text-xs text-stone-500">روی درب بزنید، نام فضا را انتخاب کنید و وارد شوید. ذخیره روی همین دستگاه.</p>
    </main>:stage==='capture'?<>
      <main className="absolute inset-0 bg-black">
        <video ref={video} onClick={e=>void markDoor(e)} muted playsInline autoPlay className="absolute inset-0 h-full w-full object-cover cursor-crosshair" aria-label="برای افزودن فضای جدید روی درب در تصویر دوربین بزنید"/>
        {!pendingEntry&&!doorDraft&&<div dir="ltr" className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="w-16 h-16 rounded-full border-2 border-white/65 absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"/>
          {poseAvailable&&nextTarget!==undefined&&<div className="absolute flex items-center justify-center w-10 h-10 rounded-full bg-[#F5B82E] border-2 border-white shadow-[0_0_24px_rgba(245,184,46,.7)] text-black font-black -translate-x-1/2 -translate-y-1/2" style={{left:(50+Math.max(-29,Math.min(29,yawDelta*.7)))+'%',top:(50-Math.max(-20,Math.min(20,pitchDelta*.6)))+'%'}}>{Math.abs(yawDelta)>15?(yawDelta>0?'→':'←'):Math.abs(pitchDelta)>15?(pitchDelta>0?'↑':'↓'):'•'}</div>}
          <div dir="rtl" className="absolute top-[62%] left-1/2 -translate-x-1/2 text-center w-max max-w-[88%]"><span className="inline-block rounded-full bg-black/80 border border-white/20 px-4 py-2 text-sm font-bold">{!poseAvailable?'حسگر جهت فعال نیست؛ آرام اطراف را بگیرید':nextTarget===undefined?'پوشش این فضا کامل شد':Math.abs(yawDelta)<=15&&Math.abs(pitchDelta)<=20?'گوشی را ثابت نگه دارید':('نقطه زرد را به مرکز برسانید · '+nextLabel)}</span><div className="mt-2 flex justify-center gap-1">{[...targetNames.map((_,i)=>String(i)),'floor','ceiling'].map(key=><span key={key} className={'w-2.5 h-2.5 rounded-full '+(capturedTargets.includes(key)?'bg-emerald-400':key===nextTarget?'bg-[#F5B82E]':'bg-white/35')}/>)}</div><div className="mt-1 text-xs bg-black/50 rounded-full px-2 py-1 inline-block">{capturedTargets.length} از ۱۰ جهت ثبت شده</div></div>
        </div>}
        <div className="pointer-events-none absolute inset-x-3 top-24 flex items-center justify-between"><span className="px-3 py-2 bg-black/75 rounded-full text-sm font-bold tabular-nums"><span className={'inline-block w-2 h-2 rounded-full ml-2 '+(recording?'bg-red-500':'bg-stone-500')}/>{formatTime(elapsed)}</span><span className="px-3 py-2 bg-black/75 rounded-full text-xs">{currentRoom.name} · {roomFrames.length} تصویر</span></div>
        <div className="pointer-events-none absolute inset-x-3 bottom-36 sm:bottom-32 bg-black/65 backdrop-blur-xl border border-white/15 rounded-2xl p-3 text-center"><div className="font-bold text-sm">{error||status}</div><div className="text-xs text-stone-300 mt-2">{!poseAvailable?'حسگر جهت در دسترس نیست؛ ثبت تصویر ادامه دارد.':scanDir==='floor'?'در حال مشاهده کف':scanDir==='ceiling'?'در حال مشاهده سقف':'در همان نقطه ثابت، اطراف، کف و سقف را کامل ثبت کنید.'}</div></div>
        {!pendingEntry&&!doorDraft&&<div className="pointer-events-none absolute inset-x-5 top-36 text-center"><span className="bg-[#ECB122] text-black rounded-full px-4 py-2 text-xs font-black">برای فضای بعد روی درب بزنید</span></div>}
        {doorDraft&&<div className="absolute inset-0 z-50 bg-[#101115]/95 flex flex-col justify-center p-4 gap-3 overflow-y-auto">
          <div className="flex items-center justify-between"><h3 className="font-black text-lg">این درب به کجا می‌رود؟</h3><button disabled={doorSaving} onClick={discardDoor} className="p-3 bg-white/10 rounded-full" aria-label="لغو"><X size={20}/></button></div>
          <div className="relative max-w-[360px] w-full mx-auto"><img src={doorDraft.url} alt="درگاه انتخاب‌شده" className="w-full rounded-xl block max-h-[28vh] object-contain"/><span className="absolute -translate-x-1/2 -translate-y-1/2 bg-[#ECB122] w-9 h-9 rounded-full text-black flex items-center justify-center font-black" style={{left:(doorDraft.x*100)+'%',top:(doorDraft.y*100)+'%'}}>+</span></div>
          <div className="grid grid-cols-2 gap-2">{ROOM_CHOICES.map(room=><button type="button" key={room.preset} onClick={()=>{setTargetPreset(room.preset);setTargetRoomId(null);}} className={'p-3 rounded-xl text-sm font-bold '+(!targetRoomId&&targetPreset===room.preset?'bg-[#ECB122] text-black':'bg-white/10')}>{room.name}</button>)}</div>
          {rooms.filter(r=>r.id!==doorDraft.sourceId).length>0&&<div className="space-y-1"><p className="text-xs text-stone-400">اتصال به فضای ثبت‌شده</p><div className="flex gap-2 overflow-x-auto">{rooms.filter(r=>r.id!==doorDraft.sourceId).map(r=><button key={r.id} onClick={()=>setTargetRoomId(r.id)} className={'shrink-0 p-3 rounded-xl text-xs '+(targetRoomId===r.id?'bg-[#ECB122] text-black':'bg-white/10')}>{r.name}</button>)}</div></div>}
          <button onClick={()=>void createDoor()} disabled={doorSaving} className="w-full rounded-xl bg-[#ECB122] text-black font-black p-4">{doorSaving?'در حال ثبت...':'ورود و ادامه فیلم‌برداری'}</button>
        </div>}
      </main>
      <footer className="absolute bottom-0 inset-x-0 z-40 p-3 pt-10 space-y-2 pb-[max(12px,env(safe-area-inset-bottom))] bg-gradient-to-t from-black via-black/90 to-transparent">
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-xl bg-white/10 p-2 flex flex-col items-center gap-1"><Footprints size={18}/><span>فضاها · {rooms.length}</span></div>
          <div className={'rounded-xl p-2 flex flex-col items-center gap-1 '+(floor?'bg-green-800':'bg-white/10')}><ChevronDown size={18}/><span>کف {floor?'✓':'در انتظار'}</span></div>
          <div className={'rounded-xl p-2 flex flex-col items-center gap-1 '+(ceiling?'bg-green-800':'bg-white/10')}><ChevronUp size={18}/><span>سقف {ceiling?'✓':'در انتظار'}</span></div>
        </div>{pendingEntry&&<button type="button" onClick={()=>void arrive()} className="w-full p-3 rounded-xl bg-green-700 font-bold text-sm">رسیدم · ثبت فضای جدید</button>}<button disabled={busy||doorSaving} onClick={()=>void finish()} className="w-full rounded-2xl min-h-[56px] bg-[#ECB122] text-black font-black flex items-center justify-center gap-2"><Square size={20}/>{busy?'در حال ذخیره...':'پایان و ذخیره اسکن'}</button>
      </footer>
    </>:<main className="flex-1 overflow-y-auto p-4 space-y-4 max-w-3xl w-full mx-auto">
      <div className="rounded-2xl border border-white/10 p-4 bg-white/5"><div className="flex items-center gap-2 text-green-300 font-bold"><CheckCircle2 size={20}/> {rooms.length} فضا · {frames.length} تصویر ذخیره‌شده</div><p className="text-xs leading-6 text-stone-300 mt-1">{status} {manifest?.stopped?'':'ویدیوی کامل ممکن است قابل پخش نباشد؛ تصاویر حفظ شده‌اند.'}</p>{error&&<p role="alert" className="text-red-300 text-xs mt-1">{error}</p>}</div>
      <div className="flex gap-2"><button onClick={()=>setMode('route')} className={'flex-1 p-3 rounded-xl font-bold text-sm '+(mode==='route'?'bg-[#ECB122] text-black':'bg-white/10')}>تور تصویری مسیر</button><button disabled={!manifest?.cloud} onClick={()=>setMode('cloud')} className={'flex-1 p-3 rounded-xl font-bold text-sm disabled:opacity-40 '+(mode==='cloud'?'bg-[#ECB122] text-black':'bg-white/10')}>ابرنقاط سه‌بعدی</button></div>
      {mode==='cloud'&&manifest?.cloud?<CloudView cloud={manifest.cloud} rooms={manifest.rooms}/>:<>
        {videoUrl?<video ref={playback} src={videoUrl} controls playsInline onTimeUpdate={()=>{const v=playback.current,end=transitionEndRef.current;if(v&&end!==null&&v.currentTime*1000>=end){v.pause();transitionEndRef.current=null;}}} className="w-full rounded-2xl bg-black max-h-[45vh]"/>:previewUrl?<img src={previewUrl} className="w-full rounded-2xl max-h-[45vh] object-contain bg-black" alt="فریم واقعی مسیر"/>:<p className="text-sm text-stone-400">هنوز فریمی ثبت نشده است.</p>}
        {frames.length>0&&<div className="flex items-center gap-3"><button onClick={()=>go(selected-1)} disabled={selected<=0} className="p-3 rounded-xl bg-white/10 disabled:opacity-30"><ArrowRight size={20}/></button><input aria-label="انتخاب نقطه مسیر" className="flex-1 accent-[#ECB122]" type="range" min={0} max={Math.max(0,frames.length-1)} value={selected} onChange={e=>go(Number(e.target.value))}/><button disabled={selected>=frames.length-1} onClick={()=>go(selected+1)} className="p-3 rounded-xl bg-white/10 disabled:opacity-30"><ArrowLeft size={20}/></button></div>}
        {frames.length>0&&<div className="text-center text-xs text-stone-400">ایستگاه {selected+1} از {frames.length} · {formatTime(frames[selected]?.timestampMs||0)}</div>}
        {rooms.length>0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">فضاهای ملک</h3><div className="flex gap-2 overflow-x-auto">{rooms.map(r=><button onClick={()=>goRoom(r.id)} key={r.id} className={'shrink-0 p-3 rounded-xl text-xs font-bold '+(selectedRoom===r.id?'bg-[#ECB122] text-black':'bg-white/10')}>{r.name}</button>)}</div></div>}
        {confirmedDoors.length>0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">روی درب بزنید و وارد فضای بعد شوید</h3><div className="flex gap-2 overflow-x-auto">{confirmedDoors.filter(d=>d.sourceId===selectedRoom).map(d=><DoorThumbnail key={d.id} door={d} label={rooms.find(r=>r.id===d.targetId)?.name||'فضای بعد'} onEnter={()=>enterDoor(d)}/>)}{confirmedDoors.filter(d=>d.targetId===selectedRoom).map(d=><button key={d.id+'-back'} className="shrink-0 px-4 rounded-xl bg-white/10 text-xs" onClick={()=>goRoom(d.sourceId)}>بازگشت به {rooms.find(r=>r.id===d.sourceId)?.name}</button>)}</div></div>}
        {openings.length>0&&confirmedDoors.length===0&&<div className="rounded-2xl bg-white/5 p-3 space-y-2"><h3 className="text-sm font-bold">درگاه‌های احتمالی در مسیر</h3><div className="flex gap-2 overflow-x-auto">{openings.map((i,n)=><button key={frames[i].key} onClick={()=>go(i)} className="shrink-0 rounded-xl bg-white/10 px-4 py-3 text-xs">درگاه {n+1} · {formatTime(frames[i].timestampMs)}</button>)}</div><p className="text-xs text-stone-400">پیشنهاد تصویری است؛ برای بررسی هر درگاه روی آن بزنید.</p></div>}
      </>}
      <button disabled={busy||frames.length<3} onClick={()=>void buildRoomViews()} className="w-full py-4 rounded-2xl bg-[#ECB122] text-black font-black disabled:opacity-40">{busy?'در حال پردازش...':'ساخت تور ۳۶۰ متصل به درگاه‌ها'}</button>
      {manifest?.roomViewProjectId&&<button disabled={busy} onClick={()=>void openRoomViews()} className="w-full p-3 rounded-xl bg-green-800 font-bold">بازدید از تور ذخیره‌شده</button>}
      <button disabled={busy||frames.length<3} onClick={()=>void buildSpatial()} className="w-full p-3 rounded-xl border border-white/15 text-sm font-bold disabled:opacity-40">آزمایش بازسازی ابرنقاط سه‌بعدی</button>
      <p className="text-xs text-stone-400 leading-6">تور ۳۶۰ از تصاویر واقعی هر اتاق ساخته می‌شود. برای جلوگیری از اعوجاج، هنگام ثبت پانوراما در یک نقطه ثابت بچرخید؛ سپس با انتخاب درگاه به اتاق بعد بروید. بخش ناقص باید دوباره اسکن شود. بازسازی حجم کامل سه‌بعدی هنوز آزمایشی است.</p>
      <button disabled={busy||!frames.length} onClick={()=>void exportZip()} className="w-full rounded-xl bg-white/10 p-3 flex items-center justify-center gap-2 text-sm"><Download size={18}/> خروجی تصاویر، ویدیو و داده‌ها</button>
      <button disabled={busy} onClick={()=>{if(window.confirm('برداشت جدید آغاز شود؟ فایل‌های برداشت قبلی حذف نمی‌شوند.'))void begin();}} className="w-full p-3 rounded-xl border border-white/15 text-sm flex items-center justify-center gap-2"><Film size={18}/> برداشت جدید</button>
    </main>}
  </div>,document.body);
}
