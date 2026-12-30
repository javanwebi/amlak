import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Camera, CheckCircle2, ChevronDown, ChevronUp, Download, Footprints, Play, Square, X } from 'lucide-react';
import JSZip from 'jszip';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { visionDb, createDefaultVisionProject, createSpaceWithDefaultNode } from '../storage/indexedDbStore';
import { attachBidirectionalWalkEdge, findNearestDirectionForPose } from '../cv/navigationGraph';
import { runPanoramaStitchJob, type RunningStitchJob } from '../workers/stitchClient';
import type { BlobAssetRecord, VisionProject, VisionSpacePreset, VisionFrameRecord, VisionFrameMetrics } from '../types';
import { analyzeFrameQuality, dHashHammingDistance, extractFeaturesFromRgba, matchFeatureSets, estimateRotationRansac, type FeatureSet } from '../cv/featureVision';
import { rotationGeodesicAngleDeg,generateTargetSlots,w3cOrientationToCameraPose, quaternionOrientationToCameraPose, multiplyMat3, transposeMat3, orthonormalizeMat3, rotMatrixToEuler, eulerToRotMatrix, type Mat3 } from '../cv/captureMath';
import { calibrateCameraFov, classifyCameraLens } from '../capabilities';
import { updateCaptureHold, countTransitionFrames, canConfirmArrival, projectGuideFramePoint, createGuideFrame, startFrameDifference, leftwardTargetPlan, canCaptureGuided, shouldStartVisualFallback, type CaptureHold } from '../cv/guidedCaptureState';
import { imagePoint, doorDirection } from '../cv/doorCaptureMath';
import { selectStereoPairs, transformPoint, cloudVec, type StereoFrame } from '../cv/stereoGeometry';
import { findOpeningCandidate, type LocalCloud, type SpatialFrame } from '../cv/localSpatialPreview';

type Chunk = { key:string; mime:string };
type Room = {id:string;name:string;preset:VisionSpacePreset;enteredAt:number};
type Door = {id:string;sourceId:string;targetId:string;anchorKey:string;time:number;arrivalTime?:number;ground?:boolean;x:number;y:number;yaw:number|null;pitch:number|null};
type DoorDraft = {blob:Blob;url:string;x:number;y:number;time:number;sourceId:string;yaw:number|null;pitch:number|null};
type RoomFrame = SpatialFrame & {poseSource?:'sensor'|'visual';roomId?:string;transition?:boolean;slotId?:string;viewpoint?:'primary'|'offset';roll?:number;metrics?:VisionFrameMetrics};
type Manifest = { version:1; id:string; projectId:string; startedAt:string; frames:RoomFrame[]; chunks:Chunk[]; mime:string; stopped:boolean; durationMs:number; cloud?:LocalCloud|null;rooms?:Room[];doors?:Door[];activeRoomId?:string;roomViewProjectId?:string };
const Viewer=lazy(()=>import('./VisionTourViewer').then(m=>({default:m.VisionTourViewer})));
const ROOM_CHOICES: Array<{preset:VisionSpacePreset;name:string}> = [{preset:'living_room',name:'پذیرایی'},{preset:'bedroom',name:'اتاق خواب'},{preset:'kitchen',name:'آشپزخانه'},{preset:'bathroom',name:'سرویس بهداشتی'},{preset:'hallway',name:'هال ورودی / راهرو'},{preset:'balcony',name:'بالکن'},{preset:'parking',name:'پارکینگ'},{preset:'other_space',name:'فضای دیگر'}];
const ROOT_ROOM:Room={id:'entry',name:'ورودی ملک',preset:'front_door',enteredAt:0};
function normalizeDraft(m:Manifest):Manifest{return {...m,rooms:m.rooms?.length?m.rooms:[ROOT_ROOM],doors:m.doors||[],activeRoomId:m.activeRoomId||ROOT_ROOM.id};}
type Props={projectId:string; title:string; initialMode?:'new'|'saved'; onClose:()=>void;onLocalDraftSaved?:(info:{rooms:number;frames:number})=>void;onTourApproved?:(tour:VisionProject,spatial?:{cloud:LocalCloud|null;rooms:Room[];doors:Door[];registeredImages:number})=>Promise<string>};
const now=()=>new Date().toISOString();
const manifestKey=(id:string)=>'one-take:'+id+':manifest';
const pointerKey=(id:string)=>'one-take:'+id+':latest';
const textBlob=(value:unknown)=>new Blob([JSON.stringify(value)],{type:'application/json'});
const jpeg=(canvas:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('ذخیره فریم ممکن نشد.')),'image/jpeg',0.9));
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
    {url&&<div className="relative"><img src={url} alt={'درگاه '+label} className="w-full block"/><button onClick={onEnter} aria-label={'ورود به '+label} className="absolute -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-[#E56B1E] text-black flex items-center justify-center shadow-lg" style={{left:(door.x*100)+'%',top:(door.y*100)+'%'}}><ArrowLeft size={20}/></button></div>}
    <button onClick={onEnter} className="w-full p-3 text-xs font-bold">{label} ←</button>
  </div>;
}
function CloudView({cloud,rooms}:{cloud:LocalCloud;rooms?:Room[]}){
  const hostRef=useRef<HTMLDivElement>(null);
  const [selectedRoom,setSelectedRoom]=useState(cloud.registration&&cloud.registration.rooms.length>1?'__registered':cloud.roomClouds?.[0]?.roomId||'');
  const roomClouds=cloud.roomClouds||[];
  const activeRoom=roomClouds.find(room=>room.roomId===selectedRoom)||roomClouds[0];
  const registered=cloud.registration;
  const points=useMemo(()=>{
    if(selectedRoom!=='__registered'||!registered)return activeRoom?.points||cloud.points;
    return registered.rooms.flatMap(t=>{const r=cloud.roomClouds?.find(room=>room.roomId===t.roomId);return (r?.points||[]).map(p=>{const [x,y,z]=transformPoint(cloudVec(p),t);return {...p,x,y,z};});});
  },[selectedRoom,registered,activeRoom,cloud]);

  useEffect(()=>{
    if(selectedRoom!=='__registered'&&!roomClouds.some(room=>room.roomId===selectedRoom))setSelectedRoom(roomClouds[0]?.roomId||'');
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
    {roomClouds.length>1&&<label className="block text-xs text-stone-300">نمای سه‌بعدی فضاها
      <select value={selectedRoom} onChange={e=>setSelectedRoom(e.target.value)} className="mt-1 w-full rounded-xl bg-[#202329] border border-white/15 p-3 text-white">
        {registered&&registered.rooms.length>1&&<option value="__registered">فضاهای دارای اتصال هندسی ({registered.rooms.length})</option>}
        {roomClouds.map(room=><option key={room.roomId} value={room.roomId}>{rooms?.find(item=>item.id===room.roomId)?.name||room.roomId} · {room.points.length.toLocaleString('fa-IR')} نقطه</option>)}
      </select>
    </label>}
    <div ref={hostRef} className="h-[min(62vh,520px)] min-h-[300px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#111318]"/>
    <p className="text-xs text-stone-400">ابرنقاط با مثلث‌بندی تصاویر از دو موقعیت ساخته می‌شود. با یک انگشت بچرخانید و با دو انگشت نزدیک شوید. فقط فضاهای دارای تطبیق هندسی معتبر در دستگاه مختصات مشترک نمایش داده می‌شوند؛ مقیاس نسبی است.</p>
    {selectedRoom!=='__registered'&&activeRoom&&<p className="text-[11px] text-stone-500">{activeRoom.pairCount} جفت فریم ادغام‌شده · {activeRoom.inliers.toLocaleString('fa-IR')} نقطه بازسازی‌شده</p>}
  </div>;
}
export function OneTakeTourStudio({projectId,title,initialMode='saved',onClose,onLocalDraftSaved,onTourApproved}:Props){
  const [stage,setStage]=useState<'loading'|'start'|'capture'|'review'>('loading');
  const [manifest,setManifest]=useState<Manifest|null>(null);
  const [status,setStatus]=useState('در حال بررسی اسکن قبلی...');
  const [error,setError]=useState('');
  const [selected,setSelected]=useState(0);
  const [previewUrl,setPreviewUrl]=useState('');
  const [busy,setBusy]=useState(false);
  const finishRef=useRef<()=>Promise<void>>(async()=>{});
  const [recording,setRecording]=useState(false);
  const [poseAvailable,setPoseAvailable]=useState(false);
  const [sensorState,setSensorState]=useState<'idle'|'requesting'|'waiting'|'ready'|'denied'|'unavailable'>('idle');
  const sensorTimer=useRef<number|undefined>(undefined);
  const sensorRequesting=useRef(false);
  const [anchorSelected,setAnchorSelected]=useState(false);
  const orientationSource=useRef<string|null>(null);
  const [visualMode,setVisualMode]=useState(false);
  const visualModeRef=useRef(false);
  const [visualTrackingLost,setVisualTrackingLost]=useState(false);
  const genericStart=useRef<()=>void>(()=>{});
  const visualCanvas=useRef<HTMLCanvasElement|null>(null);
  const visualPrevious=useRef<{features:FeatureSet;rotation:Mat3}|null>(null);
  const [scanDir,setScanDir]=useState<'middle'|'floor'|'ceiling'>('middle');
  const [capturedTargets,setCapturedTargets]=useState<string[]>([]);
  const [guidePose,setGuidePose]=useState({yaw:0,pitch:0,roll:0});
  const [videoReady,setVideoReady]=useState(false);
  const [holdProgress,setHoldProgress]=useState(0);
  const guideOrigin=useRef<number|null>(null);
  const guideFrame=useRef<Mat3|null>(null);
  const queuedStart=useRef<{x:number;y:number}|null>(null);
  const firstReference=useRef<{rotation:Mat3;fingerprint:Uint8Array}|null>(null);
  const fingerprintCanvas=useRef<HTMLCanvasElement|null>(null);
  const arrivingRef=useRef(false);
  const capturedTargetsRef=useRef<Set<string>>(new Set());
  const [slots,setSlots]=useState(()=>leftwardTargetPlan(generateTargetSlots('other_space')));
  const slotsRef=useRef(slots);
  const primarySlotsRef=useRef(slots);
  const [viewpoint,setViewpoint]=useState<'primary'|'offset'>('primary');
  const viewpointRef=useRef<'primary'|'offset'>('primary');
  const spatialBusyRef=useRef(false);
  const [mode,setMode]=useState<'route'|'cloud'>('route');
  const [doorDraft,setDoorDraft]=useState<DoorDraft|null>(null);
  const [targetPreset,setTargetPreset]=useState<VisionSpacePreset>('bedroom');
  const [sameSpace,setSameSpace]=useState(false);
  const [doorSaving,setDoorSaving]=useState(false);
  const [pendingEntry,setPendingEntry]=useState<Door|null>(null);
  const [selectedRoom,setSelectedRoom]=useState('entry');
  const [entryName,setEntryName]=useState('درب ورودی');
  const [targetRoomName,setTargetRoomName]=useState('اتاق خواب');
  const [viewProject,setViewProject]=useState<VisionProject|null>(null);
  const [roomViewOpen,setRoomViewOpen]=useState(false);
  const pendingRef=useRef<Door|null>(null);
  const activeRoomRef=useRef('entry');

  const stitchRef=useRef<RunningStitchJob|null>(null);
  const doorBusyRef=useRef(false);
  const video=useRef<HTMLVideoElement>(null);
  const stream=useRef<MediaStream|null>(null);
  const manifestRef=useRef<Manifest|null>(null);
  const mounted=useRef(true);
  const running=useRef(false);
  const elapsedStart=useRef(0);
  const writeQueue=useRef<Promise<void>>(Promise.resolve());
  const frameTask=useRef<Promise<void>|null>(null);
  const storageFailed=useRef(false);
  const worker=useRef<Worker|null>(null);
  const pose=useRef<{rotation:Mat3;yaw:number;pitch:number;roll:number;velocity:number;time:number}|null>(null);
  const yawZero=useRef<number|undefined>(undefined);
  const lastHash=useRef('');
  const lastCaptured=useRef(0);
  const stableTarget=useRef<CaptureHold|null>(null);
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
    writeQueue.current=task.catch(err=>{storageFailed.current=true;running.current=false;if(mounted.current){setError(err instanceof Error?err.message:'حافظه دستگاه در دسترس نیست.');}});
    return task;
  }
  const screenAngle=()=>window.screen.orientation?.angle??Number((window as Window & {orientation?:number}).orientation||0);
  function acceptPose(p:ReturnType<typeof w3cOrientationToCameraPose>,source:string){
    if(visualModeRef.current&&source!=='visual')return;
    if(orientationSource.current&&orientationSource.current!==source&&guideOrigin.current!==null)return;
    const t=performance.now(),previous=orientationSource.current===source?pose.current:null;
    orientationSource.current=source;
    if(source!=='visual'&&yawZero.current===undefined)yawZero.current=p.worldYawDeg;
    const velocity=previous?rotationGeodesicAngleDeg(previous.rotation,p.rotCamToWorld)/Math.max(.016,(t-previous.time)/1000):0;
    pose.current={rotation:p.rotCamToWorld,yaw:p.yawDeg,pitch:p.pitchDeg,roll:p.rollDeg,velocity:previous?previous.velocity*.65+velocity*.35:0,time:t};
    if(mounted.current){
      window.clearTimeout(sensorTimer.current);setSensorState('ready');setPoseAvailable(true);setVisualTrackingLost(false);
      if(running.current){const yaw=Math.round(p.yawDeg*2)/2,pitch=Math.round(p.pitchDeg*2)/2,roll=Math.round(p.rollDeg*2)/2;setGuidePose(old=>old.yaw===yaw&&old.pitch===pitch&&old.roll===roll?old:{yaw,pitch,roll});}
      setScanDir(p.pitchDeg>40?'ceiling':p.pitchDeg< -40?'floor':'middle');
    }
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
        if(initialMode==='saved'&&saved){
          const m=JSON.parse(await saved.blob.text()) as Manifest;
          if(m.version===1&&m.projectId===projectId&&Array.isArray(m.frames)&&m.frames.length>0&&Array.isArray(m.chunks)){
            const restored=normalizeDraft(m);activeRoomRef.current=restored.activeRoomId!;publish(restored);setSelectedRoom(restored.rooms![0].id);onLocalDraftSaved?.({rooms:restored.rooms!.length,frames:restored.frames.length});setStage('review');setStatus(m.stopped?'اسکن ذخیره‌شده آماده است.':'اسکن ناتمام بازیابی شد؛ فریم‌های ثبت‌شده حفظ شده‌اند.');return;
          }
        }
        setStage('start');setStatus('از ورودی خانه شروع کنید.');
      }catch{if(!cancelled){setError('بازیابی حافظه ممکن نشد. اسکن جدید را پس از بررسی فضای ذخیره آغاز کنید.');setStage('start');}}
    })();
    type RelativeSensor={quaternion:readonly number[]|null;start:()=>void;stop:()=>void;addEventListener:(name:string,handler:EventListener)=>void};
    const Generic=(window as unknown as {RelativeOrientationSensor?:new(options:{frequency:number;referenceFrame:'device'})=>RelativeSensor}).RelativeOrientationSensor;
    let generic:RelativeSensor|null=null;
    const orient=(e:DeviceOrientationEvent)=>{
      if(visualModeRef.current||e.alpha===null||e.beta===null||e.gamma===null||![e.alpha,e.beta,e.gamma].every(Number.isFinite))return;
      if(orientationSource.current&&orientationSource.current!==e.type&&(guideOrigin.current!==null||(pose.current&&performance.now()-pose.current.time<2200)))return;
      if(orientationSource.current!==e.type)yawZero.current=undefined;
      const p=w3cOrientationToCameraPose({alphaDeg:e.alpha,betaDeg:e.beta,gammaDeg:e.gamma,screenAngleDeg:screenAngle(),yawZeroWorldDeg:yawZero.current});
      acceptPose(p,e.type);
    };
    genericStart.current=()=>{
      if(!Generic||generic||visualModeRef.current||!window.isSecureContext)return;
      try{
        const sensor=new Generic({frequency:30,referenceFrame:'device'});generic=sensor;
        sensor.addEventListener('reading',()=>{
          if(cancelled||visualModeRef.current||!sensor.quaternion)return;
          if(guideOrigin.current!==null&&orientationSource.current!=='relative-quaternion')return;
          if(orientationSource.current!=='relative-quaternion')yawZero.current=undefined;
          const p=quaternionOrientationToCameraPose(sensor.quaternion,screenAngle(),yawZero.current);
          if(p)acceptPose(p,'relative-quaternion');
        });
        sensor.addEventListener('error',()=>{try{sensor.stop();}catch{}if(generic===sensor)generic=null;});
        sensor.start();
      }catch{generic=null;}
    };
    window.addEventListener('deviceorientation',orient,true);
    window.addEventListener('deviceorientationabsolute',orient,true);
    genericStart.current();
    const onVisibility=()=>{if(document.hidden){pose.current=null;stableTarget.current=null;setPoseAvailable(false);setSensorState('waiting');}};
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{
      cancelled=true;mounted.current=false;running.current=false;
      window.removeEventListener('deviceorientation',orient,true);
      window.removeEventListener('deviceorientationabsolute',orient,true);
      document.removeEventListener('visibilitychange',onVisibility);window.clearTimeout(sensorTimer.current);try{generic?.stop();}catch{}genericStart.current=()=>{};
      document.body.style.overflow=before;
      stream.current?.getTracks().forEach(t=>t.stop());
      worker.current?.terminate();stitchRef.current?.cancel();
    };
  },[projectId,initialMode]);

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
  async function requestOrientation(){
    if(sensorRequesting.current||visualModeRef.current)return;
    if(pose.current&&performance.now()-pose.current.time<2200){setPoseAvailable(true);setSensorState('ready');return;}
    sensorRequesting.current=true;setSensorState('requesting');window.clearTimeout(sensorTimer.current);
    try{
      const orient=window.DeviceOrientationEvent as unknown as {requestPermission?:()=>Promise<string>}|undefined;
      if(!window.isSecureContext){setSensorState('unavailable');return;}
      if(typeof orient?.requestPermission==='function'&&await orient.requestPermission()!=='granted'){if(!visualModeRef.current)setSensorState('denied');return;}
      if(visualModeRef.current)return;
      genericStart.current();
      if(pose.current&&performance.now()-pose.current.time<2200){setSensorState('ready');setPoseAvailable(true);return;}
      setSensorState('waiting');
      sensorTimer.current=window.setTimeout(()=>{if(mounted.current&&(!pose.current||performance.now()-pose.current.time>=2200)){setSensorState('unavailable');setPoseAvailable(false);}},5500);
    }catch{if(!visualModeRef.current)setSensorState('denied');}finally{sensorRequesting.current=false;}
  }
  function enableVisualMode(preserveReference=false){
    if(guideOrigin.current!==null&&!preserveReference)return;
    visualModeRef.current=true;setVisualMode(true);setVisualTrackingLost(false);
    window.clearTimeout(sensorTimer.current);orientationSource.current='visual';pose.current=null;
    if(!preserveReference)visualPrevious.current=null;
    setPoseAvailable(false);stableTarget.current=null;
    setStatus('ردیابی حرکت از تصویر دوربین؛ گوشی را عمودی بگیرید و روی جزئیات ثابت و واضح تمرکز کنید.');
  }
  async function begin(){
    if(busy||running.current)return;
    setBusy(true);setError('');setStatus('در حال باز کردن دوربین...');
    // Ask only as part of the Start gesture; camera capture never waits for sensor permission.
    visualModeRef.current=false;setVisualMode(false);setVisualTrackingLost(false);
    if(orientationSource.current==='visual'){orientationSource.current=null;pose.current=null;yawZero.current=undefined;}
    void requestOrientation();
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('دوربین فقط در مرورگر سازگار و HTTPS در دسترس است.');
      const cam=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30}},audio:false});
      if(!mounted.current){cam.getTracks().forEach(t=>t.stop());return;}
      stream.current=cam;setVideoReady(false);setHoldProgress(0);visualPrevious.current=null;if(visualModeRef.current)pose.current=null;storageFailed.current=false;lastHash.current='';lastCaptured.current=0;stableTarget.current=null;guideOrigin.current=null;guideFrame.current=null;queuedStart.current=null;firstReference.current=null;setAnchorSelected(false);arrivingRef.current=false;setGuidePose({yaw:0,pitch:0,roll:0});capturedTargetsRef.current=new Set();setCapturedTargets([]);
      const track=cam.getVideoTracks()[0];
      try{await track.applyConstraints({advanced:[{focusMode:'continuous'} as unknown as MediaTrackConstraintSet]});}catch{/* continuous autofocus is optional on browsers that expose it */}
      const settings=track.getSettings();
      const cal=calibrateCameraFov({lens:classifyCameraLens({deviceId:track.id,label:track.label},0),frameWidth:Number(settings.width)||1280,frameHeight:Number(settings.height)||720,persist:false});
      lens.current={hfovDeg:cal.hfovDeg,vfovDeg:cal.vfovDeg};
      const nextSlots=leftwardTargetPlan(generateTargetSlots('other_space',cal.hfovDeg,cal.vfovDeg));primarySlotsRef.current=nextSlots;slotsRef.current=nextSlots;setSlots(nextSlots);viewpointRef.current='primary';setViewpoint('primary');
      const m:Manifest={version:1,id:freshId(),projectId,startedAt:now(),frames:[],chunks:[],mime:'',stopped:false,durationMs:0,rooms:[{...ROOT_ROOM,name:entryName.trim()||'درب ورودی'}],doors:[],activeRoomId:ROOT_ROOM.id};
      activeRoomRef.current=ROOT_ROOM.id;pendingRef.current=null;setPendingEntry(null);setSelectedRoom(ROOT_ROOM.id);setViewProject(null);setRoomViewOpen(false);
      await visionDb.saveBlobAssets([record(projectId,manifestKey(m.id),textBlob(m)),record(projectId,pointerKey(projectId),textBlob({id:m.id}))]);
      publish(m);setSelected(0);setMode('route');setStage('capture');
      elapsedStart.current=performance.now();running.current=true;setRecording(true);stableTarget.current=null;setStatus('روی یک نقطه ثابت روبه‌رو لمس کنید تا ثبت شروع شود.');
    }catch(err){
      stream.current?.getTracks().forEach(t=>t.stop());running.current=false;setRecording(false);setError(err instanceof Error?err.message:'دسترسی به دوربین ممکن نشد.');
    }finally{if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{
    if(stage!=='capture'||!video.current||!stream.current)return;
    video.current.srcObject=stream.current;
    void video.current.play().catch(()=>setError('نمایش دوربین ممکن نشد.'));
  },[stage]);
  function readVisualFeatures(v:HTMLVideoElement){
    if(!v.videoWidth||!v.videoHeight)return null;
    const c=visualCanvas.current||document.createElement('canvas');visualCanvas.current=c;
    const scale=Math.min(1,420/Math.max(v.videoWidth,v.videoHeight));
    c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
    const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
    ctx.drawImage(v,0,0,c.width,c.height);
    return extractFeaturesFromRgba(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height,400,240);
  }
  function readFingerprint(v:HTMLVideoElement){
    if(!v.videoWidth||!v.videoHeight||v.readyState<2)return null;
    const c=fingerprintCanvas.current||document.createElement('canvas');fingerprintCanvas.current=c;
    c.width=48;c.height=36;const ctx=c.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
    ctx.drawImage(v,0,0,48,36);
    const rgba=ctx.getImageData(0,0,48,36).data,gray=new Uint8Array(48*36);
    for(let i=0;i<gray.length;i++)gray[i]=Math.round(.299*rgba[i*4]+.587*rgba[i*4+1]+.114*rgba[i*4+2]);
    return gray;
  }
  function viewportFor(v:HTMLVideoElement){
    return {width:v.clientWidth,height:v.clientHeight,imageWidth:v.videoWidth,imageHeight:v.videoHeight,hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg};
  }
  // Sensor-first tracking, with a continuously refreshed image reference for safe failover.
  useEffect(()=>{
    if(stage!=='capture')return;
    let cameraReadyAt:number|null=null,lastReferenceAt=0;
    const timer=window.setInterval(()=>{
      const v=video.current;if(!running.current||!v||v.readyState<2||!v.videoWidth||!v.videoHeight||document.hidden)return;
      if(queuedStart.current){const q=queuedStart.current;queuedStart.current=null;commitStart(q);}
      const now=performance.now();cameraReadyAt??=now;
      const livePose=pose.current&&now-pose.current.time<2200?pose.current:null;
      const sensorLive=!visualModeRef.current&&!!livePose;
      const hasAnchor=guideOrigin.current!==null;
      const hasPriorFrames=(manifestRef.current?.frames.length||0)>0;
      // Before the very first anchor we can safely pick an image-based coordinate origin.
      if(!visualModeRef.current&&shouldStartVisualFallback(now-cameraReadyAt,!!livePose,hasAnchor||hasPriorFrames,sensorRequesting.current)){
        enableVisualMode();
      }
      if(!visualModeRef.current&&sensorLive&&now-lastReferenceAt<450)return;
      if(!visualModeRef.current&&!sensorLive&&!hasAnchor&&!hasPriorFrames)return;
      const features=readVisualFeatures(v);if(!features)return;
      // Do not process a matching job or perturb sensor pose when the hardware is available.
      if(sensorLive&&livePose){lastReferenceAt=now;if(features.keypoints.length>=28)visualPrevious.current={features,rotation:livePose.rotation};return;}
      const previous=visualPrevious.current;
      const lost=()=>{
        pose.current=null;if(!firstReference.current)stableTarget.current=null;setPoseAvailable(false);setVisualTrackingLost(true);
        if(visualModeRef.current&&!hasAnchor&&!hasPriorFrames)visualPrevious.current=null;
      };
      if(features.keypoints.length<12){lost();return;}
      let rotation:Mat3=[1,0,0,0,1,0,0,0,1];
      if(previous){
        const matches=matchFeatureSets(previous.features,features,68,.85);
        const estimate=estimateRotationRansac(previous.features,features,matches,lens.current.hfovDeg,lens.current.hfovDeg,0,0,80,2.2);
        if(estimate.inlierCount<8||estimate.inlierCount/matches.length<.62||estimate.confidence<.36||estimate.meanErrorDeg>1.7||rotationGeodesicAngleDeg([1,0,0,0,1,0,0,0,1],estimate.rotAtoB)>24){lost();return;}
        rotation=orthonormalizeMat3(multiplyMat3(previous.rotation,transposeMat3(estimate.rotAtoB)));
      }else if(hasAnchor||hasPriorFrames){lost();return;}
      if(!visualModeRef.current){
        // A matched reference carries the last hardware pose into the same coordinate system.
        if(!previous)return;
        enableVisualMode(true);
      }
      visualPrevious.current={features,rotation};
      const angles=rotMatrixToEuler(rotation);
      acceptPose({...angles,worldYawDeg:0,rotCamToWorld:rotation},'visual');
    },200);
    return()=>window.clearInterval(timer);
  },[stage]);
  const startOffset=()=>{
    if(!running.current||frameTask.current||pendingRef.current||viewpointRef.current!=='primary'||capturedTargetsRef.current.size<slotsRef.current.length)return;
    viewpointRef.current='offset';setViewpoint('offset');
    const nextSlots=primarySlotsRef.current.filter((slot)=>slot.ring==='horizon'||((slot.ring==='upper'||slot.ring==='lower')&&Number(slot.id.split('_')[1])%2===0)||slot.id==='zenith_0'||slot.id==='nadir_0');
    slotsRef.current=nextSlots;setSlots(nextSlots);capturedTargetsRef.current=new Set();setCapturedTargets([]);
    lastHash.current='';stableTarget.current=null;
    setStatus('در موقعیت دوم ثابت بایستید و همان جهت‌ها را دوباره ثبت کنید؛ محل دوربین را در این دور تغییر ندهید.');
  };
  const discardDoor=()=>{if(doorDraft)URL.revokeObjectURL(doorDraft.url);setDoorDraft(null);doorBusyRef.current=false;};
  function commitStart(tap:{x:number;y:number}){
    const v=video.current;
    if(!running.current||guideOrigin.current!==null||pendingRef.current||!v)return;
    if(v.readyState<2||!v.videoWidth||!v.videoHeight){queuedStart.current=tap;setStatus('نقطه انتخاب شد؛ منتظر اولین تصویر دوربین...');return;}
    const rect=v.getBoundingClientRect();
    const scale=Math.max(rect.width/v.videoWidth,rect.height/v.videoHeight),width=v.videoWidth*scale,height=v.videoHeight*scale;
    const point=imagePoint(rect.left+rect.width*tap.x,rect.top+rect.height*tap.y,{left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-height)/2,width,height},v.videoWidth,v.videoHeight);
    if(!point){setStatus('روی خود تصویر دوربین بزنید.');return;}
    let p=pose.current&&performance.now()-pose.current.time<2200?pose.current:null;
    const firstCapture=(manifestRef.current?.frames.length||0)===0;
    if(!p){
      if(!firstCapture){queuedStart.current=tap;setStatus('نقطه انتخاب شد؛ منتظر بازیابی جهت فضا...');return;}
      // The first real camera image is the relative coordinate origin, not a fictional sensor reading.
      enableVisualMode();const rotation:Mat3=[1,0,0,0,1,0,0,0,1];
      try{const features=readVisualFeatures(v);if(features)visualPrevious.current={features,rotation};}catch{}
      p={rotation,yaw:0,pitch:0,roll:0,velocity:0,time:performance.now()};
      pose.current=p;orientationSource.current='visual';
      // Center selection needs no movement; capture the reference only after the actual image is steady.
      if(Math.hypot(tap.x-.5,tap.y-.5)<.055){const fingerprint=readFingerprint(v);if(fingerprint)firstReference.current={rotation,fingerprint};}
    }
    if(firstCapture&&Math.hypot(tap.x-.5,tap.y-.5)<.055){const fingerprint=readFingerprint(v);if(fingerprint)firstReference.current={rotation:p.rotation,fingerprint};}
    const frame=createGuideFrame(p.rotation,point.x,point.y,lens.current.hfovDeg,lens.current.vfovDeg);
    guideFrame.current=frame;guideOrigin.current=0;
    setGuidePose({yaw:p.yaw,pitch:p.pitch,roll:p.roll});stableTarget.current=null;setHoldProgress(0);setAnchorSelected(true);setPoseAvailable(true);setVisualTrackingLost(false);
    setStatus('نقطه اول انتخاب شد؛ نقطه زرد را داخل حلقه نگه دارید.');
  }
  const chooseStart=(e?:MouseEvent<HTMLVideoElement>)=>{
    const v=video.current;if(!v||!running.current||guideOrigin.current!==null)return;
    const rect=v.getBoundingClientRect();
    const tap=e?{x:(e.clientX-rect.left)/Math.max(1,rect.width),y:(e.clientY-rect.top)/Math.max(1,rect.height)}:{x:.5,y:.5};
    commitStart(tap);
  };
  const markDoor=async(e?:MouseEvent<HTMLVideoElement>)=>{
    if(!running.current||pendingRef.current||doorBusyRef.current||!video.current||video.current.readyState<2)return;
    if(viewpointRef.current!=='offset'||capturedTargetsRef.current.size<slotsRef.current.length){setStatus('ابتدا دور اول و سپس تصویربرداری از موقعیت دوم را تکمیل کنید.');return;}
    const v=video.current,rect=v.getBoundingClientRect();
    const displayScale=Math.max(rect.width/v.videoWidth,rect.height/v.videoHeight),width=v.videoWidth*displayScale,height=v.videoHeight*displayScale;
    const point=imagePoint(e?.clientX??rect.left+rect.width/2,e?.clientY??rect.top+rect.height/2,{left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-height)/2,width,height},v.videoWidth,v.videoHeight);
    if(!point)return;
    const {x,y}=point;
    doorBusyRef.current=true;
    const p=pose.current&&performance.now()-pose.current.time<1800?pose.current:null;
    const heading=p?doorDirection(x,y,p.rotation,lens.current.hfovDeg,lens.current.vfovDeg):null;
    const c=document.createElement('canvas'),scale=Math.min(1,1600/Math.max(v.videoWidth,v.videoHeight));
    c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
    const ctx=c.getContext('2d');if(!ctx){doorBusyRef.current=false;return;}
    ctx.drawImage(v,0,0,c.width,c.height);
    try{
      const blob=await jpeg(c);
      if(!running.current){doorBusyRef.current=false;return;}
      setDoorDraft({blob,url:URL.createObjectURL(blob),x,y,time:Math.round(performance.now()-elapsedStart.current),sourceId:activeRoomRef.current,yaw:heading?.yaw??null,pitch:heading?.pitch??null});
      setTargetPreset(activeRoomRef.current===ROOT_ROOM.id?'hallway':'bedroom');setTargetRoomName(activeRoomRef.current===ROOT_ROOM.id?'پذیرایی':'اتاق خواب');setSameSpace(!e);
    }catch{doorBusyRef.current=false;setError('ثبت درگاه ممکن نشد؛ دوباره روی درب بزنید.');}
  };
  const createDoor=async()=>{
    if(!doorDraft||doorSaving||!manifestRef.current)return;
    setDoorSaving(true);setError('');
    try{
      const m=manifestRef.current,sourceRoom=(m.rooms||[]).find(r=>r.id===doorDraft.sourceId)||ROOT_ROOM,roomId='station-'+freshId(),id='door-'+freshId(),anchorKey='one-take:'+m.id+':door:'+id;
      const choice=ROOM_CHOICES.find(c=>c.preset===targetPreset)||ROOM_CHOICES[0];
      const same=(m.rooms||[]).filter(r=>r.preset===choice.preset).length;
      const room:Room={id:roomId,name:sameSpace?sourceRoom.name.split(' · ')[0]+' · ایستگاه '+((m.rooms||[]).length+1):(targetRoomName.trim()||choice.name)+(same?' '+(same+1):''),preset:sameSpace?sourceRoom.preset:choice.preset,enteredAt:doorDraft.time};
      const door:Door={id,sourceId:doorDraft.sourceId,targetId:roomId,anchorKey,time:doorDraft.time,ground:sameSpace,x:doorDraft.x,y:doorDraft.y,yaw:doorDraft.yaw,pitch:doorDraft.pitch};
      await enqueue(old=>({...old,rooms:[...(old.rooms||[ROOT_ROOM]),room],doors:[...(old.doors||[]),door]}),record(projectId,anchorKey,doorDraft.blob));
      pendingRef.current=door;setPendingEntry(door);
      discardDoor();setStatus('آرام از درگاه عبور کنید؛ برای اتصال تصویری، دست‌کم دو فریم واضح از مسیر لازم است.');
    }catch(err){setError(err instanceof Error?err.message:'درگاه ذخیره نشد.');}finally{setDoorSaving(false);}
  };
  const arrive=async()=>{
    const door=pendingRef.current;
    if(!door||storageFailed.current||arrivingRef.current||!running.current||!canConfirmArrival(manifestRef.current?.frames||[],door))return;
    arrivingRef.current=true;
    stableTarget.current=null;
    await frameTask.current?.catch(()=>{});
    if(!running.current||pendingRef.current!==door){arrivingRef.current=false;return;}
    const time=Math.round(performance.now()-elapsedStart.current);
    try{
      await enqueue(old=>({...old,activeRoomId:door.targetId,rooms:(old.rooms||[]).map(r=>r.id===door.targetId&&r.enteredAt===door.time?{...r,enteredAt:time}:r),doors:(old.doors||[]).map(d=>d.id===door.id?{...d,arrivalTime:time}:d)}));
      activeRoomRef.current=door.targetId;pendingRef.current=null;setPendingEntry(null);lastHash.current='';
      guideOrigin.current=null;guideFrame.current=null;queuedStart.current=null;firstReference.current=null;setAnchorSelected(false);setGuidePose({yaw:0,pitch:0,roll:0});capturedTargetsRef.current=new Set();setCapturedTargets([]);stableTarget.current=null;
      viewpointRef.current='primary';setViewpoint('primary');slotsRef.current=primarySlotsRef.current;setSlots(primarySlotsRef.current);
      setStatus('در مرکز فضای جدید بایستید و روی نقطه شروع در تصویر لمس کنید.');
    }catch(err){pendingRef.current=door;setError(err instanceof Error?err.message:'ثبت مقصد ناموفق بود.');}finally{arrivingRef.current=false;}
  };
  const finish=async()=>{
    if(busy)return;
    setBusy(true);running.current=false;setRecording(false);setStatus('در حال ذخیره عکس‌های ثبت‌شده...');
    try{
      stableTarget.current=null;
      await frameTask.current?.catch(()=>{});
      await writeQueue.current;
      if(!storageFailed.current)await enqueue(m=>({...m,stopped:true,durationMs:Math.round(performance.now()-elapsedStart.current)}));
      const final=manifestRef.current;if(final)onLocalDraftSaved?.({rooms:final.rooms?.length||1,frames:final.frames.length});
      setStatus(storageFailed.current?'عکس‌های ذخیره‌شده بازیابی می‌شوند.':'اسکن روی همین دستگاه ذخیره شد.');
    }catch(err){setError(err instanceof Error?err.message:'ذخیره نهایی ناموفق بود.');}
    finally{discardDoor();pendingRef.current=null;setPendingEntry(null);stream.current?.getTracks().forEach(t=>t.stop());setStage('review');setBusy(false);if((manifestRef.current?.frames.length||0)>=3){window.setTimeout(()=>{void buildSpatial();},250);}}
  };
  finishRef.current=finish;
  useEffect(()=>{
    if(stage!=='capture')return;
    const timer=window.setInterval(()=>{
      const nowMs=performance.now(),time=Math.round(nowMs-elapsedStart.current);
      if(!running.current||!video.current||video.current.readyState<2||frameTask.current)return;
      if((manifestRef.current?.frames.length||0)>=480||time>30*60*1000){running.current=false;setStatus('حد ثبت این برداشت رسید؛ در حال ذخیره...');void finishRef.current();return;}
      const run=async()=>{
        const v=video.current;if(!v||!running.current)return;
        let currentPose=pose.current&&nowMs-pose.current.time<2200?pose.current:null;
        const reference=firstReference.current;
        const referenceOnly=!!reference&&capturedTargetsRef.current.size===0&&(!currentPose||visualModeRef.current);
        if(referenceOnly&&reference){const fingerprint=readFingerprint(v);if(fingerprint&&startFrameDifference(reference.fingerprint,fingerprint)<=6){const angles=rotMatrixToEuler(reference.rotation);currentPose={rotation:reference.rotation,yaw:angles.yawDeg,pitch:angles.pitchDeg,roll:angles.rollDeg,velocity:0,time:nowMs};}else if(!currentPose){stableTarget.current=null;setHoldProgress(0);setStatus('برای ثبت عکس اول، به همان کادر برگردید و گوشی را ثابت نگه دارید.');return;}}
        if(!currentPose){stableTarget.current=null;setPoseAvailable(false);if(!visualModeRef.current&&!sensorRequesting.current)setSensorState(old=>old==='ready'?'unavailable':old);return;}
        setPoseAvailable(true);
        const transitionPending=Boolean(pendingRef.current&&!doorBusyRef.current&&!arrivingRef.current);
        const roomId=activeRoomRef.current,transition=transitionPending,targetSet=capturedTargetsRef.current,pass=viewpointRef.current;
        if(doorBusyRef.current||arrivingRef.current){stableTarget.current=null;return;}
        if(transition&&pendingRef.current&&countTransitionFrames(manifestRef.current?.frames||[],pendingRef.current)>=8)return;
        if(!canCaptureGuided(guideOrigin.current,transition)){stableTarget.current=null;return;}
        if(!transition&&targetSet.size>=slotsRef.current.length){stableTarget.current=null;return;}
        const target=slotsRef.current.find(slot=>!targetSet.has(slot.id));
        const projection=target&&guideFrame.current?projectGuideFramePoint(guideFrame.current,target.yawDeg,target.pitchDeg,currentPose.rotation,viewportFor(v)):null;
        const directionKey=!transition&&target&&projection?.aligned?target.id:'unknown';
        const newTarget=directionKey!=='unknown'&&!targetSet.has(directionKey);
        // No expensive image analysis while the phone is outside the actual on-screen reticle.
        if(!transition&&!newTarget){stableTarget.current=null;setHoldProgress(0);setStatus('گوشی را به سمت نقطه زرد حرکت دهید.');return;}
        const maxVelocity=transition?10:14;
        if(currentPose.velocity>maxVelocity){stableTarget.current=null;setHoldProgress(0);setStatus('گوشی را یک لحظه ثابت نگه دارید.');return;}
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
        const {metrics}=analyzeFrameQuality(rgba,b.width,b.height,currentPose.velocity);
        if(metrics.sharpnessScore<18&&!(referenceOnly&&metrics.blankWallRisk&&metrics.sharpnessScore>=8)){
          stableTarget.current=null;setHoldProgress(0);
          setStatus('تصویر هنوز واضح نیست؛ فوکوس دوربین را ثابت نگه دارید و کمی صبر کنید.');
          return;
        }
        if(metrics.stabilityScore<80||currentPose.velocity>14){
          stableTarget.current=null;setHoldProgress(0);
          setStatus('لرزش یا حرکت تشخیص داده شد؛ عکس فقط پس از ثابت‌شدن گوشی گرفته می‌شود.');
          return;
        }
        if(metrics.underexposedRatio>0.65||metrics.overexposedRatio>0.65||metrics.lumaMean<32||metrics.lumaMean>238){
          stableTarget.current=null;setHoldProgress(0);
          setStatus('نور تصویر برای ثبت مناسب نیست؛ گوشی را کمی به سمت فضای روشن‌تر بگیرید.');
          return;
        }
        const changed=!lastHash.current||dHashHammingDistance(lastHash.current,metrics.dHash||'')>4;
        if(transition){
          const stableId='transition:'+roomId;
          const hold=updateCaptureHold(stableTarget.current,stableId,nowMs,900);
          stableTarget.current=hold.hold;
          if(!hold.ready){setStatus('در مسیر درگاه مکث کنید؛ پس از ثابت‌شدن گوشی یک عکس از مسیر ذخیره می‌شود.');return;}
          if(time-lastCaptured.current<900||!changed)return;
          const m=manifestRef.current;if(!m)return;
          const image=await jpeg(c);
          if(!running.current||!pendingRef.current||arrivingRef.current||activeRoomRef.current!==roomId)return;
          const key='one-take:'+m.id+':transition:'+freshId();
          const meta:RoomFrame={key,timestampMs:time,width:c.width,height:c.height,hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg,poseSource:visualModeRef.current?'visual':'sensor',rotation:currentPose.rotation,pitch:currentPose.pitch,yaw:currentPose.yaw,roll:currentPose.roll,sharpness:metrics.sharpnessScore,roomId,transition:true,metrics};
          await enqueue(old=>({...old,frames:[...old.frames,meta],durationMs:time}),record(projectId,key,image));
          lastHash.current=metrics.dHash||'';lastCaptured.current=time;stableTarget.current=null;
          const door=pendingRef.current;
          if(door&&canConfirmArrival(manifestRef.current?.frames||[],door))setStatus('تصاویر مسیر ثبت شد؛ فقط پس از رسیدن به مرکز فضای بعدی، ورود را تأیید کنید.');
          else setStatus('عکس واضح مسیر ذخیره شد؛ آرام جلو بروید و در نقطه بعد مکث کنید.');
          return;
        }
        const hold=updateCaptureHold(stableTarget.current,directionKey,nowMs,700);
        stableTarget.current=hold.hold;
        setHoldProgress(Math.min(1,(nowMs-hold.hold.since)/700));
        if(!hold.ready){setStatus('ثابت بمانید؛ عکس خودکار ثبت می‌شود.');return;}
        if(time-lastCaptured.current<500)return;
        // A confirmed new world target is distinct even if two plain walls look similar.
        const m=manifestRef.current;if(!m)return;
        const image=await jpeg(c);
        if(!running.current||targetSet!==capturedTargetsRef.current||targetSet.has(directionKey)||activeRoomRef.current!==roomId||pendingRef.current||doorBusyRef.current)return;
        const key='one-take:'+m.id+':frame:'+freshId();
        const meta:RoomFrame={key,timestampMs:time,width:c.width,height:c.height,hfov:lens.current.hfovDeg,vfov:lens.current.vfovDeg,poseSource:visualModeRef.current?'visual':'sensor',rotation:currentPose.rotation,pitch:currentPose.pitch,yaw:currentPose.yaw,roll:currentPose.roll,sharpness:metrics.sharpnessScore,doorway:findOpeningCandidate(rgba,b.width,b.height),roomId,transition:false,slotId:directionKey,viewpoint:pass,metrics};
        await enqueue(old=>({...old,frames:[...old.frames,meta],durationMs:time}),record(projectId,key,image));
        if(targetSet===capturedTargetsRef.current){
          lastHash.current=metrics.dHash||'';lastCaptured.current=time;stableTarget.current=null;
          targetSet.add(directionKey);setCapturedTargets(Array.from(targetSet));setHoldProgress(0);firstReference.current=null;
          if(!pendingRef.current&&!doorBusyRef.current)setStatus(targetSet.size===slotsRef.current.length?(pass==='primary'?'دور اول کامل شد. در مسیر امن یک یا دو قدم به کنار بروید و موقعیت دوم را تأیید کنید.':'ثبت دو موقعیت کامل شد؛ برای فضای بعدی درگاه را انتخاب کنید.'):'عکس واضح ذخیره شد؛ نقطه بعدی را دنبال کنید.');
        }
      };
      frameTask.current=run().catch(err=>{setError(err instanceof Error?err.message:'ذخیره فریم ناموفق بود.');}).finally(()=>{frameTask.current=null;});
    },320);
    return()=>window.clearInterval(timer);
  },[stage]);
  const buildSpatial=async()=>{
    const source=manifestRef.current;if(!source||spatialBusyRef.current||!mounted.current)return;
    spatialBusyRef.current=true;setBusy(true);setError('');setStatus('در حال تطبیق دو موقعیت و مثلث‌بندی سه‌بعدی...');
    try{
      const stereoPairs=selectStereoPairs(source.frames);
      const picks=[...new Map(stereoPairs.flatMap(p=>[p.primary,p.offset]).map(frame=>[frame.key,frame])).values()];
      if(picks.length<3)throw new Error('برای پیش‌نمایش فضایی، تصاویر متمایز و دارای هم‌پوشانی از چند موقعیت لازم است. تور تصویری شما محفوظ است.');
      const frames:Array<{meta:StereoFrame;blob:Blob}>=[];
      for(const meta of picks){const asset=await visionDb.getBlobAsset(meta.key);if(asset)frames.push({meta,blob:asset.blob});}
      if(frames.length<3)throw new Error('تصاویر کافی در حافظه یافت نشد.');
      const w=new Worker(new URL('../workers/stereoSpatialPreview.worker.ts',import.meta.url),{type:'module'});worker.current=w;
      const cloud=await new Promise<LocalCloud|null>((resolve,reject)=>{
        const timeout=window.setTimeout(()=>{w.terminate();worker.current=null;reject(new Error('پردازش روی این دستگاه بیش از حد طول کشید.'));},90000);
        w.onmessage=e=>{
          if(e.data.type==='progress'){setStatus('در حال تطبیق تصاویر ('+e.data.done+' از '+e.data.total+')');return;}
          clearTimeout(timeout);w.terminate();worker.current=null;
          if(e.data.type==='done')resolve(e.data.cloud);else reject(new Error(e.data.message));
        };
        w.onerror=()=>{clearTimeout(timeout);w.terminate();worker.current=null;reject(new Error('پردازش فضایی در این مرورگر در دسترس نیست.'));};
        w.postMessage({frames,doors:source.doors||[]});
      });
      if(!cloud)throw new Error('هیچ توالی چندفریمی قابل اعتماد برای بازسازی اتاق‌ها پیدا نشد. تور تصویری شما محفوظ است.');
      await enqueue(m=>({...m,cloud}));
      setMode('cloud');setStatus((cloud.roomClouds?.length||1)+' فضای بازسازی‌شده از '+(source.rooms?.length||1)+' · '+(cloud.registration?.rooms.length||1)+' فضا در مختصات مشترک · '+cloud.inliers+' نقطه سه‌بعدی · مقیاس نسبی');
    }catch(err){setError(err instanceof Error?err.message:'بازسازی ناموفق بود.');}
    finally{spatialBusyRef.current=false;setBusy(false);}
  };
  const buildRoomViews=async()=>{
    if(busy||!manifestRef.current)return;
    const source=normalizeDraft(manifestRef.current);
    setBusy(true);setError('');setStatus('در حال ساخت نمای فضاها...');
    try{
      const rooms=source.rooms!.filter(room=>room.id===ROOT_ROOM.id||(source.doors||[]).some(door=>door.targetId===room.id&&door.arrivalTime!==undefined)),buildId=freshId();
      let project=createDefaultVisionProject({id:'walkview-'+source.id+'-'+buildId,title,minimal:true});
      const entryHall=(source.doors||[]).find(d=>d.sourceId===ROOT_ROOM.id&&d.arrivalTime!==undefined&&rooms.some(r=>r.id===d.targetId&&r.preset==='hallway'))?.targetId;
      const sceneId=(roomId:string)=>roomId===ROOT_ROOM.id?'front_door':roomId===entryHall?'entrance_hall':roomId;
      const spaces=rooms.map((room,i)=>createSpaceWithDefaultNode({id:sceneId(room.id),projectId:project.id,preset:room.preset,name:room.name,orderIndex:i,isMandatoryStart:i===0,isMandatoryWorkflow:false,existsInProperty:true}));
      project={...project,spaces,activeSpaceId:spaces[0].id,activeNodeId:spaces[0].nodes[0].id,hotspots:[]};
      let ready=0;
      for(const [index,room] of rooms.entries()){
        const space=project.spaces[index],node=space.nodes[0];
        const candidates=source.frames.filter(f=>(f.roomId||ROOT_ROOM.id)===room.id&&!f.transition&&f.viewpoint!=='offset'&&f.rotation&&f.yaw!==null&&f.pitch!==null);
        const selected:RoomFrame[]=[];
        for(const candidate of [...candidates].sort((a,b)=>b.sharpness-a.sharpness)){
          const same=selected.some(f=>Math.abs(signedAngle(f.yaw!-candidate.yaw!))<8&&Math.abs(f.pitch!-candidate.pitch!)<8);
          if(!same)selected.push(candidate);
          if(selected.length>=64)break;
        }
        if(selected.length<8)continue;
        const inputs:Array<{record:VisionFrameRecord;blob:Blob}>=[];
        for(const f of selected){
          const asset=await visionDb.getBlobAsset(f.key);if(!asset)continue;
          const direction=findNearestDirectionForPose(f.yaw!,f.pitch!);
          const ring=direction==='floor'?'nadir':direction==='ceiling'?'zenith':f.pitch!>22?'upper':f.pitch!< -22?'lower':'horizon';
          const metrics=f.metrics||{sharpnessScore:f.sharpness,lumaMean:100,overexposedRatio:0,underexposedRatio:0,stabilityScore:50,angularVelocityDegPerSec:0,keypointCount:0,overlapEstimatePct:0,passed:true,warnings:[]};
          inputs.push({record:{id:f.key,projectId:project.id,spaceId:space.id,nodeId:node.id,direction,slotId:f.slotId||f.key,ring,sensorYawDeg:f.yaw!,sensorPitchDeg:f.pitch!,sensorRollDeg:f.roll||0,hfovDeg:f.hfov,vfovDeg:f.vfov,width:f.width,height:f.height,imageBlobKey:f.key,metrics,capturedAt:new Date(Date.parse(source.startedAt)+f.timestampMs).toISOString()},blob:asset.blob});
        }
        if(inputs.length<8)continue;
        const task=runPanoramaStitchJob({frames:inputs,outputWidth:2048,outputHeight:1024,preferWebP:true,onProgress:e=>setStatus('ساخت '+room.name+' · '+e.stageLabelFa+' '+Math.round(e.percent)+'٪')});
        stitchRef.current=task;
        let result;try{result=await task.promise;}catch{continue;}finally{stitchRef.current=null;}
        const panoKey=project.id+':'+room.id+':panorama',lowKey=panoKey+':low',thumbKey=panoKey+':thumb';
        await visionDb.saveBlobAssets([{...record(project.id,panoKey,result.panoramaBlob),spaceId:space.id,nodeId:node.id,kind:'panorama'},{...record(project.id,lowKey,result.lowResPanoramaBlob),spaceId:space.id,nodeId:node.id,kind:'panorama_preview'},{...record(project.id,thumbKey,result.thumbnailBlob),spaceId:space.id,nodeId:node.id,kind:'thumbnail'}]);
        const fields={panoramaBlobKey:panoKey,lowResPanoramaBlobKey:lowKey,thumbnailBlobKey:thumbKey,coverage:result.coverage,stitchDiagnostics:result.diagnostics,status:result.coverage.isComplete360?'ready_360' as const:'ready_partial' as const,confirmed:false};
        project={...project,spaces:project.spaces.map(sp=>sp.id===space.id?{...sp,...fields,nodes:[{...node,...fields}]}:sp)};
        ready++;
      }
      if(!ready||!project.spaces[0]?.nodes[0]?.panoramaBlobKey)throw new Error('ساخت تور از ایستگاه ورودی ممکن نشد. همه جهت‌ها را در یک نقطه ثابت ثبت کنید و اجازه حسگر را فعال کنید. تصاویر ثبت‌شده محفوظ هستند.');
      for(const door of source.doors||[]){
        const a=project.spaces.find(s=>s.id===sceneId(door.sourceId)),b=project.spaces.find(s=>s.id===sceneId(door.targetId));
        if(door.arrivalTime===undefined||door.yaw===null||door.pitch===null||!a?.nodes[0]?.panoramaBlobKey||!b?.nodes[0]?.panoramaBlobKey)continue;
        project=attachBidirectionalWalkEdge({project,sourceSpaceId:a.id,sourceNodeId:a.nodes[0].id,targetSpaceId:b.id,targetNodeId:b.nodes[0].id,sourceLabelFa:a.name,targetLabelFa:b.name,forwardYawDeg:door.yaw});
        project={...project,hotspots:project.hotspots.map(h=>{
          const forward=h.sourceNodeId===a.nodes[0].id&&h.targetNodeId===b.nodes[0].id;
          const reverse=h.sourceNodeId===b.nodes[0].id&&h.targetNodeId===a.nodes[0].id;
          if(!forward&&!reverse)return h;
          return {...h,...(forward?{yaw:door.yaw!,pitch:door.pitch!}:{}),...(door.ground?{kind:'ground_step' as const,pitch:-18,preserveHeading:true}:{} )};
        })};
      }
      await visionDb.saveProject(project);await enqueue(m=>({...m,roomViewProjectId:project.id}));
      setViewProject(project);setRoomViewOpen(true);setStatus(ready+' از '+rooms.length+' فضا دارای نمای تصویری است؛ بخش‌های ناقص نیازمند اسکن بیشتر هستند.');
    }catch(err){setError(err instanceof Error?err.message:'ساخت نمای فضاها ناموفق بود.');}finally{setBusy(false);}
  };
  const openRoomViews=async()=>{
    const id=manifestRef.current?.roomViewProjectId;if(!id)return;
    try{const p=viewProject?.id===id?viewProject:await visionDb.getProject(id);if(!p)throw new Error('نمای ذخیره‌شده در حافظه یافت نشد.');setViewProject(p);setRoomViewOpen(true);}catch(e){setError(e instanceof Error?e.message:'باز کردن تور ناموفق بود.');}
  };
  const approveTour=async()=>{
    if(busy||!onTourApproved)return;
    setBusy(true);setError('');
    try{
      const id=manifestRef.current?.roomViewProjectId;
      const p=viewProject?.id===id?viewProject:id?await visionDb.getProject(id):null;
      if(!p||!p.spaces.length||!p.spaces.every(sp=>sp.nodes.length>0&&sp.nodes.every(n=>n.panoramaBlobKey&&n.coverage?.isComplete360)))throw new Error('تمام ایستگاه‌ها باید پوشش ۳۶۰ کامل داشته باشند. ابتدا خروجی را بررسی و بخش ناقص را دوباره ثبت کنید.');
      if(manifestRef.current?.doors?.some(door=>door.arrivalTime===undefined))throw new Error('یک مسیر نیمه‌تمام در برداشت وجود دارد؛ مقصد آن ثبت نشده است. این برداشت فعلاً فقط پیش‌نویس است.');
      const visited=new Set<string>([p.spaces[0].nodes[0].id]);
      for(let changed=true;changed;){changed=false;for(const h of p.hotspots){if(h.sourceNodeId&&h.targetNodeId&&visited.has(h.sourceNodeId)&&!visited.has(h.targetNodeId)){visited.add(h.targetNodeId);changed=true;}}}
      if(p.spaces.some(sp=>sp.nodes.some(n=>!visited.has(n.id))))throw new Error('تمام ایستگاه‌ها باید از ورودی قابل دسترسی باشند.');
      if(!window.confirm('کیفیت همه صحنه‌ها را بررسی کرده‌اید؟ تور این ملک برای ذخیره و در صورت اعتبارسنجی، انتشار عمومی ارسال می‌شود.'))return;
      const accepted:VisionProject={...p,ownerPublishApproved:true,status:'ready',spaces:p.spaces.map(sp=>({...sp,confirmed:true,nodes:sp.nodes.map(n=>({...n,confirmed:true}))}))};
      const draft=manifestRef.current;const message=await onTourApproved(accepted,draft?{cloud:draft.cloud||null,rooms:draft.rooms||[ROOT_ROOM],doors:draft.doors||[],registeredImages:(draft.cloud?.roomClouds||[]).reduce((sum,room)=>sum+room.pairCount*2,0)}:undefined);await visionDb.saveProject(accepted);setViewProject(accepted);setStatus(message);
    }catch(e){setError(e instanceof Error?e.message:'ذخیره تور ناموفق بود.');}finally{setBusy(false);}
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
  const nextSlot=slots.find(slot=>!capturedTargets.includes(slot.id));
  const nextTarget=nextSlot?.id;
  const waitingForOffset=nextTarget===undefined&&viewpoint==='primary';
  const nextLabel=nextSlot?.labelFa||'';
  const marker=nextSlot&&video.current&&guideFrame.current?projectGuideFramePoint(guideFrame.current,nextSlot.yawDeg,nextSlot.pitchDeg,eulerToRotMatrix(guidePose.yaw,guidePose.pitch,guidePose.roll),viewportFor(video.current)):{x:50,y:50,aligned:false,distance:Infinity};
  const confirmedDoors=(manifest?.doors||[]).filter(d=>d.arrivalTime!==undefined);
  const go=(i:number)=>{const index=Math.min(frames.length-1,Math.max(0,i));if(index<0)return;setSelected(index);setSelectedRoom(frames[index].roomId||ROOT_ROOM.id);};
  const goRoom=(id:string)=>{const i=frames.findIndex(f=>(f.roomId||ROOT_ROOM.id)===id&&!f.transition);if(i>=0)go(i);setSelectedRoom(id);};
  const enterDoor=(d:Door)=>{if(d.arrivalTime===undefined)return;goRoom(d.targetId);};
  if(roomViewOpen&&viewProject)return <Suspense fallback={<div className="fixed inset-0 z-[9995] bg-[#141416] text-white flex items-center justify-center">در حال آماده‌سازی تور...</div>}><Viewer project={viewProject} editable={false} onClose={()=>setRoomViewOpen(false)} fullscreenPortal/></Suspense>;
  return createPortal(
    <div dir="rtl" data-testid="one-take-tour-studio" data-capture-version="guided-left-v6" className="fixed inset-0 z-[9995] flex flex-col overflow-hidden bg-[#090B0E] text-white">
      {stage!=='capture'&&(
        <header className="relative z-20 flex h-16 shrink-0 items-center justify-between border-b border-white/10 bg-[#0D1014] px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E56B1E] text-white"><Camera size={19}/></div>
            <div><div className="text-sm font-black tracking-wide">بام یزد <span className="text-[#E56B1E]">/ ثبت نقطه‌به‌نقطه</span></div><div className="text-[10px] text-white/45">{title}</div></div>
          </div>
          <div className="flex items-center gap-2"><span className="hidden rounded-full border border-white/10 px-3 py-1.5 text-[10px] text-white/55 sm:inline">ثبت محلی روی گوشی</span><button disabled={busy} onClick={onClose} className="rounded-full border border-white/10 p-2.5 text-white/65 transition hover:bg-white/10 hover:text-white" aria-label="بستن"><X size={18}/></button></div>
        </header>
      )}
      {stage==='loading'||stage==='start'?(
        <main className="relative flex-1 overflow-y-auto bg-[#F4F2ED] text-[#17191C]">
          <div className="mx-auto grid min-h-full w-full max-w-6xl items-center gap-8 px-4 py-8 sm:px-8 lg:grid-cols-[1.05fr_.95fr] lg:gap-14">
            <section className="order-2 space-y-6 lg:order-1">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#E56B1E]/20 bg-white px-3 py-1.5 text-[11px] font-bold text-[#B65316]"><span className="h-1.5 w-1.5 rounded-full bg-[#E56B1E]"/> استودیوی ساخت تور ملک</div>
              <div><h1 className="max-w-xl text-4xl font-black leading-[1.2] tracking-tight sm:text-5xl">خانه را ثبت کن.<br/><span className="text-[#E56B1E]">فضایش را نشان بده.</span></h1><p className="mt-4 max-w-lg text-sm leading-7 text-[#62666D]">با دوربین گوشی از ورودی شروع کن، نقطه‌های راهنما را دنبال کن و اجازه بده عکس‌های واضح به‌صورت خودکار ثبت شوند. در هر فضا دو موقعیت متفاوت ثبت می‌شود تا عمق از اختلاف منظر به دست آید؛ سپس می‌توانی درگاه اتاق بعدی را اضافه کنی.</p></div>
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <div className="rounded-2xl border border-black/5 bg-white p-3 sm:p-4"><Camera size={19} className="text-[#E56B1E]"/><div className="mt-3 text-xs font-black">عکس خودکار</div><div className="mt-1 text-[10px] leading-5 text-[#777B82]">بدون ضبط ویدیو</div></div>
                <div className="rounded-2xl border border-black/5 bg-white p-3 sm:p-4"><Footprints size={19} className="text-[#E56B1E]"/><div className="mt-3 text-xs font-black">ایستگاه‌به‌ایستگاه</div><div className="mt-1 text-[10px] leading-5 text-[#777B82]">دو موقعیت در هر فضا</div></div>
                <div className="rounded-2xl border border-black/5 bg-white p-3 sm:p-4"><CheckCircle2 size={19} className="text-[#E56B1E]"/><div className="mt-3 text-xs font-black">پیش‌نمایش</div><div className="mt-1 text-[10px] leading-5 text-[#777B82]">بررسی فضای ثبت‌شده</div></div>
              </div>
              <div className="rounded-[26px] border border-black/5 bg-white p-5 shadow-[0_20px_70px_rgba(20,25,30,.07)] sm:p-7">
                <div className="mb-5 flex items-center justify-between"><div><div className="text-xs font-black text-[#E56B1E]">مرحله ۰۱ / شروع</div><h2 className="mt-1 text-lg font-black">مشخصات اولین ایستگاه</h2></div><span className="rounded-full bg-[#FFF1E7] px-3 py-1.5 text-[10px] font-bold text-[#B65316]">ورودی ملک</span></div>
                <label className="mb-2 block text-xs font-bold text-[#555A61]" htmlFor="entry-room-name">نام نقطه شروع</label>
                <input id="entry-room-name" value={entryName} onChange={e=>setEntryName(e.target.value)} maxLength={48} className="w-full rounded-xl border border-[#E6E3DD] bg-[#FAFAF8] px-4 py-4 text-sm outline-none transition focus:border-[#E56B1E] focus:ring-4 focus:ring-[#E56B1E]/10" placeholder="مثلاً درب ورودی اصلی"/>
                <p className="mt-2 text-[11px] leading-5 text-[#858990]">این نام در نقشه فضاها و نمایش تور استفاده می‌شود.</p>
                {error&&<p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</p>}
                <p className="mt-4 rounded-xl bg-[#FAFAF8] p-3 text-xs leading-6 text-[#62666D]">راهنمای حرکت به‌صورت خودکار با حسگر گوشی یا تصویر دوربین آماده می‌شود. فقط دسترسی دوربین را بدهید.</p>
                 <button disabled={busy||stage==='loading'||!entryName.trim()} onClick={()=>void begin()} className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#E56B1E] px-5 text-sm font-black text-white shadow-lg shadow-[#E56B1E]/20 transition hover:bg-[#CF5C17] disabled:opacity-45"><Play size={18}/>{busy?'در حال آماده‌سازی دوربین...':'شروع ثبت ورودی'}</button>
              </div>
              <p className="text-center text-[10px] leading-6 text-[#888C92]">گوشی را عمودی نگه دار و وسط ورودی بایست. تصاویر روی دستگاه ذخیره می‌شوند.</p>
            </section>
            <section className="order-1 lg:order-2">
              <div className="relative mx-auto aspect-[4/4.5] max-h-[440px] w-full max-w-md overflow-hidden rounded-[32px] bg-[#171B20] p-5 text-white shadow-2xl sm:p-7">
                <div className="absolute inset-0 opacity-30" style={{backgroundImage:'linear-gradient(rgba(255,255,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.07) 1px,transparent 1px)',backgroundSize:'28px 28px'}}/>
                <div className="relative flex h-full flex-col justify-between">
                  <div className="flex items-center justify-between"><span className="text-[10px] font-bold tracking-[.2em] text-white/45">SPATIAL CAPTURE</span><span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-[10px] text-emerald-200">MOBILE FIRST</span></div>
                  <div className="relative mx-auto flex aspect-square w-[78%] items-center justify-center">
                    <div className="absolute inset-0 rounded-full border border-dashed border-white/20"/>
                    <div className="absolute inset-[13%] rounded-full border border-white/15"/>
                    <div className="absolute inset-[27%] rounded-full border border-[#E56B1E]/55"/>
                    <div className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#FACC15] shadow-[0_0_30px_8px_rgba(250,204,21,.25)]"/>
                    <span className="absolute left-[14%] top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-[#FACC15] shadow-[0_0_18px_rgba(250,204,21,.7)]"/>
                    <div className="absolute bottom-[2%] rounded-full border border-white/10 bg-black/50 px-4 py-2 text-[10px] text-white/70">هدف بعدی را به مرکز نزدیک کن</div>
                  </div>
                  <div><div className="text-2xl font-black">از یک نقطه شروع کن.</div><div className="mt-2 text-xs leading-6 text-white/55">هر فریم واضح، یک قدم به ساخت فضای قابل بازدید نزدیک‌تر است.</div></div>
                </div>
              </div>
            </section>
          </div>
        </main>
      ):stage==='capture'?(
        <main className="absolute inset-0 bg-black">
          <video ref={video} onLoadedData={()=>setVideoReady(true)} onCanPlay={()=>setVideoReady(true)} onClick={e=>{if(!anchorSelected)chooseStart(e);else if(nextTarget===undefined&&!waitingForOffset)void markDoor(e);}} muted playsInline autoPlay className="absolute inset-0 h-full w-full object-cover" aria-label="نمای زنده دوربین؛ برای شروع، نقطه‌ای روی تصویر لمس کنید"/>
          {!pendingEntry&&!doorDraft&&<div className="pointer-events-none absolute inset-0">
            {anchorSelected&&nextTarget!==undefined&&<div className={'absolute left-1/2 top-1/2 flex h-[84px] w-[84px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 shadow-[0_0_0_4px_rgba(0,0,0,.22)] '+(marker.aligned&&(poseAvailable||firstReference.current)?'border-emerald-400':'border-white/90')}><span className="h-1.5 w-1.5 rounded-full bg-white/90"/>{marker.aligned&&holdProgress>0&&<div className="absolute -bottom-3 h-1.5 w-16 overflow-hidden rounded-full bg-white/30"><div className="h-full rounded-full bg-emerald-400" style={{width:(holdProgress*100)+'%'}}/></div>}</div>}
            {anchorSelected&&nextTarget!==undefined&&<span data-testid="active-guide-target" className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-black bg-[#FACC15] shadow-[0_0_0_5px_rgba(250,204,21,.28),0_0_22px_rgba(250,204,21,.9)]" style={{left:marker.x+'%',top:marker.y+'%'}}/>}
            <div className="absolute inset-x-4 top-[max(88px,calc(env(safe-area-inset-top)+70px))] mx-auto max-w-md rounded-xl bg-black/60 px-4 py-3 text-center backdrop-blur-md">
              <div className="text-sm font-black">{!videoReady?'در حال باز کردن دوربین':!anchorSelected?'یک نقطه شروع انتخاب کنید':!poseAvailable&&!firstReference.current?'لحظه‌ای ثابت بمانید':waitingForOffset?'به موقعیت دوم بروید':nextTarget===undefined?'ثبت دو موقعیت کامل شد':marker.aligned?'ثابت بمانید؛ عکس خودکار ثبت می‌شود':'نقطه زرد را به مرکز بیاورید'}</div>
              <div className="mt-1 text-[11px] leading-5 text-white/75">{!anchorSelected?'گوشی را عمودی بگیرید و روی لبه در یا یک نقطه ثابت در ارتفاع چشم لمس کنید.':!poseAvailable&&!firstReference.current?(visualTrackingLost?'به آخرین کادر واضح برگردید.':'در حال بازیابی جهت...'):waitingForOffset?'یک یا دو قدم به کنار بروید؛ سپس رسیدن را تأیید کنید.':nextTarget===undefined?'برای ثبت درگاه، روی درب بزنید.':nextLabel+' · نقطه بعدی پس از ثبت عکس ظاهر می‌شود.'}</div>
              {anchorSelected&&<div className="mt-2 flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/25"><div className="h-full rounded-full bg-[#FACC15] transition-all" style={{width:(100*capturedTargets.length/Math.max(1,slots.length))+'%'}}/></div><span className="text-[10px] text-white/80">{capturedTargets.length}/{slots.length}</span></div>}
            </div>
          </div>}
          <div className="absolute inset-x-3 top-[max(14px,env(safe-area-inset-top))] z-30 flex items-start justify-between gap-3">
            <button disabled={busy} onClick={()=>void finish()} className="rounded-full border border-white/15 bg-black/60 p-3 backdrop-blur-xl" aria-label="پایان ثبت"><X size={18}/></button>
            <div className="rounded-2xl border border-white/10 bg-black/60 px-4 py-2 text-center backdrop-blur-xl"><div className="text-xs font-black">{currentRoom.name}</div><div className="mt-0.5 text-[10px] text-white/55">{frames.length.toLocaleString('fa-IR')} عکس · {rooms.length} فضا · {viewpoint==='primary'?'موقعیت اول':'موقعیت دوم'}</div></div>
            <span className={'mt-2 h-2.5 w-2.5 rounded-full '+(recording?'animate-pulse bg-emerald-400':'bg-white/35')}/>
          </div>
          <div className="absolute inset-x-3 bottom-[max(14px,env(safe-area-inset-bottom))] z-30 space-y-2">
            <div className="rounded-xl bg-black/65 p-2 text-center text-xs text-white/85" role="status">{visualTrackingLost?'در حال بازیابی ردیابی تصویر':visualMode?'ردیابی دوربین · حرکت آهسته':poseAvailable?'ردیابی حسگر فعال':sensorState==='requesting'?'در حال آماده‌سازی راهنمای حرکت...':'انتخاب خودکار روش ردیابی...'}</div>
             {anchorSelected&&capturedTargets.length===0&&viewpoint==='primary'&&!pendingEntry&&<button type="button" onClick={()=>{guideOrigin.current=null;guideFrame.current=null;firstReference.current=null;queuedStart.current=null;stableTarget.current=null;setHoldProgress(0);setAnchorSelected(false);setStatus('نقطه شروع دیگری انتخاب کنید.');}} className="mx-auto block rounded-lg bg-black/70 px-4 py-2 text-xs text-white">انتخاب دوباره نقطه شروع</button>}
             {videoReady&&!anchorSelected&&!pendingEntry&&<button type="button" onClick={()=>chooseStart()} className="mx-auto block w-full max-w-md rounded-xl bg-[#FACC15] p-3 text-sm font-black text-black">انتخاب مرکز تصویر به‌عنوان شروع</button>}
             <div className="mx-auto max-w-md rounded-xl border border-white/10 bg-black/65 px-4 py-3 text-center text-xs backdrop-blur-xl">{error||status}<div className="mt-1 text-[10px] text-white/55">{scanDir==='floor'?'پوشش کف':scanDir==='ceiling'?'پوشش سقف':viewpoint==='offset'?'در نقطه دوم ثابت بمانید':'در نقطه اول ثابت بمانید'}</div></div>
            <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
              <div className={'rounded-xl border p-2 text-center text-[10px] '+(floor?'border-emerald-400/30 bg-emerald-400/10 text-emerald-200':'border-white/10 bg-black/55 text-white/65')}>کف {floor?'✓':'...'}</div>
              <div className="rounded-xl border border-white/10 bg-black/55 p-2 text-center text-[10px] text-white/65">ایستگاه {rooms.length}</div>
              <div className={'rounded-xl border p-2 text-center text-[10px] '+(ceiling?'border-emerald-400/30 bg-emerald-400/10 text-emerald-200':'border-white/10 bg-black/55 text-white/65')}>سقف {ceiling?'✓':'...'}</div>
            </div>
            {!pendingEntry&&!doorDraft&&waitingForOffset&&<button type="button" onClick={startOffset} className="w-full rounded-xl bg-[#FACC15] p-3 text-sm font-black text-[#17191C]">به موقعیت دوم رسیدم</button>}
            {!pendingEntry&&!doorDraft&&nextTarget===undefined&&!waitingForOffset&&<button type="button" onClick={()=>void markDoor()} className="w-full rounded-xl border border-[#FACC15]/30 bg-[#FACC15] p-3 text-sm font-black text-[#17191C]">افزودن درگاه اتاق بعدی</button>}
            {pendingEntry&&(()=>{const transitionCount=countTransitionFrames(frames,pendingEntry);return <div className="space-y-2 rounded-xl border border-white/10 bg-black/70 p-3 text-center text-xs"><div>{transitionCount} عکس واضح مسیر ثبت شده · {transitionCount>=2?'به مرکز فضای بعدی بروید و ورود را تأیید کنید':'آرام حرکت کنید و در مسیر مکث کنید (حداقل ۲ عکس)'}</div><button type="button" disabled={transitionCount<2||busy} onClick={()=>void arrive()} className="w-full rounded-xl bg-[#FACC15] p-3 text-sm font-black text-[#17191C] disabled:opacity-40">به فضای بعدی رسیدم</button></div>})()}
            <button disabled={busy} onClick={()=>void finish()} className="w-full rounded-xl border border-white/15 bg-white/10 p-3 text-xs font-bold backdrop-blur-xl">پایان و رفتن به پیش‌نمایش</button>
          </div>
          {doorDraft&&<div className="absolute inset-0 z-50 flex flex-col justify-center gap-3 overflow-y-auto bg-[#101318]/95 p-4 backdrop-blur-xl">
            <div className="mx-auto w-full max-w-lg space-y-4 rounded-3xl border border-white/10 bg-[#171B20] p-5">
              <div className="flex items-center justify-between"><h3 className="text-lg font-black">نام‌گذاری فضای بعدی</h3><button disabled={doorSaving} onClick={discardDoor} className="rounded-full bg-white/10 p-2"><X size={18}/></button></div>
              <div className="relative mx-auto max-w-[320px]"><img src={doorDraft.url} alt="درگاه انتخاب‌شده" className="block max-h-[26vh] w-full rounded-2xl object-contain"/><span className="absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#FACC15] text-center text-xl font-black leading-9 text-black" style={{left:(doorDraft.x*100)+'%',top:(doorDraft.y*100)+'%'}}>+</span></div>
              <label className="block text-xs font-bold text-white/65" htmlFor="next-room-name">نام اتاق جدید</label><input id="next-room-name" value={targetRoomName} onChange={e=>setTargetRoomName(e.target.value)} maxLength={48} className="w-full rounded-xl border border-white/15 bg-black/30 p-3 text-sm outline-none focus:border-[#FACC15]" placeholder="مثلاً اتاق خواب اصلی"/>
              <div className="grid grid-cols-2 gap-2">{ROOM_CHOICES.map(room=><button type="button" key={room.preset} onClick={()=>{setTargetPreset(room.preset);setTargetRoomName(room.name);setSameSpace(false);}} className={'rounded-xl p-3 text-xs font-bold '+(!sameSpace&&targetPreset===room.preset?'bg-[#FACC15] text-black':'bg-white/10 text-white')}>{room.name}</button>)}</div>
              <button type="button" onClick={()=>setSameSpace(true)} className={'w-full rounded-xl p-3 text-xs font-bold '+(sameSpace?'bg-[#FACC15] text-black':'bg-white/10')}>ایستگاه جدید در همین فضا</button>
              <button onClick={()=>void createDoor()} disabled={doorSaving} className="w-full rounded-xl bg-[#E56B1E] p-4 text-sm font-black text-white disabled:opacity-50">{doorSaving?'در حال ثبت اتصال...':'ثبت درگاه و ساخت ایستگاه بعدی'}</button>
            </div>
          </div>}
        </main>
      ):(
        <main className="flex-1 overflow-y-auto bg-[#F4F2ED] text-[#17191C]">
          <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-7 sm:py-7">
            <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="text-[10px] font-black tracking-[.18em] text-[#E56B1E]">YOUR PROPERTY / SPACES</div><h1 className="mt-1 text-2xl font-black sm:text-3xl">پیش‌نمایش برداشت</h1><p className="mt-1 text-xs text-[#73777E]">{rooms.length} فضا · {frames.length} عکس تأییدشده · {status}</p></div><div className="flex gap-2"><button disabled={busy} onClick={()=>{if(window.confirm('برداشت جدید آغاز شود؟ فایل‌های برداشت قبلی حذف نمی‌شوند.')){setStage('start');setError('');setStatus('از ورودی خانه شروع کنید.');}}} className="rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold">برداشت جدید</button><button disabled={busy} onClick={onClose} className="rounded-xl bg-[#17191C] px-4 py-2.5 text-xs font-bold text-white">بستن</button></div></div>
            {error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
            <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
              <section className="min-w-0 space-y-3">
                <div className="flex flex-wrap gap-2"><button onClick={()=>setMode('route')} className={'rounded-full px-4 py-2 text-xs font-bold '+(mode==='route'?'bg-[#17191C] text-white':'bg-white text-[#666]')}>مرور تصاویر</button><button disabled={!manifest?.cloud} onClick={()=>setMode('cloud')} className={'rounded-full px-4 py-2 text-xs font-bold disabled:opacity-40 '+(mode==='cloud'?'bg-[#17191C] text-white':'bg-white text-[#666]')}>ابرنقاط سه‌بعدی</button></div>
                {mode==='cloud'&&manifest?.cloud?<CloudView cloud={manifest.cloud} rooms={manifest.rooms}/>:<div className="overflow-hidden rounded-[26px] border border-black/5 bg-[#111318] p-2 shadow-xl">
                  {previewUrl?<img src={previewUrl} className="max-h-[55vh] min-h-[220px] w-full rounded-[20px] bg-black object-contain" alt="عکس واقعی ثبت‌شده"/>:<div className="flex min-h-[260px] items-center justify-center text-sm text-white/45">هنوز عکسی ثبت نشده است.</div>}
                  {frames.length>0&&<div className="flex items-center gap-3 px-2 py-3 text-white"><button onClick={()=>go(selected-1)} disabled={selected<=0} className="rounded-full bg-white/10 p-2 disabled:opacity-30"><ArrowRight size={18}/></button><input aria-label="انتخاب نقطه مسیر" className="flex-1 accent-[#E56B1E]" type="range" min={0} max={Math.max(0,frames.length-1)} value={selected} onChange={e=>go(Number(e.target.value))}/><button disabled={selected>=frames.length-1} onClick={()=>go(selected+1)} className="rounded-full bg-white/10 p-2 disabled:opacity-30"><ArrowLeft size={18}/></button></div>}
                  {frames.length>0&&<div className="px-3 pb-2 text-center text-[10px] text-white/45">تصویر {selected+1} از {frames.length} · {formatTime(frames[selected]?.timestampMs||0)}</div>}
                </div>}
              </section>
              <aside className="space-y-3">
                <div className="rounded-2xl border border-black/5 bg-white p-4"><div className="text-xs font-black">نقشه فضاها</div><div className="mt-3 space-y-2">{rooms.map((r,i)=><button onClick={()=>goRoom(r.id)} key={r.id} className={'flex w-full items-center justify-between rounded-xl p-3 text-right text-xs font-bold '+(selectedRoom===r.id?'bg-[#FFF0E6] text-[#B65316]':'bg-[#F4F2ED] text-[#34383E]')}><span>{i+1}. {r.name}</span><span className="text-[10px] opacity-60">{frames.filter(f=>(f.roomId||ROOT_ROOM.id)===r.id).length} عکس</span></button>)}</div></div>
                <div className="rounded-2xl border border-black/5 bg-white p-4"><div className="text-xs font-black">پوشش فضا</div><div className="mt-3 grid grid-cols-2 gap-2 text-center text-[11px]"><div className={'rounded-xl p-3 '+(floor?'bg-emerald-50 text-emerald-700':'bg-[#F4F2ED] text-[#74777D]')}>کف {floor?'ثبت شده':'نیازمند بررسی'}</div><div className={'rounded-xl p-3 '+(ceiling?'bg-emerald-50 text-emerald-700':'bg-[#F4F2ED] text-[#74777D]')}>سقف {ceiling?'ثبت شده':'نیازمند بررسی'}</div></div></div>
                {confirmedDoors.length>0&&<div className="rounded-2xl border border-black/5 bg-white p-4"><div className="text-xs font-black">درگاه‌های متصل</div><div className="mt-3 space-y-2">{confirmedDoors.map(d=><button key={d.id} onClick={()=>enterDoor(d)} className="flex w-full items-center justify-between rounded-xl bg-[#F4F2ED] p-3 text-xs font-bold"><span>{rooms.find(r=>r.id===d.sourceId)?.name||'فضا'} ← {rooms.find(r=>r.id===d.targetId)?.name||'فضای بعد'}</span><ArrowLeft size={15}/></button>)}</div></div>}
              </aside>
            </div>
            {openings.length>0&&confirmedDoors.length===0&&<div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">درگاه‌های احتمالی برای اتصال دستی: {openings.length} مورد. این تشخیص خودکار قطعی نیست.</div>}
            <div className="grid gap-2 sm:grid-cols-2">
              <button disabled={busy||frames.length<3} onClick={()=>void buildRoomViews()} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#E56B1E] px-4 text-xs font-black text-white disabled:opacity-40">{busy?'در حال پردازش...':'ساخت تور تصویری متصل'}</button>
              <button disabled={busy||frames.length<3} onClick={()=>void buildSpatial()} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-black/10 bg-white px-4 text-xs font-bold disabled:opacity-40">بازسازی سه‌بعدی از دو موقعیت</button>
              {manifest?.roomViewProjectId&&<button disabled={busy} onClick={()=>void openRoomViews()} className="rounded-xl bg-emerald-700 p-3 text-xs font-bold text-white">بازدید از تور ذخیره‌شده</button>}
              {manifest?.roomViewProjectId&&onTourApproved&&<button disabled={busy} onClick={()=>void approveTour()} className="rounded-xl bg-[#17191C] p-3 text-xs font-bold text-white">تأیید و ذخیره تور ملک</button>}
              <button disabled={busy||!frames.length} onClick={()=>void exportZip()} className="rounded-xl border border-black/10 bg-white p-3 text-xs font-bold text-[#4C5158]"><Download size={15} className="ml-1 inline"/> خروجی تصاویر و داده‌ها</button>
            </div>
            <p className="text-[10px] leading-6 text-[#858990]">مدل فضایی با اختلاف منظر واقعی ساخته می‌شود؛ فضاهایی که هم‌پوشانی هندسی کافی ندارند جدا می‌مانند. این مدل ابرنقاط نسبی است، نه مش متراکم یا اندازه‌گیری متریک.</p>
          </div>
        </main>
      )}
    </div>,
    document.body
  );
}
