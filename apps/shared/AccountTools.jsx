import React, {useEffect, useRef, useState} from 'react';
import {api} from './api';
import './accountTools.css';

export default function AccountTools({session, mobile, disabled, onAccepted, onSignedOut}) {
  const [view,setView] = useState('');
  const [messages,setMessages] = useState([]);
  const [profile,setProfile] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const dialog = useRef(null);
  const popup = useRef(null);
  const avatar = useRef(null);
  const {token,name} = session;

  useEffect(()=>{
    let active = true;
    const refresh = async ()=>{
      try {
        const items = await api('invitations',token);
        if (active) setMessages(items);
      } catch {}
    };
    refresh();
    window.addEventListener('focus',refresh);
    const timer = window.setInterval(refresh,30000);
    return ()=>{active=false;window.removeEventListener('focus',refresh);window.clearInterval(timer);};
  },[token]);

  useEffect(()=>{
    if (view && (view!=='menu' || mobile) && !dialog.current?.open) dialog.current?.showModal();
    if ((!view || view==='menu'&&!mobile) && dialog.current?.open) dialog.current.close();
    if (view!=='menu' || mobile) return;
    function dismiss(event) {
      if (event.key==='Escape') {setView('');avatar.current?.focus();}
      if (event.type==='pointerdown' && !popup.current?.contains(event.target) && !avatar.current?.contains(event.target)) setView('');
    }
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('keydown',dismiss);
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',dismiss);};
  },[view,mobile]);

  async function run(operation) {
    setBusy(true);
    setError('');
    try {await operation();}
    catch(e) {if (e.status===401) onSignedOut(); else setError(e.message);}
    finally {setBusy(false);}
  }

  function open(next) {
    setError('');
    setView(next);
    if (next==='inbox') run(async()=>setMessages(await api('invitations',token)));
    if (next==='profile') {
      setProfile(null);
      run(async()=>setProfile(await api('accounts/current',token)));
    }
  }

  const menu = <div className="account-menu-actions">
    <strong>{name}</strong>
    <button type="button" onClick={()=>open('profile')}>个人信息</button>
    <button type="button" onClick={()=>open('password')}>修改密码</button>
    <button type="button" className="account-signout" onClick={()=>open('signout')}>退出登录</button>
  </div>;
  const titles = {menu:'账户',inbox:'站内消息',profile:'个人信息',password:'修改密码',signout:'退出登录'};

  return <div className="account-tools">
    <button type="button" className="account-inbox-trigger" disabled={disabled} onClick={()=>open('inbox')}
      aria-label={messages.length ? '站内消息，'+messages.length+'条待处理' : '站内消息'}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <path d="M4 5h16v14H4zM4 6l8 7 8-7"/>
      </svg>{messages.length>0 && <span className="account-badge">{Math.min(messages.length,99)}</span>}
    </button>
    <button ref={avatar} type="button" className="account-avatar" disabled={disabled}
      aria-label="账户菜单" aria-expanded={view==='menu'} onClick={()=>open(view==='menu'?'':'menu')}>
      {Array.from(name.trim())[0]?.toUpperCase() || 'U'}
    </button>
    {!mobile && view==='menu' && <div className="account-popover" ref={popup}>{menu}</div>}
    <dialog ref={dialog} className={'account-dialog'+(mobile?' account-sheet':'')} aria-label={titles[view]}
      onCancel={event=>{event.preventDefault();if (!busy) setView('');}}
      onClick={event=>{if (event.target===event.currentTarget && !busy) setView('');}}>
      <div className="account-panel">
        <div className="account-panel-heading"><h2>{titles[view]}</h2>
          <button type="button" disabled={busy} onClick={()=>setView('')} aria-label="关闭">×</button>
        </div>
        {error && <p role="alert" className="account-signout">{error}</p>}
        {view==='menu' && mobile && menu}
        {view==='inbox' && (messages.length ? <ul className="account-messages">{messages.map(message=><li key={message.id}>
          <div><strong>空间授权邀请</strong><p>{message.name} 邀请你加入其空间。</p></div>
          <button type="button" disabled={busy} onClick={()=>run(async()=>{
            await api('spaces/'+message.spaceId+'/invitations/'+message.id+'/acceptance',token,undefined,'PUT');
            setMessages(items=>items.filter(item=>item.id!==message.id));
            onAccepted();
          })}>接受邀请</button>
        </li>)}</ul> : <p>{busy?'正在读取消息…':'暂无待处理的消息'}</p>)}
        {view==='profile' && (profile ? <dl><dt>账户名称</dt><dd>{profile.name}</dd></dl> : busy && <p>正在读取…</p>)}
        {view==='password' && <form className="account-password" onSubmit={event=>{
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          if (data.get('newPassword')!==data.get('confirm')) {setError('两次输入的新密码不一致');return;}
          run(async()=>{
            await api('accounts/current/password',token,{currentPassword:data.get('currentPassword'),newPassword:data.get('newPassword')},'PUT');
            onSignedOut('密码已修改，请重新登录');
          });
        }}>
          <p>改密后，所有设备都需要重新登录。</p>
          <label>当前密码<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={72}/></label>
          <label>新密码<input name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={72}/></label>
          <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={72}/></label>
          <button type="submit" disabled={busy}>保存密码</button>
        </form>}
        {view==='signout' && <button type="button" className="account-signout" disabled={busy} onClick={()=>run(async()=>{
          await api('sessions/current',token,undefined,'DELETE');
          onSignedOut();
        })}>确认退出登录</button>}
      </div>
    </dialog>
  </div>;
}
