'use client';

import {createContext,useEffect,useId,useRef,useState} from 'react';
import {PublicInfoLinks} from '../learn/legal-pages';

// One explicit choice per interactive login. Never persist it or infer it
// from viewing a document, restoring a session or switching accounts.
export function useLoginConsent(active:boolean) {
  const [checked,setChecked]=useState(false);
  const [missing,setMissing]=useState(false);
  const box=useRef<HTMLInputElement>(null);
  const messageId=useId();
  useEffect(()=>{
    if(!active){setChecked(false);setMissing(false);}
  },[active]);
  function confirm() {
    if(active && checked && box.current?.checked)return true;
    setMissing(true);
    box.current?.focus();
    return false;
  }
  const control=active?<div className="login-consent">
    <div className="login-consent-line">
      <label><input ref={box} type="checkbox" autoComplete="off" checked={checked}
        aria-label="我已阅读并同意用户协议和隐私政策" aria-required="true"
        aria-invalid={missing||undefined} aria-describedby={missing?messageId:undefined}
        onChange={event=>{setChecked(event.currentTarget.checked);setMissing(false);}}/>我已阅读并同意</label>
      <PublicInfoLinks compact kinds={['terms','privacy']} className="login-consent-links" />
    </div>
    {missing&&<p id={messageId} role="alert">请先阅读并勾选同意用户协议和隐私政策</p>}
  </div>:null;
  return {confirm,control};
}

export const PhoneLoginConsent=createContext<ReturnType<typeof useLoginConsent>|null>(null);
