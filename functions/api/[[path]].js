// Temporary bridge for the Cloudflare preview of this same application.
// The existing Vercel API remains the source of truth for the BAM Yazd database.
// Do not use this as a replacement for a native Cloudflare backend.
const ORIGIN = "https://amlak-gules.vercel.app";
const ALLOWED_METHODS = new Set(["GET","HEAD","POST","PUT","PATCH","DELETE"]);
const SESSION_COOKIE = "bamyazd_session";
const safeHeaders = ["accept","content-type","authorization","range","if-none-match","if-modified-since"];
const responseHeaders = ["content-type","content-disposition","content-range","accept-ranges","etag","last-modified"];
function fail(status,error){
  return Response.json({error},{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}
export async function onRequest({request}){
  const u = new URL(request.url);
  const allowed = u.hostname === "bamyzd.ir" || u.hostname === "test.bamyzd.ir" || u.hostname === "bam-yazd-preview.pages.dev" || u.hostname.endsWith(".bam-yazd-preview.pages.dev");
  if (!allowed || u.protocol !== "https:" || !u.pathname.startsWith("/api/")) return fail(403,"درخواست نامعتبر است.");
  const method=request.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) return fail(405,"روش درخواست مجاز نیست.");
  const mutating = method!=="GET" && method!=="HEAD";
  // A cookie-authenticated cross-site request must never be treated as same-origin.
  if (mutating && request.headers.get("origin")!==u.origin) return fail(403,"مبدأ درخواست نامعتبر است.");
  const dest=new URL(ORIGIN);
  dest.pathname=u.pathname;
  dest.search=u.search;
  const h=new Headers();
  for(const name of safeHeaders){const value=request.headers.get(name);if(value)h.set(name,value);}
  const session=(request.headers.get("cookie")||"").split(";").map(s=>s.trim()).filter(s=>s.startsWith(SESSION_COOKIE+"="));
  if(session.length===1)h.set("cookie",session[0]);
  if(mutating)h.set("origin",dest.origin);
  try{
    const upstream=await fetch(dest,{method,headers:h,body:mutating?request.body:undefined,redirect:"manual",cache:"no-store"});
    if(upstream.status>=300 && upstream.status<400 && upstream.status!==304)return fail(502,"پاسخ غیرمنتظره سرور.");
    const headers=new Headers({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    for(const name of responseHeaders){const value=upstream.headers.get(name);if(value)headers.set(name,value);}
    const cookies=typeof upstream.headers.getSetCookie==="function"?upstream.headers.getSetCookie():typeof upstream.headers.getAll==="function"?upstream.headers.getAll("Set-Cookie"):[upstream.headers.get("Set-Cookie")].filter(Boolean);
    for(const c of cookies){if(c.startsWith(SESSION_COOKIE+"=")&&!/(?:^|;)\s*domain\s*=/i.test(c))headers.append("Set-Cookie",c);}
    return new Response(method==="HEAD"||[204,205,304].includes(upstream.status)?null:upstream.body,{status:upstream.status,headers});
  }catch{return fail(502,"ارتباط با سرور بام یزد برقرار نشد.");}
}
