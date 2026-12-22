import type {Express} from 'express';
import {randomUUID} from 'node:crypto';
import {context,scope} from './access.ts';
import {fail} from './auth.ts';
import {notifyConnections} from './connections.ts';
import {interactions} from './interactions.ts';
import {validDate} from './records.ts';

const clean=(value:unknown,max=160)=>typeof value==='string'&&value.length<=max?value.trim():'';
const list=(text:string)=>text.split(',').map(x=>x.trim()).filter(Boolean);

export function installCare(app:Express) {
  app.post('/api/emergency',scope('patient'),(req,res)=>{
    const {appState,saveState}=context(res);
    const input=req.body??{};
    const fields=['bloodGroup','allergies','conditions','primaryPhysician','emergencyContactName','emergencyContactPhone'];
    if(fields.some(key=>typeof input[key]!=='string'||input[key].length>500)||
       !['Unknown','A+','A-','B+','B-','AB+','AB-','O+','O-'].includes(input.bloodGroup)||
       (input.emergencyContactPhone && !/^[+\d ()-]{7,32}$/.test(input.emergencyContactPhone)))
      return fail(res,400,'Check your blood group and contact details.');
    Object.assign(appState.patient,{bloodGroup:input.bloodGroup,allergies:list(input.allergies),conditions:list(input.conditions),
      emergencyContactName:input.emergencyContactName.trim(),emergencyContactPhone:input.emergencyContactPhone.trim(),
      primaryPhysician:input.primaryPhysician.trim()});
    saveState(appState);res.json({state:appState});
  });
  app.post('/api/visit-notes',scope('clinician'),(req,res)=>{
    const {appState,saveState}=context(res);
    const text=clean(req.body?.text,8000);
    if(!text)return fail(res,400,'Enter a note of up to 8,000 characters.');
    appState.visitNotes=[{id:randomUUID(),text,createdAt:new Date().toISOString(),author:res.locals.user.fullName,authorId:res.locals.user.id},...appState.visitNotes??[]];
    saveState(appState);res.status(201).json({state:appState});
  });
  app.post('/api/appointments',scope('patient'),(req,res)=>{
    const {appState,saveState}=context(res);
    const {doctorName,hospital,specialty,dateTime}=req.body??{};
    if((specialty!==undefined&&(typeof specialty!=='string'||specialty.length>160))||!clean(doctorName)||!clean(hospital)||!clean(dateTime)||!validDate(dateTime.slice(0,10))||!/^.{10}T([01]\d|2[0-3]):[0-5]\d$/.test(dateTime))
      return fail(res,400,'Enter the doctor, location and appointment date and time.');
    if(appState.appointments.some(a=>a.dateTime===dateTime&&a.doctorName.toLowerCase()===clean(doctorName).toLowerCase()&&a.hospital.toLowerCase()===clean(hospital).toLowerCase()))
      return fail(res,409,'This appointment is already saved.');
    appState.appointments.push({id:randomUUID(),doctorName:clean(doctorName),hospital:clean(hospital),specialty:clean(specialty),dateTime,acknowledged:false});
    appState.appointments.sort((a,b)=>a.dateTime.localeCompare(b.dateTime));
    saveState(appState);
    for(const m of appState.careCircle)if(m.permissions.approveAppointments)notifyConnections(m.id);
    res.status(201).json({state:appState});
  });
  app.post('/api/care-updates',scope('patient'),(req,res)=>{
    const {appState,saveState}=context(res);
    const member=appState.careCircle.find(m=>m.id===req.body?.memberId && m.role==='caregiver');
    const message=clean(req.body?.message,1000);
    if(!member||!message)return fail(res,400,'Select a connected caregiver and enter an update.');
    member.updates=[{id:randomUUID(),message,sentAt:new Date().toISOString()},...member.updates??[]].slice(0,100);
    saveState(appState);notifyConnections(member.id);
    res.status(201).json({state:appState});
  });
  app.post('/api/personal-schedule',scope('patient'),(req,res)=>{
    const {appState,saveState}=context(res);
    const rows=appState.personalSchedule??=[];
    const {action,id,time,end='',today}=req.body;
    if(!validDate(today))return fail(res,400,'Check your device date.');
    if(action==='add'){
      const name=clean(req.body.name),dose=clean(req.body.dose);
      if(!name||!dose||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
         typeof end!=='string'||(end&&(!validDate(end)||end<today)))
        return fail(res,400,'Check the medicine, dose, daily time and end date.');
      if(rows.some(r=>r.name.toLowerCase()===name.toLowerCase()&&r.time===time&&(!r.end||r.end>=today)))
        return fail(res,409,'This medicine is already scheduled at that time.');
      rows.push({id:randomUUID(),name,dose,time,end,takenOn:''});
      rows.sort((a,b)=>a.time.localeCompare(b.time));
    }else{
      const row=rows.find(r=>r.id===id);
      if(!row)return fail(res,404,'Personal reminder not found.');
      if(action==='remove')rows.splice(rows.indexOf(row),1);
      else if(action==='taken'&&(!row.end||row.end>=today))row.takenOn=today;
      else if(action==='undo'&&row.takenOn===today)row.takenOn='';
      else return fail(res,400,'Check the reminder date and try again.');
    }
    saveState(appState);res.json({state:appState});
  });
  app.post('/api/reminders',scope('patient'),(req,res)=>{
    const {appState,saveState}=context(res);
    const med=appState.activeSchedule.find(m=>m.id===req.body?.medId);
    const time=req.body?.reminderTime;
    if(!med||typeof time!=='string'||!/^(([01]\d|2[0-3]):[0-5]\d)?$/.test(time))
      return fail(res,400,'Select a medicine and a valid reminder time.');
    med.reminderTime=time;
    saveState(appState);
    for(const member of appState.careCircle)if(member.permissions.viewSchedule)notifyConnections(member.id);
    res.json({state:appState});
  });
  app.post('/api/interactions',scope('patient'),async(req,res)=>{
    const {appState,authorized}=context(res);
    if(req.body?.consent!==true)return fail(res,400,'Please confirm the medicine name lookup.');
    if(appState.activeSchedule.length<2)return fail(res,400,'At least two scheduled medicines are required.');
    try{
      const report=await interactions(appState.activeSchedule.map(m=>m.name));
      if(!authorized())return fail(res,403,'Session expired.');
      res.json(report);
    } catch {fail(res,503,'The label service could not be reached. Please ask your pharmacist to review your medicines.');}
  });
}
