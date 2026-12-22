import React, {useCallback, useEffect, useState} from 'react';
import {api} from './api.js';

export function useCaptcha() {
  const [challenge,setChallenge] = useState(null);
  const [error,setError] = useState('');
  const refresh = useCallback(async () => {
    setChallenge(null);
    setError('');
    try { setChallenge(await api('captchas',null,{})); }
    catch { setError('验证码加载失败，请点击换一张重试'); }
  },[]);
  useEffect(() => { refresh(); },[refresh]);
  return {challenge,error,refresh};
}

export function CaptchaImage({captcha,disabled}) {
  return <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBottom:8}}>
    {captcha.challenge && <img src={captcha.challenge.image} width="168" height="56" alt="六位数字图形验证码"/>}
    <button type="button" disabled={disabled} onClick={captcha.refresh}>换一张</button>
    {captcha.error && <span role="alert">{captcha.error}</span>}
  </div>;
}
