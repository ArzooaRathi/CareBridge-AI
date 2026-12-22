import {api,request} from '../utils/api';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CircleHelp, Eye, EyeOff, HandHeart, HeartPulse, Stethoscope, UserRound, X } from 'lucide-react';
import './access.css';

const roles = {
  patient: {name:'Patient', icon:UserRound, image:'patient_elder_1796473959348', description:'View your medicines, appointments and personal care plan.'},
  doctor: {name:'Doctor', icon:Stethoscope, image:'clinician_doctor_1796473960143', description:'Review prescriptions and coordinate care with your patients.'},
  caregiver: {name:'Caregiver', icon:HandHeart, image:'caregiver_family_1796473960954', description:'Help a loved one manage daily medicines and appointments.'},
};
type Role = keyof typeof roles;
type Mode = 'login' | 'register' | 'forgot';
const entries = Object.keys(roles) as Role[];
const portrait = (role:Role) => '/src/assets/images/avatar_' + roles[role].image + '.jpg';

function Password({confirm=false, creating=false}) {
  const [visible, show] = useState(false);
  const label = confirm ? 'Confirm password' : 'Password';
  const id = confirm ? 'confirm' : 'password';
  return <div>
    <label htmlFor={id}>{label}</label>
    <div className="access-password">
      <input id={id} name={id} required minLength={creating?15:1} maxLength={256} type={visible ? 'text' : 'password'}
        autoComplete={creating ? 'new-password' : 'current-password'} />
      <button type="button" aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
        onClick={() => show(!visible)}>{visible ? <EyeOff/> : <Eye/>}</button>
    </div>
  </div>;
}

function AccountForm({role, mode, loginEmail}: {role:Role; mode:Mode; loginEmail:{current:string}}) {
  const [message, setMessage] = useState('');
  const [revision,setRevision]=useState<Record<string,string>>();
  const creating = mode === 'register'||!!revision;
  const forgot = mode === 'forgot';
  const doctor = role === 'doctor';
  const target = '#/' + role + '/';
  const name = roles[role].name;
  const heading = revision?'Correct doctor registration':forgot ? 'Forgot password?' : name + (creating ? ' registration' : ' login');
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (creating && form.password.value !== form.confirm.value) {
      setMessage('Passwords do not match. Please confirm your password again.');
      form.confirm.focus();
      return;
    }
    if (busy||forgot) return;
    setBusy(true);
    try {
      const payload={...Object.fromEntries(new FormData(form)),role};
      if(creating) {
        loginEmail.current=String(new FormData(form).get('email')||'');
        await request(revision?'/api/auth/resubmit':'/api/auth/register',{...payload,originalEmail:revision?.email});
        if(revision)setRevision(undefined);
        form.reset();
        setMessage(doctor?'Pending Verification. Your registration was submitted for review.':
          role==='caregiver'?'Account created. Log in to check your connection status. Patient approval is required before sharing.':'Account created. You can log in now.');
      } else {
        const result=await api('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        if(!result.ok){
          const data=await result.json();
          if(doctor&&data.application){setRevision(data.application);setMessage('');return;}
          throw Error(data.error||'Unable to log in.');
        }
        history.replaceState(null,'',target+'dashboard/overview');
        location.reload();
      }
    } catch(error) {setMessage(error instanceof Error?error.message:'Unable to contact the server.');}
    finally {setBusy(false);}
  }
  return <main className="access-form">
    <a href="#/" className="access-back"><ArrowLeft size={18}/> All roles</a>
    <div className="access-identity"><img src={portrait(role)} alt=""/>{name} portal</div>
    <h1 tabIndex={-1} className="outline-none">{heading}</h1>
    {forgot && <p>Enter the email address associated with your {name.toLowerCase()} account.</p>}
    {creating && doctor && <p>Doctor access requires verification of your medical registration.</p>}
    {creating && <p className="access-notice">Use a unique password with 15 to 256 characters.</p>}
    {forgot && <p className="access-notice">Email password recovery is currently unavailable.</p>}
    {revision&&<p role="alert">Rejected. {revision.rejectionReason} Correct your details and enter your existing password twice to resubmit.</p>}
    <form key={revision?'correction':mode} action="/api/auth" method="post" onSubmit={submit} onInput={() => setMessage('')}>
      {creating && <label>Full name<input required name="fullName" defaultValue={revision?.fullName} autoComplete="name" pattern=".*\S.*"/></label>}
      <label>Email<input required name="email" type="email" defaultValue={revision?.email??(mode==='login'?loginEmail.current:'')} autoComplete="email"/></label>
      {creating && <label>Phone number<input required type="tel" autoComplete="tel" name="phone" defaultValue={revision?.phone} pattern="[+]?[0-9](?: *[0-9]){6,14}" title="Enter your phone number using 7 to 15 digits, spaces and an optional leading +."/></label>}
      {creating && doctor && <>
        <label>Medical council or licensing authority<input required name="authority" defaultValue={revision?.authority} maxLength={120} pattern=".*\S.*"/></label>
        <label>Medical registration number<input required name="registration" defaultValue={revision?.registration} maxLength={64} pattern=".*\S.*"/></label>
        <label>Specialization<input required name="specialization" defaultValue={revision?.specialization??''} maxLength={120} pattern=".*\S.*"/></label>
      </>}
      {creating && role === 'caregiver' && <label>Invitation code<input required name="invitation" autoComplete="off" pattern=".*\S.*"/>
        <small>Use the code shared by the person you care for.</small></label>}
      {!forgot && <Password creating={creating}/>}
      {creating && <Password creating confirm/>}
      {!creating && !forgot && <a className="access-forgot" href={target+'forgot'}>Forgot password?</a>}
      {message && <p role="alert">{message}{creating && <> <a className="access-forgot" href={target+'login'}>Go to login</a></>}</p>}
      <button className="access-submit" disabled={busy||forgot}>{forgot ? 'Request reset link' : creating ? doctor ? revision?'Resubmit for verification':'Submit for verification' : 'Create account' : 'Log in'} <ArrowRight size={19}/></button>
    </form>
    <div className="access-links">{revision?<button type="button" onClick={()=>{setRevision(undefined);setMessage('')}}>Back to login</button>:forgot ? <a href={target+'login'}>Back to login</a> : creating ?
      <>Already have an account? <a href={target+'login'}>Log in</a></> :
      <>New to CareBridge? <a href={target+'register'}>Create account</a></>}</div>
  </main>;
}

export function Access() {
  const [hash,setHash] = useState(location.hash);
  const loginEmail=useRef('');
  const help = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const update = () => {if(!location.hash.endsWith('/login')) loginEmail.current=''; setHash(location.hash); window.scrollTo(0,0);};
    window.addEventListener('hashchange',update);
    return () => window.removeEventListener('hashchange',update);
  },[]);
  const [,role,mode] = hash.split('/') as [string,Role,Mode];
  const account = entries.includes(role) && ['login','register','forgot'].includes(mode);
  useEffect(() => {
    const heading = document.querySelector<HTMLElement>('.access main h1');
    if (!heading) return;
    document.title = (account && mode === 'forgot' ? roles[role].name + ' · ' : '') +
      heading.textContent + ' | CareBridge AI';
    heading.focus({preventScroll:true});
  }, [hash, account, role, mode]);
  return <div className="access">
    <header><div>
      <a href="#/" className="access-logo"><span><HeartPulse size={28}/></span>CareBridge<b>AI</b></a>
      <button onClick={() => help.current?.showModal()}><CircleHelp size={19}/> Need help?</button>
    </div></header>
    <dialog ref={help} aria-labelledby="help-title">
      <button aria-label="Close" onClick={() => help.current?.close()}><X/></button>
      <h2 id="help-title">Choosing your role</h2>
      <p>Choose Patient for your own care, Doctor for clinical reviews, or Caregiver to help someone who has invited you.</p>
      <p>Doctors register directly and need professional verification before login. Caregivers need a patient invitation and approval.</p>
    </dialog>
    {account ? <AccountForm key={hash} loginEmail={loginEmail} role={role} mode={mode}/> :
      <main className="access-home">
        <h1 tabIndex={-1} className="outline-none">Your Health, <span>Connected with Care.</span></h1>
        <p>Choose your role to get started.</p>
        <div className="access-roles">
          {entries.map(id => {
            const {name,icon:Icon,description} = roles[id];
            return <a key={id} href={'#/'+id+'/login'} className={'access-card '+id}>
              <img src={portrait(id)} alt=""/>
              <div>
                <span className="access-icon"><Icon size={26}/></span>
                <h2>{name}</h2><p>{description}</p>
                <strong>Continue as {name.toLowerCase()} <ArrowRight size={19}/></strong>
              </div>
            </a>;
          })}
        </div>
      </main>}
    <footer>© {new Date().getFullYear()} CareBridge AI</footer>
  </div>;
}
