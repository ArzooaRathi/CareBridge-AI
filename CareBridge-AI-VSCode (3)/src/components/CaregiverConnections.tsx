import {useState,type FormEvent} from 'react';
import {request,selectedPatient,type User} from '../utils/api';
import type {SharedCare} from './DashboardDetails';

export function CaregiverConnections({user,shared}:{user:User;shared?:SharedCare}) {
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    setBusy(true);setMessage('');
    try {
      await request('/api/connections',{invitation:new FormData(form).get('invitation')});
      form.reset();
      window.dispatchEvent(new Event('refresh-connections'));
    } catch(error) {
      setMessage(error instanceof Error?error.message:'Unable to submit the request.');
    } finally {setBusy(false);}
  }
  return <section className="dash-panel">
    <h2>Connect with a patient</h2>
    <p>Enter a code issued for {user.email}. The patient must approve your request before you can see their name or shared information.</p>
    <form onSubmit={submit}>
      <label className="flex-wrap">Invitation code
        <input className="min-w-0 rounded-xl p-3 border w-full sm:max-w-md" name="invitation" required autoComplete="off" spellCheck={false} maxLength={64}/>
      </label>
      <button type="submit" disabled={busy} className="dash-action">{busy?'Submitting…':'Submit connection request'}</button>
      {message && <p role="alert">{message}</p>}
    </form>
    <div className="mt-6" aria-live="polite">
      <h2>Connection status</h2>
      {user.patients.map(patient=><article key={patient.id}>
        <b>{patient.fullName} · Approved</b>
        {shared && patient.id===selectedPatient(user)?.id && <p>Shared with you · {shared.access.length?shared.access.join(', '):'No medical information shared'}</p>}
      </article>)}
      {user.requests.map((item,index)=><article key={index}>
        <b>{item.status==='pending'?'Pending patient approval':item.status==='rejected'?'Request rejected':'Access revoked'}</b>
        {item.requestedAt && <p>Requested {new Date(item.requestedAt).toLocaleString()}</p>}
        {item.status!=='pending' && <p>To reconnect, ask for a new invitation code.</p>}
      </article>)}
      {!user.patients.length&&!user.requests.length && <p>No requests yet.</p>}
    </div>
    <button type="button" className="dash-action" onClick={()=>window.dispatchEvent(new Event('refresh-connections'))}>Refresh status</button>
  </section>;
}
