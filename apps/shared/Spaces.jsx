import React, {useEffect, useState} from 'react';
import {api} from './api';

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

export default function Spaces({session, space, onChange, disabled, manageMembers, showAudit, warehouses = []}) {
  const [spaces,setSpaces] = useState([]);
  const [invites,setInvites] = useState([]);
  const [members,setMembers] = useState([]);
  const [outgoing,setOutgoing] = useState([]);
  const [audit,setAudit] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [manage,setManage] = useState(false);
  const [name,setName] = useState('');
  const [target,setTarget] = useState('');
  const [grant,setGrant] = useState({role:'viewer'});
  const token = session.token;
  const own = spaces.find(item=>item.owned);
  const base = 'spaces/' + own?.id + '/';
  const selected = members.find(member=>member.id===target);
  const canManage = manageMembers && own && (!space || space===own.id);

  useEffect(()=>{
    let active = true;
    Promise.all([api('spaces',token),api('invitations',token)]).then(([available,pending])=>{
      if (!active) return;
      setSpaces(available);
      setInvites(pending);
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

  return <section aria-label="空间">
    <label>当前空间 <select aria-label="当前空间" value={space || own?.id || ''} disabled={busy || disabled} onChange={e=>{
      setManage(false);
      onChange(e.target.value);
    }}>
      {!own && <option value="">{session.name}的空间</option>}
      {spaces.map(item=><option key={item.id} value={item.id}>{item.owned ? '我的空间' : item.name+'的空间'}</option>)}
    </select></label>
    {invites.map(invite=><div key={invite.id}>{invite.name}邀请你加入空间 <button disabled={busy || disabled} onClick={()=>run(async()=>{
      await api('spaces/'+invite.spaceId+'/invitations/'+invite.id+'/acceptance',token,undefined,'PUT');
      const [available,pending] = await Promise.all([api('spaces',token),api('invitations',token)]);
      setSpaces(available);
      setInvites(pending);
    })}>接受邀请</button></div>)}
    {canManage && <button disabled={busy || disabled} onClick={()=>run(async()=>{
      if (!manage) await loadMembers();
      setManage(!manage);
      setTarget('');
      setGrant({role:'viewer'});
    })}>{manage ? '关闭成员管理' : '成员管理'}</button>}
    {canManage && manage && <div>
      <label>成员 <select aria-label="成员" value={target} onChange={e=>{setTarget(e.target.value);setGrant({role:'viewer'});}}>
        <option value="">邀请用户</option>
        {members.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
      </select></label>
      {!selected && <label>账户名称 <input value={name} onChange={e=>setName(e.target.value)} maxLength={120}/></label>}
      <GrantFields warehouses={warehouses} grant={grant} onChange={updateGrant} optional={!selected}/>
      {selected ? <>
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
      </> : <button disabled={busy || !name.trim()} onClick={()=>run(async()=>{
        await api(base+'invitations',token,{name,grants:grant.warehouseId ? [grant] : []});
        setName('');
        setGrant({role:'viewer'});
        await loadMembers();
      })}>发送邀请</button>}
      {outgoing.length>0 && <ul>{outgoing.map(item=><li key={item.id}>{item.name} · 待接受</li>)}</ul>}
      {showAudit && <button disabled={busy} onClick={()=>run(async()=>setAudit(audit ? null : await api(base+'audit-events',token)))}>{audit ? '关闭操作记录' : '查看操作记录'}</button>}
      {audit && (audit.length ? <ul>{audit.map((event,index)=><li key={index}>{new Date(event.time).toLocaleString('zh-CN')} · {event.actorName} · {event.action}{event.warehouseId && ' · '+(warehouses.find(w=>w.id===event.warehouseId)?.name ?? event.warehouseId)}</li>)}</ul> : <p>暂无操作记录</p>)}
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
