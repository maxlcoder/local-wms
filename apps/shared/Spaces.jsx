import React, {useEffect, useState} from 'react';
import {api} from './api';
import './spaces.css';

const roles = [['viewer','只读'],['operator','出入库员'],['counter','盘点员']];

export function canOperate(state, warehouse, kind) {
  if (!state?.grants) return true;
  const grant = state.grants[warehouse?.id];
  if (!grant) return false;
  if (kind === 'recovery') return grant.canRecover;
  if (kind === 'count') return grant.role === 'counter';
  return ['receipt','sale','return'].includes(kind) && grant.role === 'operator';
}

export async function exportWarehouse(token, warehouse) {
  const data = await api('warehouses/' + warehouse + '/exports', token);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'warehouse.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function GrantFields({warehouses, grant, onChange, optional}) {
  return <>
    <label>仓库 <select aria-label="仓库" value={grant.warehouseId ?? ''} onChange={e=>onChange({...grant,warehouseId:e.target.value})}>
      <option value="">{optional ? '暂不授权' : '选择仓库'}</option>
      {warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
    </select></label>
    {grant.warehouseId && <>
      <label>角色 <select aria-label="角色" value={grant.role} onChange={e=>onChange({...grant,role:e.target.value})}>
        {roles.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <label><input type="checkbox" checked={!!grant.canExport} onChange={e=>onChange({...grant,canExport:e.target.checked})}/>导出</label>
      <label><input type="checkbox" checked={!!grant.canRecover} onChange={e=>onChange({...grant,canRecover:e.target.checked})}/>残次转可售</label>
    </>}
  </>;
}

export function useMemberPage() {
  const [active,setActive] = useState(()=>location.hash==='#members');
  useEffect(()=>{
    const update = ()=>setActive(location.hash==='#members');
    window.addEventListener('hashchange',update);
    return ()=>window.removeEventListener('hashchange',update);
  },[]);
  return active;
}

export default function Spaces({session, space, onChange, disabled, memberPage, showAudit, warehouses = []}) {
  const [spaces,setSpaces] = useState([]);
  const [members,setMembers] = useState([]);
  const [outgoing,setOutgoing] = useState([]);
  const [audit,setAudit] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [switching,setSwitching] = useState(false);
  const [inviting,setInviting] = useState(false);
  const [name,setName] = useState('');
  const [target,setTarget] = useState('');
  const [grant,setGrant] = useState({role:'viewer'});
  const token = session.token;
  const own = spaces.find(item=>item.owned);
  const base = 'spaces/' + own?.id + '/';
  const selected = members.find(member=>member.id===target);
  const canManage = own && (!space || space===own.id);

  useEffect(()=>{
    let active = true;
    api('spaces',token).then(available=>{
      if (!active) return;
      setSpaces(available);
    }).catch(e=>{if (active) setError(e.message);});
    return ()=>{active=false;};
  },[token]);

  async function loadMembers() {
    const [current,pending] = await Promise.all([api(base+'members',token),api(base+'invitations',token)]);
    setMembers(current);
    setOutgoing(pending);
  }

  async function run(operation) {
    setBusy(true);
    setError('');
    try { await operation(); }
    catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  function updateGrant(value) {
    if (value.warehouseId===grant.warehouseId) {setGrant(value);return;}
    setGrant(selected?.grants.find(item=>item.warehouseId===value.warehouseId) ?? {warehouseId:value.warehouseId,role:'viewer'});
  }

  useEffect(()=>{
    if (!memberPage || !canManage) return;
    let active = true;
    setBusy(true);
    Promise.all([api(base+'members',token),api(base+'invitations',token)]).then(([current,records])=>{
      if (active) {setMembers(current);setOutgoing(records);}
    }).catch(e=>{if (active) setError(e.message);}).finally(()=>{if (active) setBusy(false);});
    return ()=>{active=false;};
  },[memberPage,canManage,base,token]);

  const current = spaces.find(item=>item.id===(space || own?.id));
  const spaceLabel = item=>item?.owned ? '我的空间' : item ? item.name+'的空间' : session.name+'的空间';
  const statuses = {pending:'待接受',accepted:'已接受',cancelled:'已取消'};
  if (!memberPage) return <section className="space-bar" aria-label="空间">
    <button className="space-current" type="button" disabled={disabled || !spaces.length}
      aria-label="切换空间" aria-expanded={switching} onClick={()=>setSwitching(!switching)}>
      <span className="space-mark" aria-hidden="true">{Array.from(current?.name || session.name)[0]}</span>
      <span><small>当前空间</small><strong>{spaceLabel(current)}</strong></span><span className="space-chevron" aria-hidden="true">⌄</span>
    </button>
    {canManage && <a className="space-link" href="#members" aria-disabled={disabled} onClick={event=>{
      if (disabled) event.preventDefault();
      setSwitching(false);
    }}>成员管理 <span aria-hidden="true">›</span></a>}
    {switching && <div className="space-options" aria-label="可用空间" onKeyDown={event=>{if(event.key==='Escape') setSwitching(false);}}>
      {spaces.map(item=><button key={item.id} type="button" aria-current={item.id===current?.id?'true':undefined} onClick={()=>{
        setSwitching(false);
        if (item.id!==current?.id) onChange(item.id);
      }}><span>{spaceLabel(item)}</span>{item.id===current?.id && <span aria-label="当前选中">✓</span>}</button>)}
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;

  return <section className="member-page" aria-label="成员管理">
    <a className="space-back" href="#">‹ 返回工作台</a>
    <div className="member-title"><div><h1>成员管理</h1><p>{spaceLabel(current)}</p></div>
      {canManage && <button type="button" className="space-primary" onClick={()=>{setTarget('');setGrant({role:'viewer'});setInviting(!inviting);}}>
        {inviting?'取消邀请':'邀请成员'}
      </button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!canManage ? <p>{spaces.length ? '仅空间所有者可管理成员。' : '正在读取空间…'}</p> : <>
      <section className="member-card"><h2>邀请记录</h2>
        {outgoing.length ? <ul className="member-records">{outgoing.map(item=><li key={item.id}>
          <strong>{item.name}</strong><span data-status={item.status}>{statuses[item.status] ?? item.status}</span>
        </li>)}</ul> : <p>{busy?'正在读取邀请…':'暂无邀请记录'}</p>}
      </section>
      {inviting && <section className="member-card member-form"><h2>邀请成员</h2>
        <label>账户名称 <input value={name} onChange={e=>setName(e.target.value)} maxLength={120}/></label>
        <GrantFields warehouses={warehouses} grant={grant} onChange={setGrant} optional/>
        <button className="space-primary" disabled={busy || !name.trim()} onClick={()=>run(async()=>{
          await api(base+'invitations',token,{name,grants:grant.warehouseId ? [grant] : []});
          setName('');setGrant({role:'viewer'});setInviting(false);
          await loadMembers();
        })}>发送邀请</button>
      </section>}
      <section className="member-card member-form"><h2>成员与仓库授权</h2>
      <label>成员 <select aria-label="成员" value={target} onChange={e=>{setInviting(false);setTarget(e.target.value);setGrant({role:'viewer'});}}>
        <option value="">选择成员</option>
        {members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
      </select></label>
      {selected && !inviting && <>
        <GrantFields warehouses={warehouses} grant={grant} onChange={updateGrant}/>
        <button disabled={busy || !grant.warehouseId} onClick={()=>run(async()=>{
          await api(base+'warehouses/'+grant.warehouseId+'/grants/'+target,token,grant,'PUT');
          await loadMembers();
        })}>保存授权</button>
        <button disabled={busy || !selected.grants.some(item=>item.warehouseId===grant.warehouseId)} onClick={()=>run(async()=>{
          await api(base+'warehouses/'+grant.warehouseId+'/grants/'+target,token,undefined,'DELETE');
          setGrant({role:'viewer'});
          await loadMembers();
        })}>撤销仓库授权</button>
        <button disabled={busy} onClick={()=>run(async()=>{
          await api(base+'members/'+target,token,undefined,'DELETE');
          setTarget('');
          setGrant({role:'viewer'});
          await loadMembers();
        })}>移除成员</button>
      </>}
      </section>
      {showAudit && <button disabled={busy} onClick={()=>run(async()=>setAudit(audit ? null : await api(base+'audit-events',token)))}>{audit ? '关闭操作记录' : '查看操作记录'}</button>}
      {audit && (audit.length ? <ul>{audit.map((event,index)=><li key={index}>{new Date(event.time).toLocaleString('zh-CN')} · {event.actorName} · {event.action}{event.warehouseId && ' · '+(warehouses.find(w=>w.id===event.warehouseId)?.name ?? event.warehouseId)}</li>)}</ul> : <p>暂无操作记录</p>)}
    </>}
  </section>;
}
