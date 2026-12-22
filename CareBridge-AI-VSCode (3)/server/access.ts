import type {Request,RequestHandler,Response} from 'express';
import {one,chart,writeChart,type Account} from './database.ts';
import {fail,identify} from './auth.ts';
import type {CareBridgeState,UserRole} from '../src/types/carebridge.ts';

function patientFor(req:Request,account:Account) {
  const requested=req.get('x-patient-id');
  if(account.role==='patient') return !requested||requested===account.id?account.id:null;
  if(!requested || !one('SELECT 1 FROM grants WHERE member=? AND patient=? AND approved=1 AND closed IS NULL',account.id,requested))
    return null;
  return requested;
}

export function scope(...roles:UserRole[]):RequestHandler {
  return (req,res,next)=>{
    const user:Account=res.locals.user;
    if(!roles.includes(user.role)) return fail(res,403,'This action is not available for your role.');
    const id=patientFor(req,user);
    if(!id) return fail(res,403,'Patient access is unavailable.');
    const {state,revision}=chart(id);
    const today=new Date().toLocaleDateString('sv-SE');
    for(const medicine of state.activeSchedule){
      if(medicine.lastUpdatedAt.slice(0,10)!==today)medicine.doseStatus='pending';
    }
    const authorized=()=>{
      const current=identify(req);
      return !!current && current.id===user.id && patientFor(req,current)===id;
    };
    res.locals.chart={patientId:id,authorized,appState:state,saveState:(updated:CareBridgeState)=>{
      if(!authorized()) throw Error('Access changed');
      writeChart(id,updated,revision);
    }};
    next();
  };
}
export function context(res:Response):{patientId:string;authorized:()=>boolean;appState:CareBridgeState;saveState:(s:CareBridgeState)=>void}{
  return res.locals.chart;
}
export function sharedCare(_req:Request,res:Response) {
  const {appState:s}=context(res);
  const member=s.careCircle.find(m=>m.id===res.locals.user.id);
  if(!member) return fail(res,403,'Patient access is unavailable.');
  const p=member.permissions;
  res.json({
    patientName:s.patient.name,
    access:[
      p.viewSchedule && 'Medicine schedule',
      p.approveAppointments && 'Appointments',
      p.viewSchedule && p.receiveEscalations && 'Missed-dose alerts',
      p.viewSchedule && p.exportPassport && 'Schedule history'
    ].filter(Boolean),
    medicines:p.viewSchedule?s.activeSchedule.map(({id,name,scheduledTime,reminderTime,doseStatus})=>({id,name,scheduledTime,reminderTime,doseStatus})):[],
    notifications:p.receiveEscalations?s.notifications.filter(n=>n.channel==='Escalation' && p.viewSchedule && n.recipients?.includes(member.id))
      .map(({id,channel,message,sentAt,status})=>({id,channel,message,sentAt,status})):[],
    appointments:p.approveAppointments?s.appointments.map(({id,dateTime,doctorName,specialty,hospital,acknowledged})=>({id,dateTime,doctorName,specialty,hospital,acknowledged})):[],
    records:p.exportPassport && p.viewSchedule?s.versions.map(v=>({id:v.version,title:v.version,excerpt:v.summary})):[],
    updates:member.updates??[],tasks:s.tasks.filter(t=>t.assigneeId===member.id)
      .map(({id,title,assignee,category,dueDate,completed})=>({id,title,assignee,category,dueDate,completed})),members:[{id:member.id,name:member.name,relation:member.relation}]
  });
}
