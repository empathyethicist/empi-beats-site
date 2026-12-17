// EMPI Beats is the relying party. The browser owns the credential.
// Invites arrive in the fragment and leave the address bar immediately.
const $ = (id) => document.getElementById(id);
const site = document.documentElement.hasAttribute('data-listening');
const params = new URLSearchParams(location.search);
const path = '/studio/';
const home = path+'?view=asks';
const inviteHash = new URLSearchParams(location.hash.slice(1));
let invite = inviteHash.get('invite');
if (invite) history.replaceState(null,'',path);
let profile, mode, pending, controller, prepared, humanLink = false;

async function service(action,data) {
  // A dropped session lookup must not strand the listening workspace.
  const signal = action==='session' ? globalThis.AbortSignal?.timeout?.(9000) : undefined;
  const r = await fetch('/account/'+action,{signal,redirect:'error',cache:'no-store',...(data ? {
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),
  }:{})});
  if (!r.ok || !r.headers.get('content-type')?.startsWith('application/json')) {
    throw Object.assign(Error('unavailable'),{status:r.status});
  }
  return r.json();
}

export const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const urlSafe = (value) => value && btoa(Array.from(new Uint8Array(value),x=>String.fromCharCode(x)).join(''))
  .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export function credentialOptions(value,register) {
  const native = register ? PublicKeyCredential.parseCreationOptionsFromJSON : PublicKeyCredential.parseRequestOptionsFromJSON;
  if (native) return native.call(PublicKeyCredential,value);
  const out = {...value,challenge:bytes(value.challenge)};
  if (value.user) out.user = {...value.user,id:bytes(value.user.id)};
  for (const field of ['excludeCredentials','allowCredentials']) {
    if (value[field]) out[field] = value[field].map((c)=>({...c,id:bytes(c.id)}));
  }
  return out;
}
function serialize(credential) {
  if (credential.toJSON) return credential.toJSON();
  const r = credential.response;
  const response = {clientDataJSON:urlSafe(r.clientDataJSON)};
  for (const k of ['attestationObject','authenticatorData','signature','userHandle']) if (r[k]) response[k]=urlSafe(r[k]);
  return {id:credential.id,rawId:urlSafe(credential.rawId),type:credential.type,response,
    clientExtensionResults:credential.getClientExtensionResults()};
}

const signingIn = () => mode==='signin' || mode==='android';
const canUse = method => !!window.PublicKeyCredential && typeof navigator.credentials?.[method]==='function';

function show(kind,title,help,button) {
  prepared = null;
  mode = kind;
  $('entry-title').textContent = title;
  $('entry-help').textContent = help;
  $('entry-status').textContent = '';
  $('enter').hidden = !button;
  $('enter').querySelector('span').textContent = button || '';
  $('entry-invite').hidden = kind !== 'signin';
  $('entry-options').open = false;
  $('entry-options').hidden = !signingIn();
  $('owner-setup').hidden = !signingIn();
  $('entry-nearby').hidden = $('entry-nearby-help').hidden = !signingIn() || !canUse('get');
  if (!$('entry').open) $('entry').showModal();
}

function explain(text) {
  $('entry-status').textContent = text;
  if (signingIn()) $('entry-options').open = true;
}

function noSelection() {
  if (!signingIn()) return explain('No passkey created. Try again with your preferred passkey manager.');
  explain('Sign-in didn’t finish. Try again or check your passkey options.');
  // Some browsers need get() in the tap itself. Prepare one fresh challenge,
  // without requesting credentials or submitting anything until another tap.
  // The server allows 180s. Leave the full 120s for the device prompt.
  const slot=prepared={until:Date.now()+45000};
  service('begin',{action:'signin'}).then(data=>{
    if (prepared===slot) slot.data=data;
  }).catch(()=>{}); // A normal on-demand request remains available.
}

function unsupported() {
  $('entry-nearby').hidden = $('entry-nearby-help').hidden = true;
  explain(mode==='invite'
    ? 'Open the original invitation in a full browser that supports your passkey manager.'
    : 'Passkeys are unavailable here. Open studio.empibeats.com/asks in a full browser with your passkey manager enabled.');
}

async function confirm(nearby=false) {
  if (pending || !mode || (nearby && !signingIn())) return;
  if (mode === 'fresh') {
    location.assign('/founder');
    return;
  }
  const register = !signingIn();
  const method = register ? 'create' : 'get';
  if (!canUse(method)) return unsupported();
  const request = new AbortController();
  controller = request;
  pending = true;
  $('entry-status').textContent = '';
  $('enter').disabled = $('entry-nearby').disabled = true;
  let step='begin';
  try {
    const ready=!register && prepared && prepared.until>Date.now() ? prepared.data : null;
    prepared=null;
    const {options,tx} = ready || await service('begin',{action:register?'register':'signin',invite:mode==='invite'?invite:undefined});
    if (request.signal.aborted) return;
    const publicKey = credentialOptions(options,register);
    // A user-selected WebAuthn hint only. Keep discovery unrestricted and
    // leave the actual transport, proximity check and prompt to the platform.
    if (nearby) publicKey.hints=['hybrid'];
    step='picker';
    const credential = await navigator.credentials[method]({publicKey,signal:request.signal});
    if (request.signal.aborted) return;
    if (!credential) return noSelection();
    step='finish';
    const result = await service('finish',{tx,response:serialize(credential)});
    if (request.signal.aborted) return;
    try { localStorage.setItem('empi-has-passkey','1'); } catch { /* optional hint */ }
    const target = params.get('focus');
    const focus = /^[a-f0-9]{32}$/.test(target) ? '&focus='+target : '';
    const room=params.get('room');
    const back=params.get('view')==='android'||mode==='android'?path+'?view=android':/^[a-f0-9]{32}$/.test(room)?path+'?room='+room:home+focus;
    location.replace(result.account.role==='founder' && !register ? back : path);
  } catch (e) {
    if (request.signal.aborted) return;
    if (step==='picker' && (e.name==='NotSupportedError' || e.name==='SecurityError')) unsupported();
    else if (step==='picker' && e.name==='InvalidStateError' && register) {
      if (profile) explain('This passkey is already registered. You can keep using it to sign in.');
      else signin();
    } else if (step==='picker') noSelection();
    else if (e.status===403 && mode === 'invite') explain('This invite may have expired. Ask for a new one.');
    else if (step==='begin' && e.status===403 && mode === 'add' && profile?.role==='founder') {
      show('fresh','Confirm your identity','Sign in again to add a passkey.','Continue');
    } else if (step==='finish' && e.status===403) explain('Studio couldn’t verify this passkey. Try again with your EMPI Beats passkey.');
    else explain('Couldn’t confirm your passkey. Check your connection and try again.');
  } finally {
    pending = false;
    controller = null;
    $('enter').disabled = $('entry-nearby').disabled = false;
  }
}
function signin(tap=false) {
  if (profile) { location.assign(profile.role==='founder' ? home : path); return; }
  show('signin','EMPI’s Listen Room','Sign in to open your projects and hear what’s waiting.','Sign in with a passkey');
  try { if (tap && localStorage.getItem('empi-has-passkey')==='1') confirm(); } catch { /* the button stays available */ }
}
function add() {
  show('add','Your EMPI Beats passkey','Next time, use your fingerprint, face or screen lock to sign in.','Create passkey');
}

async function musicAlerts() {
  const control = $('telegram');
  function reflect({available,enabled}) {
    control.hidden = !available;
    control.setAttribute('aria-pressed',String(enabled));
    control.textContent = 'Telegram alerts · '+(enabled ? 'On' : 'Off');
  }
  try { reflect(await service('telegram')); } catch { return; }
  control.onclick = async () => {
    control.disabled = true;
    try { reflect(await service('telegram',{enabled:control.getAttribute('aria-pressed')!=='true'})); }
    catch {
      try { reflect(await service('telegram')); }
      catch { control.textContent='Check connection'; }
    } finally { control.disabled = false; }
  };
}

async function connect() {
  if (!site) return null;
  $('enter').addEventListener('click',()=>confirm());
  $('entry-nearby').addEventListener('click',()=>confirm(true));
  $('entry').addEventListener('close',()=>{ controller?.abort(); prepared = null; invite = null; });
  $('signout').onclick = async () => {
    try { await service('signout',{}); location.replace(path); }
    catch { $('signout').textContent='Try signing out again'; }
  };
  $('add-passkey').onclick = () => { $('more').close(); add(); };
  if (invite) {
    try {
      const data = await service('welcome',{invite});
      show('invite','Welcome, '+data.name,'Join “'+data.title+'” with a passkey for EMPI Beats.','Create passkey');
    } catch { show('expired','Invite unavailable','If you’ve joined already, open EMPI’s Listen Room to sign in. Otherwise, ask for a fresh invite.'); }
    return null;
  }
  try { ({account:profile}=await service('session')); }
  catch { return null; }
  if (profile) {
    $('signout').hidden = false;
    $('add-passkey').hidden = profile.role!=='founder';
    $('signout').textContent = 'Sign out · '+profile.name;
    if (profile.role==='founder') {
      musicAlerts();
      if (globalThis.empiApp?.postMessage) $('android-build').textContent='Android app updates';
      $('android-build').hidden=false;
      $('android-build').onclick=android;
      if(params.get('view')==='android') android();
    }
    if (profile.role==='founder' && params.get('enroll')==='1') add();
  }
  if(!profile && params.get('view')==='android') show('signin','Android preview','Sign in with your Founder passkey.','Use passkey');
  return profile;
}

async function android() {
  $('more').close();
  const state=$('android-status');
  const check=$('android-check');
  if (check) {
    check.hidden=true;
    check.open=false;
  }
  $('android-download').hidden=true;
  state.textContent='Checking your private build…';
  $('android-sheet').showModal();
  try {
    const response=await fetch('/account/android?info',{cache:'no-store',redirect:'error'});
    if (response.status===403) {
      $('android-sheet').close();
      show('android','Android preview','Confirm your Founder passkey to download the private app.','Use passkey');
      return;
    }
    if (!response.ok) throw Error();
    const {bytes,sha}=await response.json();
    const size=(bytes/1048576).toFixed(1)+' MB';
    if (check) {
      $('android-size').textContent=' · '+size;
      $('android-sha').textContent=sha;
      check.hidden=false;
      state.textContent='';
    } else state.textContent=size+' · SHA-256 '+sha;
    $('android-download').hidden=false;
  } catch { state.textContent='Preview unavailable. Try again later.'; }
}

async function roster() {
  if (profile?.role !== 'founder') return;
  const list = $('musicians');
  list.replaceChildren();
  try {
    const {artists} = await service('artists');
    for (const artist of artists) {
      const row = document.createElement('li'), label = document.createElement('span');
      label.textContent = artist.name+' · '+(artist.joined?'Joined':artist.expires>Date.now()?'Invited':'Invite expired');
      const remove = document.createElement('button');
      remove.type='button'; remove.className='pill'; remove.textContent='Remove';
      remove.onclick = async () => {
        if (remove.textContent==='Remove') { remove.textContent='Confirm removal'; return; }
        remove.disabled = true;
        try { await service('revoke',{id:artist.id}); row.remove(); $('guest-invite').hidden=true; }
        catch { remove.disabled = false; remove.textContent = 'Retry removal'; }
      };
      row.append(label,remove); list.append(row);
    }
  } catch { list.textContent = 'Couldn’t load musicians.'; }
}

function invitations(project,display) {
  if (profile?.role !== 'founder' || !project) return;
  $('person-invite').hidden = false;
  $('one-project').textContent = 'Share just this project · '+project.title;
  $('musician-form').onsubmit = async (e) => {
    e.preventDefault();
    const form=e.target;
    const artist = String(new FormData(form).get('artist')).trim();
    if (!artist) return;
    const button = form.querySelector('button');
    button.disabled = true;
    $('guest-invite').hidden = true;
    try {
      const result = await service('invite',{name:artist,project:project.id});
      display(artist,result.url,true);
      form.reset();
      $('musician-state').textContent = 'Ready to share with '+artist+'.';
      $('guest-invite').scrollIntoView({block:'nearest'});
      roster();
    } catch { $('musician-state').textContent = 'Couldn’t prepare an invite. Please try again.'; }
    finally { button.disabled = false; }
  };
  roster();
}

function contribute(project) {
  if (!project || profile?.role!=='artist') return;
  $('part-name').textContent = profile.name+' · '+project.title;
  const form = $('part-form'), state=$('part-status');
  const progress=$('part-transfer'), cancel=$('part-cancel'), submit=form.querySelector('[type=submit]');
  const length = (project.sections?.section_bars || 4)*(project.sections?.sections?.length || 0);
  if (length) $('part-bar').max=String(length);
  form.onsubmit = (e) => {
    e.preventDefault();
    const file = $('part-file').files[0];
    if (!file || submit.disabled) return;
    if (!file.size || file.size>96*1024*1024) {state.textContent='Choose a recording up to 96 MB.';return;}
    const transfer = new XMLHttpRequest();
    const params = new URLSearchParams({role:$('part-role').value,bar:$('part-bar').value});
    transfer.open('POST','/account/recording?'+params);
    transfer.setRequestHeader('Content-Type','application/octet-stream');
    progress.hidden = cancel.hidden = false;
    progress.value = 0;
    submit.disabled = true;
    state.textContent='Uploading your recording…';
    transfer.upload.onprogress = (e) => {
      if (e.lengthComputable) progress.value=100*e.loaded/e.total;
      if (progress.value===100) {cancel.hidden=true;state.textContent='EMPI is preparing your part…';}
    };
    transfer.onload = () => {
      if (transfer.status===200) { form.reset(); state.textContent='Sent. Your part is waiting for the Founder to listen.'; }
      else state.textContent='Couldn’t send the part. Check the file and start bar, then try again.';
    };
    transfer.onerror=()=>{ state.textContent='Connection lost. Tap Send to retry.'; };
    transfer.onabort=()=>{ state.textContent='Upload cancelled.'; };
    transfer.onloadend=()=>{submit.disabled=false; progress.hidden=cancel.hidden=true;};
    cancel.onclick = () => transfer.abort();
    transfer.send(file);
  };
  $('contribute').showModal();
}

export const accounts = {connect,signin,invitations,contribute,
  inviteType(person) {humanLink = person;},
  isPersonal(){return humanLink;},
};
