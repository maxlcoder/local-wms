import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Alert, Button, Card, Form, Input, Popconfirm, Space, Table, Tabs, Tag} from 'antd';
import {api} from '@local-wms/shared/api';
import {CaptchaImage,useCaptcha} from '@local-wms/shared/captcha';
import 'antd/dist/reset.css';
import './platform.css';
import AccessManager from './AccessManager';

const sessionKey = 'wms-platform-session';
const platform = (path,token,body,method) => api('platform/'+path,token,body,method);

function Login({onLogin}) {
  const captcha = useCaptcha();
  const [form] = Form.useForm();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');

  async function submit(values) {
    if (!captcha.challenge || busy) return;
    setBusy(true);
    setError('');
    try {
      onLogin(await platform('sessions',null,{...values,captchaId:captcha.challenge.id}));
    } catch (failure) {
      setError(failure.message);
      form.resetFields(['captchaAnswer']);
      captcha.refresh();
    } finally {
      setBusy(false);
    }
  }

  return <Card className="platform-login" title="平台管理员登录">
    {error && <Alert type="error" showIcon message={error}/>}
    <Form form={form} layout="vertical" onFinish={submit}>
      <Form.Item name="name" label="管理员账号" rules={[{required:true}]}>
        <Input autoComplete="username" maxLength={120}/>
      </Form.Item>
      <Form.Item name="password" label="密码" rules={[{required:true}]}>
        <Input.Password autoComplete="current-password" maxLength={72}/>
      </Form.Item>
      <CaptchaImage captcha={captcha} disabled={busy}/>
      <Form.Item name="captchaAnswer" label="图形验证码" rules={[{required:true,pattern:/^\d{6}$/}]}>
        <Input inputMode="numeric" maxLength={6}/>
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy} disabled={!captcha.challenge}>登录</Button>
    </Form>
  </Card>;
}

const initialData = {access:null,accounts:[],spaces:[],audit:[],roles:[],administrators:[],accessAudit:[]};

function PlatformApp() {
  const [session,setSession] = useState(()=>JSON.parse(sessionStorage.getItem(sessionKey) || 'null'));
  const [data,setData] = useState(initialData);
  const [query,setQuery] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');

  function changeSession(next) {
    if (next) sessionStorage.setItem(sessionKey,JSON.stringify(next));
    else sessionStorage.removeItem(sessionKey);
    setSession(next);
    setData(initialData);
    setQuery('');
  }

  async function load(token) {
    const access = await platform('sessions/current',token);
    const routes = [
      ['accounts','accounts','accounts.read'],
      ['spaces','spaces','spaces.read'],
      ['audit','audit-events','audit.read'],
      ['roles','roles'],
      ['administrators','administrators'],
      ['accessAudit','access-audit-events']
    ];
    const allowed = routes.filter(([, ,permission])=>access.superAdmin || (permission && access.permissions.includes(permission)));
    const views = await Promise.all(allowed.map(async ([key,path])=>{
      try {return [key,await platform(path,token)];}
      catch (failure) {if (failure.status===403) return [key,[]]; throw failure;}
    }));
    return {...initialData,...Object.fromEntries(views),access};
  }

  const can = permission => data.access?.superAdmin || data.access?.permissions?.includes(permission);

  function showError(failure) {
    if (failure.status===401) changeSession(null);
    setError(failure.message);
  }

  useEffect(()=>{
    if (!session) return;
    let active = true;
    setBusy(true);
    load(session.token).then(result=>{if (active) setData(result);})
      .catch(failure=>{if (active) showError(failure);})
      .finally(()=>{if (active) setBusy(false);});
    return ()=>{active=false;};
  },[session]);

  async function run(operation) {
    setBusy(true);
    setError('');
    try {await operation();return true;}
    catch (failure) {
      showError(failure);
      if (failure.status===403 && session) {
        setData(initialData);
        try {setData(await load(session.token));}
        catch (refreshFailure) {showError(refreshFailure);}
      }
      return false;
    }
    finally {setBusy(false);}
  }

  const accountColumns = [
    {title:'账号',dataIndex:'name'},
    {title:'状态',dataIndex:'disabled',render:disabled=><Tag color={disabled?'red':'green'}>{disabled?'已停用':'正常'}</Tag>},
    ...(can('accounts.status') ? [{title:'操作',render:(_,account)=>{
      const action = account.disabled ? '恢复' : '停用';
      return <Popconfirm title={action+'账号 '+account.name+'？'}
        description={account.disabled ? '恢复后用户需要重新登录。' : '停用后当前会话失效。'}
        okText={action} cancelText="取消" onConfirm={()=>run(async()=>{
          const updated = await platform('accounts/'+account.id,session.token,{disabled:!account.disabled},'PATCH');
          setData(previous=>({...previous,accounts:previous.accounts.map(item=>item.id===updated.id?updated:item)}));
          setData(await load(session.token));
        })}><Button size="small" danger={!account.disabled} disabled={busy}>{action}</Button></Popconfirm>;
    }}] : [])
  ];

  return <>
    <header className="platform-header"><strong>衣仓 · 平台管理</strong>
      {session && <Space>{session.name}<Button size="small" disabled={busy} onClick={()=>run(async()=>{
        await platform('sessions/current',session.token,undefined,'DELETE');
        changeSession(null);
      })}>退出</Button></Space>}
    </header>
    <main className="platform-main">
      {error && <Alert type="error" showIcon message={error}/>}
      {!session ? <Login onLogin={next=>{setError('');changeSession(next);}}/> : <Card>
        <Button disabled={busy} onClick={()=>run(async()=>setData(await load(session.token)))}>刷新</Button>
        {data.access && !data.access.superAdmin && !data.access.permissions.some(permission=>['accounts.read','spaces.read','audit.read'].includes(permission)) &&
          <p>暂无可访问的页面，请联系超级管理员分配角色。</p>}
        <Tabs items={[
          ...(can('accounts.read') ? [{key:'accounts',label:'账号',children:<>
            <Space wrap><Input aria-label="搜索账号" placeholder="搜索账号" value={query} onChange={event=>setQuery(event.target.value)}/>
            </Space>
            <Table rowKey="id" loading={busy} columns={accountColumns} dataSource={data.accounts.filter(account=>account.name.toLowerCase().includes(query.trim().toLowerCase()))}/>
          </>}] : []),
          ...(can('spaces.read') ? [{key:'spaces',label:'空间',children:<Table rowKey="id" loading={busy} dataSource={data.spaces} columns={[
            {title:'所有者',dataIndex:'ownerName'},{title:'空间 ID',dataIndex:'id',responsive:['md']},
            {title:'仓库数',dataIndex:'warehouseCount'},{title:'成员数',dataIndex:'memberCount'}
          ]}/>}]: []),
          ...(can('audit.read') ? [{key:'audit',label:'平台审计',children:<Table rowKey="id" loading={busy} dataSource={data.audit} columns={[
            {title:'管理员',dataIndex:'adminName'},{title:'账号',dataIndex:'accountName'},
            {title:'动作',dataIndex:'disabled',render:disabled=>disabled?'停用':'恢复'},
            {title:'时间',dataIndex:'time',render:time=>new Date(time).toLocaleString('zh-CN')}
          ]}/>}]: []),
          ...(data.access?.superAdmin ? [{key:'access',label:'权限设置',children:<AccessManager
            roles={data.roles} administrators={data.administrators} audit={data.accessAudit} busy={busy}
            write={(path,body,method)=>run(async()=>{
              await platform(path,session.token,body,method);
              setData(await load(session.token));
            })}/>}] : [])
        ]}/>
      </Card>}
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<PlatformApp/>);
