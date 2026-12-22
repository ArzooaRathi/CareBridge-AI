import {consumeInvite} from './database.ts';
import {addRequest,redeem,decideConnection,notifyConnections,observeConnections} from './connections.ts';
import express,{type Express,type Request,type Response,type RequestHandler} from 'express';
import {randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {db,one,digest,token,transaction,emptyChart,emailAddress,invite,type Account} from './database.ts';
import type {UserRole} from '../src/types/carebridge.ts';

const production=process.env.NODE_ENV==='production';
const cookie=production?'__Host-carebridge':'carebridge_dev';
const lifetime=8*3600000;
const idle=30*60000;
const options={httpOnly:true,sameSite:'strict' as const,secure:production,path:'/'};
const roleOf=(role:unknown)=>role==='doctor'?'clinician':role==='patient'||role==='caregiver'?role:null;
const field=(v:unknown,max=120)=>typeof v==='string' && v.trim().length<=max && !/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
function derive(password:string,salt:string) {
  return new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024},
    (error,hash)=>error?reject(error):resolve(hash)));
}
function sessionId(req:Request) {
  const value=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
  return digest(value || '');
}
export function identify(req:Request) {
  const now=Date.now();
  const key=sessionId(req);
  const account=one<Account>(`SELECT a.id,a.fullName,a.email,a.phone,a.role,a.status FROM accounts a JOIN sessions s ON a.id=s.account
    WHERE s.digest=? AND s.expires>? AND s.lastSeen>? AND a.status='active' AND (a.role!='clinician' OR a.verifiedAt IS NOT NULL)`,key,now,now-idle);
  if(account && !req.originalUrl.startsWith('/api/auth/session')) db.prepare('UPDATE sessions SET lastSeen=? WHERE digest=?').run(now,key);
  return account;
}
function profile(user:Account) {
  const patients=db.prepare(`SELECT a.id,a.fullName FROM accounts a JOIN grants g ON a.id=g.patient
    WHERE g.member=? AND g.approved=1 AND g.closed IS NULL AND a.status='active'`).all(user.id);
  // Never disclose patient identifiers for pending or closed requests.
  const requests=user.role==='caregiver'?db.prepare(`SELECT requestedAt,coalesce(closed,'pending') AS status
    FROM grants WHERE member=? AND approved=0 ORDER BY requestedAt DESC`).all(user.id):[];
  return {id:user.id,fullName:user.fullName,email:user.email,role:user.role,patients,requests};
}
export function fail(res:Response,status:number,error:string){res.status(status).json({error});}
const limits=new Map<string,{until:number;count:number}>();
function limited(key:string,max:number) {
  const now=Date.now();
  if(limits.size>5000) for(const [k,v] of limits) if(v.until<=now) limits.delete(k);
  let counter=limits.get(key);
  if(!counter || counter.until<=now) {
    counter={until:now+600000,count:0};
    limits.set(key,counter);
  }
  return ++counter.count>max;
}
let busy=0;
async function authenticate(req:Request,res:Response,register:boolean,resubmit=false) {
  const body=req.body??{};
  const email=emailAddress(body.email);
  const originalEmail=resubmit?emailAddress(body.originalEmail):email;
  if(resubmit&&(!originalEmail||body.role!=='doctor'))return fail(res,400,'Enter your registered doctor email.');
  const role=roleOf(body.role);
  const password=body.password;
  if(limited('ip:'+req.ip,60)|| (originalEmail && limited('email:'+originalEmail,12)) ||busy>=4)
    return fail(res,429,'Too many attempts. Please try again later.');
  if(!email||!role||typeof password!=='string'||!password.trim()||password.length>256)
    return fail(res,400,'Enter a valid email, password and account type.');
  busy++;
  try {
    if(register){
      const fullName=field(body.fullName);
      const phone=field(body.phone,32).replace(/ /g,'');
      if(fullName.length<2||!/^\+?\d{7,15}$/.test(phone)||password.length<15||body.confirm!==password)
        return fail(res,400,'Check your name, phone and matching passwords of 15 to 256 characters.');
      const authority=role==='clinician'?field(body.authority).toUpperCase():null;
      const registration=role==='clinician'?field(body.registration,64).toUpperCase():null;
      const specialization=role==='clinician'?field(body.specialization):null;
      if(role==='clinician' && (!authority||!registration||!specialization||
          !/\p{L}/u.test(fullName)||!/^.*\p{L}.*$/u.test(authority)||!/\p{L}/u.test(specialization)||
          !/[\p{L}\p{N}]/u.test(registration)))
        return fail(res,400,'Check the name, medical council, registration number and specialization.');
      if(resubmit){
        const row=one<Account & {rejectedAt:number}>("SELECT * FROM accounts WHERE email=? AND role='clinician' AND status='pending' AND rejectedAt IS NOT NULL",originalEmail);
        const [,salt,expected]=row?.passwordHash.split(':')??['',token(),'0'.repeat(128)];
        const matches=timingSafeEqual(await derive(password,salt),Buffer.from(expected,'hex'));
        if(!row||!matches)return fail(res,403,'Check the existing password and application status.');
        try{
          const result=db.prepare(`UPDATE accounts SET fullName=?,email=?,phone=?,authority=?,registration=?,specialization=?,
            rejectedAt=NULL,rejectionReason=NULL,verifiedAt=NULL WHERE id=? AND role='clinician' AND status='pending' AND rejectedAt=?`)
            .run(fullName,email,phone,authority,registration,specialization,row.id,row.rejectedAt);
          if(!result.changes)return fail(res,409,'Application changed. Check its status again.');
        }catch(error){
          if(error instanceof Error&&error.message.includes('UNIQUE constraint'))return fail(res,409,'Email or professional registration already in use.');
          throw error;
        }
        res.json({pending:true});return;
      }
      const key=role==='caregiver'?digest(field(body.invitation,64)):'';
      const invitation=()=>one<{patient:string|null}>('SELECT patient FROM invitations WHERE digest=? AND email=? AND role=? AND patient IS NOT NULL AND usedAt IS NULL AND cancelledAt IS NULL AND expires>?',key,email,role,Date.now());
      if(role==='caregiver'&&!invitation()) return fail(res,400,'This invitation is invalid or expired.');
      const salt=token();
      const hash='scrypt-v1:'+salt+':'+(await derive(password,salt)).toString('hex');
      const id=randomUUID();
      try {
        const patient=transaction(()=>{
          const grant=role==='caregiver'?invitation():null;
          if(role==='caregiver' && !grant) throw Error('Invalid invitation');
          db.prepare(`INSERT INTO accounts(id,email,fullName,phone,role,passwordHash,authority,registration,specialization,status)
            VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,email,fullName,phone,role,hash,authority,registration,specialization,role==='clinician'?'pending':'active');
          if(role==='patient') db.prepare('INSERT INTO charts(patient,body) VALUES(?,?)').run(id,JSON.stringify(emptyChart(fullName)));
          else if(role==='caregiver'){
              consumeInvite(key,id);
              if(!grant?.patient||!addRequest(grant.patient,id))throw Error('Invalid connection');
              return grant.patient;
          }
        });
        if(patient)notifyConnections(patient);
       } catch (error) {
        const reason=error instanceof Error ? error.message : '';
        if(reason.includes('UNIQUE constraint failed: accounts.email'))
          return fail(res,409,'This email is already registered. Log in with your existing account or use a different email.');
        if(reason.includes('UNIQUE constraint failed: accounts.authority, accounts.registration'))
          return fail(res,409,'This professional registration is already linked to an account.');
        if(reason==='Invalid invitation'||reason==='Invalid connection')
          return fail(res,400,'This invitation is no longer valid. Request a new code.');
        return fail(res,503,'Account registration is temporarily unavailable. Please try again later.');
      }
      res.status(201).json({pending:role!=='patient'});return;
    }
    const row=one<Account>('SELECT * FROM accounts WHERE email=?',email);
    const [,salt,expected]=row?.passwordHash.split(':')??['',token(),'0'.repeat(128)];
    const matches=timingSafeEqual(await derive(password,salt),Buffer.from(expected,'hex'));
    if(!row||!matches||row.role!==role) return fail(res,401,'The email, password or selected role is incorrect.');
    if(role==='clinician'){
      const rejected=one<{rejectionReason:string|null}>(`SELECT email,fullName,phone,authority,registration,specialization,rejectionReason
        FROM accounts WHERE id=? AND status='pending' AND rejectedAt IS NOT NULL`,row.id);
      if(rejected){
        res.status(403).json({error:'Rejected. Correct your details and resubmit for verification.',application:rejected});return;
      }
      if(row.status==='pending')return fail(res,403,'Pending Verification. Your application is awaiting administrator review.');
    }
    const active=one<Account>("SELECT * FROM accounts WHERE id=? AND status='active' AND (role!='clinician' OR verifiedAt IS NOT NULL)",row.id);
    if(!active) return fail(res,403,'Account access requires approval or verification.');
    const secret=token(),now=Date.now();
    db.prepare('DELETE FROM sessions WHERE digest=? OR expires<=? OR lastSeen<=?').run(sessionId(req),now,now-idle);
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(digest(secret),active.id,now+lifetime,now);
    res.cookie(cookie,secret,{...options,maxAge:lifetime}).json({user:profile(active)});
  } finally {busy--;}
}

const signedIn:RequestHandler=(req,res,next)=>{
  const user=identify(req);
  if(!user || (req.get('x-account-id') && req.get('x-account-id')!==user.id)) return fail(res,401,'Please log in.');
  res.locals.user=user;
  next();
};
export function requireRole(role:UserRole):RequestHandler {
  return (_req,res,next)=>res.locals.user.role===role?next():fail(res,403,'Access denied.');
}

export function installAuth(app:Express) {
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'});
    const configured=process.env.APP_URL;
    const hosts=['localhost','127.0.0.1','[::1]'];
    if(configured && /^https?:\/\//.test(configured))hosts.push(new URL(configured).hostname);
    if(!hosts.includes(req.hostname)) return fail(res,403,'Unknown host.');
    next();
  });
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    const site=req.get('sec-fetch-site');
    if(site && site!=='none' && site!=='same-origin') return fail(res,403,'Cross-site request blocked.');
    if(req.method!=='GET'&&req.method!=='HEAD'){
      const origin=req.get('origin');
      const expected=process.env.APP_URL && /^https?:\/\//.test(process.env.APP_URL)
        ? new URL(process.env.APP_URL).origin : (production?'https://':'http://')+req.get('host');
      if((origin && origin!==expected)||req.get('x-carebridge')!=='1')
        return fail(res,403,'Invalid request origin.');
    }
    next();
  });
  app.use('/api/auth',express.json({limit:'8kb'}));
  for(const action of ['register','login','resubmit']){
    app.post('/api/auth/'+action,(req,res,next)=>{authenticate(req,res,action!=='login',action==='resubmit').catch(next);});
  }
  app.post('/api/auth/logout',(req,res)=>{
    db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionId(req));
    res.clearCookie(cookie,options).sendStatus(204);
  });
  app.get('/api/auth/session',(req,res)=>{
    const user=identify(req);
    res.json({user:user?profile(user):null});
  });
  app.use('/api',signedIn,express.json({limit:'15mb'}));
  app.get('/api/connections/events',observeConnections);
  app.post('/api/connections',requireRole('caregiver'),(req,res)=>{
    const user:Account=res.locals.user;
    if(limited('redeem:'+user.id,20))return fail(res,429,'Too many codes. Please try again later.');
    const patient=redeem(digest(field(req.body?.invitation,64)),user);
    if(!patient)return fail(res,400,'Invalid, expired or already used invitation. Check the email and code.');
    notifyConnections(patient);
    res.status(201).json({status:'pending'});
  });
  app.use('/api/access',requireRole('patient'));
  app.post('/api/access/invitations',(req,res)=>{
    const email=emailAddress(req.body?.email);
    if(!email) return fail(res,400,'Enter a valid caregiver email.');
    if(limited('invite:'+res.locals.user.id,20)) return fail(res,429,'Please wait before inviting more caregivers.');
    if(one(`SELECT 1 FROM grants g JOIN accounts a ON a.id=g.member WHERE g.patient=? AND a.email=? AND g.closed IS NULL`,
      res.locals.user.id,email))return fail(res,409,'This connection is already pending or approved.');
    if(one("SELECT id FROM accounts WHERE email=? AND (role!='caregiver' OR status!='active')",email))
      return fail(res,400,'This email cannot receive a caregiver invitation.');
    res.json({code:invite(email,res.locals.user.id)});
  });
  app.get('/api/access',(req,res)=>{
    const members=db.prepare(`SELECT a.id,a.fullName,a.email,a.role,g.approved FROM accounts a JOIN grants g ON a.id=g.member
      WHERE g.patient=? AND g.closed IS NULL AND a.status!='revoked'`).all(res.locals.user.id);
    const invitations=db.prepare(`SELECT email,expires,usedAt,cancelledAt FROM invitations
      WHERE patient=? AND role='caregiver' ORDER BY rowid DESC`).all(res.locals.user.id);
    const closed=db.prepare(`SELECT a.email,a.role,g.closed FROM grants g JOIN accounts a ON a.id=g.member
      WHERE g.patient=? AND g.closed IS NOT NULL`).all(res.locals.user.id);
    res.json({members,invitations,closed});
  });
  app.post('/api/access/doctors',(req,res)=>{
    const doctor=one<Account>("SELECT * FROM accounts WHERE role='clinician' AND email=? AND status='active' AND verifiedAt IS NOT NULL",emailAddress(req.body?.email));
    if(!doctor) return fail(res,404,'No verified doctor found for this email.');
    db.prepare('INSERT INTO grants(patient,member,approved) VALUES(?,?,1) ON CONFLICT(patient,member) DO UPDATE SET approved=1,closed=NULL').run(res.locals.user.id,doctor.id);
    res.sendStatus(204);
  });
  app.post('/api/access/:member/:action',decideConnection);
}
