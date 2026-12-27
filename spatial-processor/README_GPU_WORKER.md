# پردازشگر مستقل COLMAP + 3D Gaussian Splatting (بام یزد)

این پوشه موتور واقعی و مستقل بازسازی سه‌بعدی برای تبدیل ویدیو/فریم‌های اسکن پیوسته گوشی به مدل تعاملی **3D Gaussian Splatting (`.splat` / `.ply`)** و مسیر حرکت روی زمین (`spatial_manifest.json`) است.

## چرا روی Vercel و گوشی عادی اجرا نمی‌شود؟
1. **Vercel Serverless:** فاقد GPU/CUDA است، محدودیت حافظه (~1GB) و محدودیت زمان اجرای ۱۰ تا ۶۰ ثانیه دارد؛ در حالی که `colmap feature_extractor`، `colmap mapper` و آموزش `3D Gaussian Splatting` به GPU انویدیا (حداقل ۸ گیگابایت VRAM)، باینری‌های C++/CUDA و چند دقیقه زمان پردازش نیاز دارند.
2. **مرورگر گوشی عادی:** قدرت محاسباتی و VRAM کافی برای SfM چندده‌فریمی و بهینه‌سازی صدهزاران گاوسی سه‌بعدی را ندارد.

## پیش‌نیاز سخت‌افزاری سرور پردازشگر
- سیستم‌عامل لینوکس (Ubuntu 22.04+) با کارت گرافیک **NVIDIA CUDA** (مانند RTX 3060 12GB، RTX 3090، RTX 4090، T4 یا A10G روی سیستم شخصی یا RunPod / Vast.ai)
- نرم‌افزارهای `colmap`، `ffmpeg` و یکی از موتورهای `opensplat` یا `nerfstudio` (`ns-train splatfacto`)

## روش راه‌اندازی با Docker (پیشنهادی روی سرور GPU)
```bash
cd spatial-processor
docker build -f Dockerfile.cuda -t bamyazd-spatial-worker .
docker run --gpus all -p 8787:8787 \
  -e SPATIAL_3D_WEBHOOK_SECRET="long-random-webhook-secret" \
  -e SPATIAL_3D_WORKER_API_KEY="different-long-random-worker-key" \
  -v /data/spatial-jobs:/tmp/bamyazd_spatial_jobs \
  bamyazd-spatial-worker
```

سپس در محیط سرور اصلی بام یزد (`server.ts`) متغیر محیطی زیر را تنظیم کنید:
```bash
SPATIAL_3D_GPU_ENDPOINT=https://your-gpu-server-domain:8787
SPATIAL_3D_WEBHOOK_SECRET=the-same-long-random-webhook-secret
SPATIAL_3D_WORKER_API_KEY=the-same-long-random-worker-key
```

## اجرای مستقیم روی یک اسکن واقعی (CLI)
اگر بسته `spatial-bundle-*.zip` را از گوشی دانلود کرده‌اید یا ویدیوی راه رفتن در اتاق را دارید:
```bash
cd spatial-processor
python3 reconstruct_pipeline.py --check
python3 reconstruct_pipeline.py \
  --workspace ./room_scan_01 \
  --video ./room_walkthrough.mp4 \
  --manifest ./walkthrough_manifest.json \
  --iterations 7000
```
خروجی نهایی در مسیر `./room_scan_01/output/` شامل فایل‌های `scene.splat`، `point_cloud.ply` و `spatial_manifest.json` تولید می‌شود که مستقیماً در نمایشگر سه‌بعدی سایت قابل بارگذاری و بازدید است.


## Security requirements
- The GPU worker refuses job submission and status polling unless the X-Worker-Key header matches SPATIAL_3D_WORKER_API_KEY.
- The worker refuses job submission and callback delivery unless SPATIAL_3D_WEBHOOK_SECRET is configured.
- Configure both secrets on the application server and the GPU worker. Use two different, high-entropy values; never commit them to Git.
- The worker health endpoint reports capabilities but does not expose job payloads.
