import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Camera, CircleCheck, Eye, Loader2, Play, ShieldCheck } from 'lucide-react';
import { VirtualTourViewerModal } from '../tour360/VirtualTourViewerModal';
import type { TourScene, VirtualTourRecord } from '../tour360/types';
import { makeDemoFrames, makeDemoPanorama, type DemoRoom } from '../vision360/demoFixture';
import { runPanoramaStitchJob, type RunningStitchJob } from '../vision360/workers/stitchClient';
import type { StitchProgressEvent } from '../vision360/types';
import type { StationOverlapResult } from '../vision360/workers/stationOverlap.worker';
import { visionDb } from '../vision360/storage/indexedDbStore';

const Studio = lazy(() => import('../vision360/components/BamYazdVisionStudio').then(m=>({default:m.BamYazdVisionStudio})));
const PROJECT = 'independent-vision360-demo-v1';
const RESULT_KEY = PROJECT+':worker-result';
const ROOMS: {id:DemoRoom; title:string; type:TourScene['type']; x:number;y:number}[] = [
  {id:'front_door',title:'درب ورودی',type:'entrance',x:50,y:84},
  {id:'entrance_hall',title:'هال ورودی',type:'hall',x:50,y:52},
  {id:'living_room',title:'پذیرایی',type:'living',x:50,y:18},
];
function makeTour(urls:string[]): VirtualTourRecord {
  const now=new Date().toISOString();
  const scenes:TourScene[]=ROOMS.map((r,i)=>{
    const hotspots:TourScene['hotspots']=[];
    if(i<ROOMS.length-1)hotspots.push({id:'forward-'+i,type:i===0?'enter':'navigation',kind:'room_entry',label:'ورود به '+ROOMS[i+1].title,targetSceneId:ROOMS[i+1].id,yaw:0,pitch:-2,targetYaw:0,targetPitch:0});
    if(i>0)hotspots.push({id:'back-'+i,type:'navigation',kind:'room_entry',label:'بازگشت به '+ROOMS[i-1].title,targetSceneId:ROOMS[i-1].id,yaw:180,pitch:-2,targetYaw:180,targetPitch:0});
    return {id:r.id,title:r.title,type:r.type,panoramaUrl:urls[i],previewUrl:urls[i],renderMode:'equirectangular',initialYaw:0,initialPitch:0,initialHfov:96,mapX:r.x,mapY:r.y,sourceWidth:1280,sourceHeight:640,processingStatus:'ready',hotspots};
  });
  return {id:PROJECT,propertyId:PROJECT,agencyId:'demo-only',agencyName:'آزمایش بام یزد',marketplaceVisible:false,status:'draft',captureMethod:'panorama_360',engine:'smart_panorama',propertyType:'apartment',startSceneId:'front_door',requiredScenes:ROOMS.map(r=>r.id),sceneFadeDurationMs:300,scenes,createdAt:now,updatedAt:now};
}
export function TourDemoPage(){
  const [tour,setTour]=useState<VirtualTourRecord|null>(null);
  const [opening,setOpening]=useState(false);
  const [viewer,setViewer]=useState(false);
  const [camera,setCamera]=useState(false);
  const [running,setRunning]=useState(false);
  const [progress,setProgress]=useState<StitchProgressEvent|null>(null);
  const [result,setResult]=useState<{url:string;coverage:number;verified:boolean;frames:number;issues:string[];size:number;stored:boolean;milliseconds:number}|null>(null);
  const [stationTest,setStationTest]=useState<'idle'|'running'|'pass'|'fail'>('idle');
  const [savedUrl,setSavedUrl]=useState<string|null>(null);
  const [error,setError]=useState('');
  const urls=useRef<string[]>([]);
  const jobRef=useRef<RunningStitchJob|null>(null);
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    visionDb.getBlobAsset(RESULT_KEY).then(asset=>{
      if(!alive.current||!asset?.blob)return;
      const url=URL.createObjectURL(asset.blob);urls.current.push(url);setSavedUrl(url);
    }).catch(()=>{});
    return ()=>{alive.current=false;jobRef.current?.cancel();for(const url of urls.current)URL.revokeObjectURL(url);urls.current=[];};
  },[]);
  const preview=async()=>{
    if(tour){setViewer(true);return;}
    setError('');setOpening(true);
    try{
      const items:string[]=[];
      for(const room of ROOMS){
        const {blob}=await makeDemoPanorama(room.id);
        if(!alive.current)return;
        const url=URL.createObjectURL(blob);urls.current.push(url);items.push(url);
      }
      setTour(makeTour(items));setViewer(true);
    }catch(e){if(alive.current)setError(e instanceof Error?e.message:'ساخت تور نمونه ناموفق بود.');}
    finally{if(alive.current)setOpening(false);}
  };
  const test=async()=>{
    setError('');setRunning(true);setResult(null);setProgress({stage:'decoding',stageLabelFa:'ساخت تصاویر آزمون از دوربین شبیه‌سازی‌شده',percent:4});
    try{
      const fixture=await makeDemoPanorama('living_room');
      const frames=await makeDemoFrames(fixture.image);
      if(!alive.current)return;
      const job=runPanoramaStitchJob({frames,outputWidth:1024,outputHeight:512,lensK1:0,lensK2:0,preferWebP:false,onProgress:e=>{if(alive.current)setProgress(e);}});
      jobRef.current=job;
      const output=await job.promise;
      if(!alive.current)return;
      let stored=false;
      try{
        await visionDb.saveBlobAsset({key:RESULT_KEY,projectId:PROJECT,spaceId:'living_room',kind:'panorama',mimeType:output.panoramaBlob.type,sizeBytes:output.panoramaBlob.size,blob:output.panoramaBlob,createdAt:new Date().toISOString()});
        const restored=await visionDb.getBlobAsset(RESULT_KEY);
        stored=Boolean(restored?.blob && restored.blob.size===output.panoramaBlob.size);
      }catch{stored=false;}
      if(!alive.current)return;
      const url=URL.createObjectURL(output.panoramaBlob);urls.current.push(url);setResult({url,coverage:output.coverage.coveragePercent,verified:output.coverage.isComplete360,frames:frames.length,issues:output.diagnostics.qualityIssuesFa??[],size:output.panoramaBlob.size,stored,milliseconds:output.diagnostics.durationMs});
      if(stored)setSavedUrl(url);
    }catch(e){if(alive.current)setError(e instanceof Error?e.message:'پردازش آزمایشی ناموفق بود.');}
    finally{jobRef.current=null;if(alive.current)setRunning(false);}
  };
  const testStationWorker=async()=>{
    setStationTest('running');
    const width=360,height=300;
    function texture(seed:number){const rgba=new Uint8ClampedArray(width*height*4);for(let i=0;i<rgba.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;rgba[i]=rgba[i+1]=rgba[i+2]=20+(seed>>>24)*.8;rgba[i+3]=255;}return rgba;}
    const original=texture(123),translated=new Uint8ClampedArray(original.length);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;if(x>=13&&y>=9){const j=((y-9)*width+x-13)*4;translated.set(original.subarray(j,j+4),i);}else translated[i+3]=255;}
    const matcher=new Worker(new URL('../vision360/workers/stationOverlap.worker.ts',import.meta.url),{type:'module'});
    try{
      const run=(rgba:Uint8ClampedArray)=>new Promise<StationOverlapResult|null>((resolve,reject)=>{
        const timer=window.setTimeout(()=>reject(new Error('timeout')),10000);
        matcher.onmessage=(event:MessageEvent<{best?:StationOverlapResult;error?:string}>)=>{window.clearTimeout(timer);event.data.error?reject(new Error(event.data.error)):resolve(event.data.best||null);};
        matcher.onerror=()=>{window.clearTimeout(timer);reject(new Error('worker'));};
        matcher.postMessage({current:{rgba,width,height},candidates:[{rgba:original,width,height,key:'synthetic-previous',yaw:0}]});
      });
      const same=await run(translated),different=await run(texture(12345));
      if(alive.current)setStationTest(same?.evidence.verified&&!different?'pass':'fail');
    }catch{if(alive.current)setStationTest('fail');}finally{matcher.terminate();}
  };
  const btn='inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold transition disabled:opacity-50';
  return <main dir="rtl" className="min-h-screen bg-[#f7f3eb] text-[#29241e] px-4 py-8 sm:py-12">
    <div className="mx-auto max-w-4xl space-y-5">
      <a href="/" className="text-sm text-[#876222] font-bold">بازگشت به بام یزد</a>
      <header className="rounded-3xl bg-[#2b2924] p-6 sm:p-8 text-white">
        <p className="text-[#e7c56e] text-sm font-bold flex items-center gap-2"><ShieldCheck size={18}/> محیط مستقل آزمایش</p>
        <h1 className="mt-3 text-2xl sm:text-4xl font-black">آزمایش بازدید مجازی ۳۶۰ درجه</h1>
        <p className="mt-3 text-sm leading-7 text-white/85">نمونه فضاها شبیه‌سازی‌شده‌اند، نه عکس ملک واقعی. می‌توانید حرکت بین فضاها را امتحان کنید، پردازشگر اصلی را تست کنید یا با دوربین گوشی تور شخصی بسازید. به آگهی‌های مشتری منتشر نمی‌شود.</p>
      </header>
      <section className="rounded-2xl bg-white border border-[#e5ded2] p-5 space-y-4">
        <h2 className="text-xl font-black">بازدید از تور نمونه</h2>
        <div className="grid grid-cols-3 gap-2 text-center" aria-label="فضاهای نمونه">
          {ROOMS.map((r,i)=><div key={r.id} className="rounded-xl bg-[#f3eee5] p-3 text-sm font-bold min-h-20 flex flex-col justify-center"><span className="text-[#a87314] text-lg">{i+1}</span>{r.title}</div>)}
        </div>
        <button type="button" disabled={opening||running} className={btn+' bg-[#eab941] text-[#29241e] w-full sm:w-auto'} onClick={preview}>{opening?<Loader2 size={18} className="animate-spin"/>:<Eye size={18}/>} {opening?'در حال ساخت پانورامای نمونه':'شروع بازدید سه فضای نمونه'}</button>
      </section>
      <section className="rounded-2xl bg-white border border-[#e5ded2] p-5 space-y-4">
        <h2 className="text-xl font-black">آزمون دوخت با موتور اصلی</h2>
        <p className="text-sm leading-7 text-[#6a6356]">۲۴ فریم شبیه‌سازی‌شده با زوایای متفاوت به همان Web Worker سایت ارسال می‌شود. نتیجه واقعی کنترل کیفیت، پوشش کروی و ذخیره و بازیابی در IndexedDB نمایش داده می‌شود. هیچ GPU سروری استفاده نمی‌شود.</p>
        <button type="button" disabled={running||opening} onClick={test} className={btn+' bg-[#292724] text-white'}>{running?<Loader2 className="animate-spin" size={18}/>:<Play size={18}/>} {running?'در حال پردازش':'اجرای تست پردازش'}</button>
        {progress && running && <div role="status" className="space-y-2"><p className="text-sm font-bold">{progress.stageLabelFa} — {progress.percent}٪</p><div className="h-2 overflow-hidden rounded-full bg-[#eee8dc]"><div className="h-2 bg-[#d49e26]" style={{width:progress.percent+'%'}}/></div></div>}
        {result&&<div className="space-y-3" data-testid="demo-stitch-result">
          <div className="rounded-xl border p-3 text-sm leading-7">
            <strong>{result.verified?'کنترل کیفیت: تأیید شد':'کنترل کیفیت: نیازمند اصلاح'}</strong>
            <div>پوشش: {result.coverage}٪ | {result.frames} فریم | {Math.round(result.size/1024)} کیلوبایت | {Math.round(result.milliseconds/1000)} ثانیه</div>
            <div>{result.stored?'ذخیره و خواندن مجدد از حافظه مرورگر: موفق':'ذخیره محلی تأیید نشد'}</div>
            {result.issues.map((s,i)=><p key={i} className="text-[#9b5612]">{s}</p>)}
          </div>
          <img alt="خروجی واقعی دوخت پانورامای آزمایشی" src={result.url} className="w-full aspect-[2/1] object-contain rounded-xl bg-[#ddd6c9]"/>
          <a download="bamyazd-stitch-test.jpg" href={result.url} className="text-sm font-bold text-[#86601c]">دریافت تصویر دوخته‌شده</a>
        </div>}
        {!result&&savedUrl&&<div className="rounded-xl text-sm space-y-2"><p className="flex items-center gap-2"><CircleCheck size={16}/> آخرین خروجی ذخیره‌شده دوباره از حافظه خوانده شد.</p><img src={savedUrl} alt="آخرین پانورامای ذخیره شده" className="w-full aspect-[2/1] rounded-xl object-contain"/></div>}
      </section>
      <section className="rounded-2xl bg-white border border-[#e5ded2] p-5 space-y-3">
        <h2 className="text-xl font-black">آزمون اتصال خودکار ایستگاه‌ها</h2>
        <p className="text-sm leading-7 text-[#6a6356]">پردازشگر اصلی اتصال را با دو تصویر مصنوعی دارای هم‌پوشانی و یک تصویر نامرتبط آزمایش کنید.</p>
        <button type="button" disabled={stationTest==='running'} onClick={()=>void testStationWorker()} className={btn+' bg-[#292724] text-white'}>{stationTest==='running'?'در حال بررسی...':'اجرای آزمون اتصال'}</button>
        {stationTest==='pass'&&<p role="status" className="text-green-700 font-bold">تأیید شد: تصویر مشترک پذیرفته و تصویر نامرتبط رد شد.</p>}
        {stationTest==='fail'&&<p role="alert" className="text-red-700 font-bold">آزمون اتصال موفق نبود.</p>}
      </section>
      <section className="rounded-2xl bg-white border border-[#e5ded2] p-5 space-y-4">
        <h2 className="text-xl font-black">ساخت تور با دوربین گوشی</h2>
        <p className="text-sm leading-7 text-[#6a6356]">این بخش همان استودیوی واقعی بام یزد است؛ تصویربرداری هدایت‌شده، پردازش محلی، پیش‌نمایش، و خروجی پشتیبان. پروژه آزمایشی فقط در همین مرورگر ذخیره می‌شود.</p>
        {!camera?<button type="button" onClick={()=>setCamera(true)} className={btn+' bg-[#eab941] text-[#29241e]'}><Camera size={18}/> ورود به استودیو واقعی</button>:<Suspense fallback={<p>در حال باز کردن استودیو...</p>}><Studio propertyDraftKey={PROJECT+':camera'} propertyType="apartment" propertyTitle="تور شخصی آزمایشی" isAuthenticated={false}/></Suspense>}
      </section>
      {error&&<div role="alert" className="bg-white border border-red-300 text-red-800 rounded-xl p-4 text-sm">{error}</div>}
    </div>
    {viewer&&tour&&<VirtualTourViewerModal propertyId={PROJECT} propertyTitle="تور مصنوعی آزمایشی — نه ملک واقعی" propertyType="apartment" initialTour={tour} onClose={()=>setViewer(false)}/>}
  </main>;
}
