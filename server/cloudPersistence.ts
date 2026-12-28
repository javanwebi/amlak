import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request, Response, NextFunction } from 'express';
import { Pool, type PoolClient } from 'pg';
import { supabaseCa } from './supabaseCa.ts';
import type { JsonDatabaseSchema } from '../src/types.ts';

export const cloudMode = process.env.VERCEL === '1' || process.env.AMLAK_CLOUD === '1';
const tables = ['users','advisors','neighborhoods','owners','properties','favorites','saved_searches','viewing_requests','contact_messages','property_reports','hero_slides','audit_logs','user_activities','virtual_tours'] as const;
interface Bucket { attempts: number; resetAt: number }
interface Context { db: JsonDatabaseSchema; original: JsonDatabaseSchema; dirty: boolean; client: PoolClient; schema: string; revoked: Map<string, number>; initialRevoked: Map<string, number>; limits: Map<string, Bucket>; initialLimits: Map<string, Bucket>; write: boolean }
const context = new AsyncLocalStorage<Context>();
export const getCloudContext = () => context.getStore();
let pool: Pool | undefined;
function connection() {
  const schema = process.env.AMLAK_DATABASE_SCHEMA;
  if (schema !== 'amlak' && schema !== 'amlak_preview') throw new Error('AMLAK_DATABASE_SCHEMA missing or invalid');
  if (process.env.VERCEL_ENV === 'production' && schema !== 'amlak') throw new Error('production database scope mismatch');
  if (process.env.VERCEL_ENV === 'preview' && schema !== 'amlak_preview') throw new Error('preview database scope mismatch');
  if (!process.env.AMLAK_DATABASE_URL || !process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) throw new Error('server database or session configuration missing');
  pool ??= new Pool({ connectionString: process.env.AMLAK_DATABASE_URL, ssl: { rejectUnauthorized: true, ca: supabaseCa }, max: 2, connectionTimeoutMillis: 8000, idleTimeoutMillis: 10000 });
  return { pool, schema };
}
const same = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);
async function snapshot(c: PoolClient, s: string): Promise<JsonDatabaseSchema> {
  const fields = tables.map(t => `'${t}', (select coalesce(jsonb_agg(payload order by payload->>'createdAt' desc nulls last,id), '[]'::jsonb) from ${s}.${t})`).join(',');
  const { rows } = await c.query(`select jsonb_build_object('meta',payload,'tables',jsonb_build_object(${fields})) as db from ${s}.app_meta where singleton=true`);
  if (!rows[0]?.db) throw new Error('database has not been seeded');
  return rows[0].db;
}
async function persist(ctx: Context, success: boolean) {
  const {client, schema, db, original} = ctx;
  if (ctx.dirty && success) {
    await client.query(`update ${schema}.app_meta set payload=$1 where singleton=true`,[db.meta]);
    for (const t of tables) {
      const before = new Map((original.tables[t] as Array<{id:string}>).map(row=>[row.id,row]));
      const after = new Map((db.tables[t] as Array<{id:string}>).map(row=>[row.id,row]));
      for (const [id,row] of after) if (!same(row,before.get(id))) await client.query(`insert into ${schema}.${t}(id,payload) values($1,$2) on conflict(id) do update set payload=excluded.payload`,[id,row]);
      for (const id of before.keys()) if (!after.has(id)) await client.query(`delete from ${schema}.${t} where id=$1`,[id]);
    }
  }
  for (const [jti,exp] of ctx.revoked) if (ctx.initialRevoked.get(jti)!==exp) await client.query(`insert into ${schema}.revoked_sessions(token_id,expires_at) values($1,to_timestamp($2/1000.0)) on conflict(token_id) do update set expires_at=excluded.expires_at`,[jti,exp]);
  for (const [key,bucket] of ctx.limits) if (!same(bucket,ctx.initialLimits.get(key))) await client.query(`insert into ${schema}.login_rate_limits(bucket_key,attempts,reset_at) values($1,$2,to_timestamp($3/1000.0)) on conflict(bucket_key) do update set attempts=excluded.attempts,reset_at=excluded.reset_at`,[key,bucket.attempts,bucket.resetAt]);
  for (const key of ctx.initialLimits.keys()) if (!ctx.limits.has(key)) await client.query(`delete from ${schema}.login_rate_limits where bucket_key=$1`,[key]);
}
export async function cloudDatabaseMiddleware(req: Request,res: Response,next: NextFunction) {
  if (!cloudMode) { next(); return; }
  let c: PoolClient | undefined;
  try {
    const {pool,schema}=connection(); c=await pool.connect();
    const write = !['GET','HEAD','OPTIONS'].includes(req.method);
    await c.query(write?'begin':'begin isolation level repeatable read read only');
    await c.query("set local statement_timeout='10000ms'; set local lock_timeout='5000ms'");
    if(write) await c.query(`select singleton from ${schema}.app_meta where singleton=true for update`);
    const db=await snapshot(c,schema);
    const revokedRows=await c.query(`select token_id,extract(epoch from expires_at)*1000 as exp from ${schema}.revoked_sessions where expires_at>now()`);
    const limitRows=await c.query(`select bucket_key,attempts,extract(epoch from reset_at)*1000 as reset_at from ${schema}.login_rate_limits where reset_at>now()`);
    const revoked = new Map<string,number>(revokedRows.rows.map(r=>[r.token_id,Number(r.exp)]));
    const limits = new Map<string,Bucket>(limitRows.rows.map(r=>[r.bucket_key,{attempts:Number(r.attempts),resetAt:Number(r.reset_at)}]));
    const ctx: Context={db,original:structuredClone(db),dirty:false,client:c,schema,revoked,initialRevoked:new Map(revoked),limits,initialLimits:structuredClone(limits),write};
    const client=c; let finished=false;
    const end=res.end.bind(res) as (...args:any[])=>Response;
    res.end=function(...args:any[]) {
      if(finished) return res;
      finished=true;
      void (async()=>{
        try {
          if(write && res.statusCode<500){await persist(ctx,res.statusCode<400);await client.query(`delete from ${schema}.revoked_sessions where expires_at<=now(); delete from ${schema}.login_rate_limits where reset_at<=now()`);}
          await client.query(res.statusCode>=500?'rollback':'commit');
          end(...args);
        } catch(e) {
          await client.query('rollback').catch(()=>{});
          console.error('amlak database commit failed',e instanceof Error?e.message:'unknown');
          if(!res.headersSent){res.statusCode=503;res.removeHeader('Content-Length');res.removeHeader('ETag');res.setHeader('Content-Type','application/json; charset=utf-8');end(JSON.stringify({error:'ذخیره اطلاعات انجام نشد. لطفاً دوباره تلاش کنید.'}));}else res.destroy();
        } finally {client.release();}
      })();
      return res;
    } as typeof res.end;
    res.once('close',()=>{if(!finished){finished=true;void client.query('rollback').catch(()=>{}).finally(()=>client.release());}});
    context.run(ctx,()=>next());
  } catch(e) {
    if(c){await c.query('rollback').catch(()=>{});c.release();}
    console.error('amlak database unavailable',e instanceof Error?e.message:'unknown');
    res.status(503).json({error:'ارتباط با دیتابیس برقرار نیست. لطفاً دوباره تلاش کنید.'});
  }
}
export async function writeImage(params:{id:string; key:string; ownerId:string; private:boolean; mime:string; content:Buffer}) {
  const c=context.getStore();if(!c?.write)throw new Error('missing write scope');
  const { rows }=await c.client.query(`select count(*)::int as n,coalesce(sum(octet_length(content)),0)::bigint as total from ${c.schema}.upload_records where owner_id=$1`,[params.ownerId]);
  if(Number(rows[0].n)>=60||Number(rows[0].total)+params.content.length>30*1024*1024)throw new Error('سقف فضای تصاویر حساب شما پر شده است.');
  await c.client.query(`insert into ${c.schema}.upload_records(id,object_key,owner_id,private,mime_type,content) values($1,$2,$3,$4,$5,$6)`,[params.id,params.key,params.ownerId,params.private,params.mime,params.content]);
}

export async function writeSpatialAsset(params:{id:string; key:string; ownerId:string; mime:string; content:Buffer}) {
  const c=context.getStore();if(!c?.write)throw new Error('missing write scope');
  const expectedMime = params.key.endsWith('.glb') ? 'model/gltf-binary' : params.key.endsWith('.json') ? 'application/json' : '';
  if (!expectedMime || params.mime !== expectedMime || !params.content.length || params.content.length > 2_500_000) {
    throw new Error('invalid spatial asset payload');
  }
  // Spatial model keys are deterministic per property, so a rescan replaces only
  // that property's previous model/manifest instead of consuming more user quota.
  await c.client.query(`delete from ${c.schema}.upload_records where object_key=$1 and private=false`,[params.key]);
  const { rows }=await c.client.query(`select count(*)::int as n,coalesce(sum(octet_length(content)),0)::bigint as total from ${c.schema}.upload_records where owner_id=$1`,[params.ownerId]);
  if(Number(rows[0].n)>=63||Number(rows[0].total)+params.content.length>35*1024*1024)throw new Error('سقف فضای مدل‌های فضایی حساب شما پر شده است.');
  await c.client.query(`insert into ${c.schema}.upload_records(id,object_key,owner_id,private,mime_type,content) values($1,$2,$3,false,$4,$5)`,[params.id,params.key,params.ownerId,params.mime,params.content]);
}

export async function readImage(key:string, privateImage:boolean) {
  const c=context.getStore();if(!c)throw new Error('missing request scope');
  const {rows}=await c.client.query(`select mime_type,content from ${c.schema}.upload_records where object_key=$1 and private=$2`,[key,privateImage]);
  return rows[0] as {mime_type:string;content:Buffer}|undefined;
}
export async function ownsImages(userId:string, urls:string[], privateImage:boolean) {
  if(!urls.length)return true;const c=context.getStore();if(!c)throw new Error('missing request scope');
  const prefix=privateImage?'/api/uploads/private/':'/api/uploads/public/';
  if(urls.some(u=>!u.startsWith(prefix)||!/^[-a-f0-9]+\.(jpg|png|webp|glb|json)$/.test(u.slice(prefix.length))))return false;
  const keys=[...new Set(urls.map(u=>u.slice(prefix.length)))];
  const {rows}=await c.client.query(`select count(*)::int as n from ${c.schema}.upload_records where owner_id=$1 and private=$2 and object_key=any($3::text[])`,[userId,privateImage,keys]);
  return rows[0].n===keys.length;
}
