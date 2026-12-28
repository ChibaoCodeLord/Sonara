let access=null,sessionUser=null,refreshFlight=null;
const listeners=new Set();
const authChannel=typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined'?new BroadcastChannel('sonara-admin-session'):null;
const notify=(token,user)=>{access=token;sessionUser=user;for(const listener of listeners)listener(user);};
const publish=(token,user)=>{notify(token,user);authChannel?.postMessage({token,user});};
if(authChannel){authChannel.onmessage=ev=>{if(ev.data&&('token' in ev.data))notify(ev.data.token||null,ev.data.user||null);};}
function tokenNeedsRefresh(tok){if(!tok)return true;try{const payload=JSON.parse(atob(tok.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));return !payload?.exp||(payload.exp*1000-Date.now()<60000);}catch{return false;}}
export const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener);};
export const currentUser=()=>sessionUser;
export const updateSessionUser=user=>publish(access,user);
export class AdminError extends Error{constructor(message,status){super(message);this.status=status;}}
async function decode(response){let json;try{json=await response.json();}catch{throw new AdminError('Máy chủ trả về dữ liệu không hợp lệ.',response.status);}if(!response.ok)throw new AdminError(json.message||json.error||'Không hoàn thành được yêu cầu.',response.status);return json.data;}
async function session(path,body){return decode(await fetch('/api/v1/admin/session'+path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Sonara-Admin':'website'},body:JSON.stringify(body||{})}));}
export async function login(email,password,otp_code){const data=await session('',{email,password,otp_code,device_name:'Sonara Admin Web'});if(data?.requires_2fa)return data;publish(data.token,data.user);return data.user;}
export function refresh(){
  if(!refreshFlight){const work=async()=>{try{const data=await session('/refresh');publish(data.token,data.user);return data.user;}catch(e){publish(null,null);throw e;}};
    refreshFlight=(globalThis.navigator?.locks?navigator.locks.request('sonara-admin-refresh',work):work()).finally(()=>{refreshFlight=null;});}
  return refreshFlight;
}
export async function logout(){try{await session('/logout');}finally{publish(null,null);}}
function cloneFormData(source){const copy=new FormData();for(const [k,v] of source.entries())copy.append(k,v);return copy;}
export async function api(path,options={},retry=true){
  const {body,...rest}=options,isForm=body instanceof FormData;
  if(retry&&(isForm?tokenNeedsRefresh(access):!access))await refresh().catch(()=>{});
  let response;
  try{
    response=await fetch('/api/v1'+path,{...rest,credentials:'same-origin',headers:{...(body&&!isForm?{'Content-Type':'application/json'}:{}),...(access?{Authorization:'Bearer '+access}:{}),...options.headers},body:body===undefined?undefined:isForm?body:JSON.stringify(body)});
  }catch(err){
    if(isForm&&retry&&(!options.method||options.method.toUpperCase()==='POST')){await refresh().catch(()=>{});return upload(path,cloneFormData(body),undefined,options.signal);}
    throw err;
  }
  if(response.status===401&&retry){
    await refresh();
    if(isForm&&(!options.method||options.method.toUpperCase()==='POST'))return upload(path,cloneFormData(body),undefined,options.signal);
    return api(path,isForm?{...options,body:cloneFormData(body)}:options,false);
  }
  return decode(response);
}
export function upload(path,form,onProgress,signal){return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();xhr.open('POST','/api/v1'+path);xhr.withCredentials=true;if(access)xhr.setRequestHeader('Authorization','Bearer '+access);
  xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress?.(Math.round(e.loaded/e.total*100));};
  xhr.onload=()=>{let json;try{json=JSON.parse(xhr.responseText);}catch{return reject(new AdminError('Phản hồi upload không hợp lệ.',xhr.status));}if(xhr.status>=200&&xhr.status<300)resolve(json.data);else reject(new AdminError(json.message||'Upload không thành công.',xhr.status));};
  xhr.onerror=()=>reject(new AdminError('Mất kết nối. Hãy kiểm tra danh sách trước khi thử lại để tránh upload trùng.',0));xhr.onabort=()=>reject(new AdminError('Đã hủy gửi file.',0));
  if(signal){if(signal.aborted){reject(new AdminError('Đã hủy gửi file.',0));return;}signal.addEventListener('abort',()=>xhr.abort(),{once:true});}xhr.send(form);
});}
