import AccountTools from './AccountTools';
import Spaces, {canOperate, exportWarehouse, useMemberPage} from './Spaces';
import {CaptchaImage,useCaptcha} from './Captcha.jsx';
import {damagedTotal} from './damagedStock.js';
import WarehouseSync from './WarehouseSync.jsx';
import ProductLibrary from './ProductLibrary.jsx';
import React, {useEffect, useRef, useState} from 'react';
import {Alert, Button, Card, ConfigProvider, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import './workspaceTheme.css';
import './style.css';
import {api, saveResource} from './api.js';
import CatalogEditor from './CatalogEditor.jsx';

const warehouseTypes = ['门店仓','后备仓','中心仓','其他'];
const kinds = {receipt:'入库', sale:'销售', count:'盘点', return:'退货', damaged_return:'残次退货', recovery:'转为可售'};
const choices = values => values.map(value => ({value,label:value}));
const required = [{required:true}];

function AuthForm({action,authenticate,busy}) {
  const captcha = useCaptcha();
  const [form] = Form.useForm();
  return <Form name={action} layout="vertical" onFinish={async values => {
    if (!captcha.challenge || busy) return;
    await authenticate({...values,captchaId:captcha.challenge.id},action);
    form.resetFields(['captchaAnswer']);
    captcha.refresh();
  }} form={form}>
    <Form.Item name="name" label="账户" rules={required}><Input autoComplete="username"/></Form.Item>
    <Form.Item name="password" label="密码" rules={[{required:true,min:action === 'register' ? 8 : 1,max:72}]}><Input.Password autoComplete={action === 'register' ? 'new-password' : 'current-password'}/></Form.Item>
    <CaptchaImage captcha={captcha} disabled={busy}/>
    <Form.Item name="captchaAnswer" label="图形验证码" rules={[{required:true,pattern:/^\d{6}$/,message:'请输入六位数字验证码'}]}>
      <Input inputMode="numeric" maxLength={6}/>
    </Form.Item>
    <Button disabled={!captcha.challenge} type="primary" htmlType="submit" loading={busy}>{action === 'register' ? '注册' : '登录'}</Button>
  </Form>;
}

export default function App() {
  const [library,setLibrary] = useState(false);
  const [session, setSession] = useState(() => JSON.parse(sessionStorage.getItem('wms-session') || 'null'));
  const memberPage = useMemberPage();
  const [spaceRevision,setSpaceRevision] = useState(0);
  const [space,setSpace] = useState(session?.spaceId ?? '');
  const client = session ? {token:session.token,space} : null;
  const [state, updateState] = useState(null);
  const generation = useRef(0);
  const currentGeneration = generation.current;
  function setState(value) {
    if (generation.current === currentGeneration) updateState(value);
  }
  const [warehouseId, setWarehouse] = useState('');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const owner = !state?.grants;
  const warehouse = state?.warehouses.find(w => w.id === warehouseId) ?? state?.warehouses[0];
  const stock = warehouse ? Object.values(warehouse.skus ?? {}).filter(p =>
    !p.archived || warehouse.stock[p.id] > 0 || warehouse.damaged[p.id] > 0
  ) : [];
  const shown = stock.filter(p => [p.name,p.code,p.spec,p.skuCode ?? "",p.barcode].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  const label = '仓库工作台';

  function changeSession(value) {
    if (value) sessionStorage.setItem('wms-session', JSON.stringify(value));
    else sessionStorage.removeItem('wms-session');
    setSession(value);
    ++generation.current;
    setSpace(value?.spaceId ?? '');
    setLibrary(false);
    setDialog(null);
    updateState(null);
    setWarehouse('');
  }
  function switchSpace(id) {
    ++generation.current;
    setSpace(id);
    updateState(null);
    setLibrary(false);
    setQuery('');
    setError('');
    setWarehouse('');
    setDialog(null);
  }

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    api('inventory',client).then(data => {
      if (!cancelled) setState(data);
    }).catch(e => {
      if (cancelled) return;
      if (e.status === 401) changeSession(null);
      setError(e.message);
    });
    return () => { cancelled = true; };
  },[session,space]);

  async function authenticate(values, action) {
    setBusy(true);
    setError('');
    try { changeSession(await api(action==='register' ? 'accounts' : 'sessions',null,values)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  function open(kind, record) {
    setError('');
    form.resetFields();
    setDialog({kind,record,warehouse:library ? undefined : warehouse?.id,id:crypto.randomUUID()});
  }

  async function submit() {
    const values = await form.validateFields().catch(() => null);
    if (!values || busy) return;
    const {kind,record,id,warehouse: target} = dialog;
    const body = {id,kind,warehouse:target,...values};
    if (record) body.sku = kind === 'return' ? record.sku : record.id;
    if (kind === 'return') {
      body.sale = record.id;
      body.damaged = values.damaged === 'damaged';
    }
    if (kind === 'count') {
      body.expected = record.balance;
      body.expectedDamaged = record.damagedBalance;
    }
    setBusy(true);
    try {
      setState(await saveResource(client,body));
      setDialog(null);
      setError('');
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const columns = [
    {title:'商品',render:(_,p) => <div className="stock-identity">
      {(p.image || p.productImage) && <img className="catalog-thumbnail" src={p.image || p.productImage} alt="" loading="lazy"/>}
      <div><strong>{p.name}{p.archived ? " · 已移除" : ""}</strong><small>{p.code} · {p.spec} · {p.category}{p.skuCode && " · SKU "+p.skuCode}</small></div>
    </div>},
    {title:'残次品',render:(_,p) => <><Tag>规格 {warehouse.damaged?.[p.id] ?? 0} {p.unit}</Tag>
      <div className="secondary">本仓整款 {damagedTotal([warehouse],p)}</div></>},
    {title:'可售',render:(_,p) => <Tag color={warehouse.stock[p.id] <= p.threshold ? 'volcano' : 'green'}>{warehouse.stock[p.id]} {p.unit}</Tag>},
    {title:'操作',render:(_,p) => <Space wrap>{[...(p.archived ? ['sale','count'] : ['receipt','sale','count']), ...(warehouse.damaged?.[p.id] > 0 ? ['recovery'] : [])].filter(kind=>canOperate(state,warehouse,kind)).map(kind =>
      <Button key={kind} size="small" onClick={() => open(kind,{...p,balance:warehouse.stock[p.id],damagedBalance:warehouse.damaged?.[p.id] ?? 0})}>{kinds[kind]}</Button>)}{owner && p.productId &&
                    <WarehouseSync token={client} warehouse={warehouse} product={p} units={state.units} categories={state.categories} canExport={state.products.some(item=>!item.archived && item.productId===p.productId)} onChange={setState}/>}</Space>}
  ];
  const events = [...(warehouse?.events ?? [])].reverse();
  const history = <Table rowKey="id" pagination={{pageSize:12}} dataSource={events} scroll={{x:550}} columns={[
    {title:'操作',dataIndex:'kind',render:value=>kinds[value]},
    {title:'规格',dataIndex:'sku',render:value=>(warehouse.skus?.[value] ?? state.products.find(p=>p.id===value))?.spec},
    {title:'数量',dataIndex:'qty'},
    {title:'残次变化',render:(_,e)=>e.damagedAfter == null ? '—' : `${e.damagedBefore} → ${e.damagedAfter}`},
    {title:'可售变化',render:(_,e)=>`${e.before} → ${e.after}`},
    {title:'时间',dataIndex:'time',render:value=>new Date(value).toLocaleString('zh-CN')},
    {title:'操作',render:(_,e)=>e.kind==='sale' && e.returned<e.qty && canOperate(state,warehouse,'return') && <Button size="small" onClick={()=>open('return',e)}>退货</Button>}
  ]}/>;
  const input = (name,label) => <Form.Item name={name} label={label} rules={required}><Input maxLength={80}/></Form.Item>;
  const select = (name,label,values) => <Form.Item name={name} label={label} rules={required}><Select options={choices(values)}/></Form.Item>;
  const kind = dialog?.kind;

  return <ConfigProvider locale={zhCN} theme={{token:{colorPrimary:'#854054',borderRadius:9,borderRadiusLG:14,colorBorderSecondary:'#ece4e6',colorText:'#30252b',colorTextSecondary:'#736671'}}}>
    <header><strong>衣仓</strong><span>{label}</span>{session && <AccountTools key={session.token} session={session} disabled={busy || !!dialog}
      onAccepted={()=>setSpaceRevision(n=>n+1)} onSignedOut={message=>{changeSession(null);setError(message ?? '');}}/>}</header>
    <main className="pc">
      {session && <Spaces key={session.token+spaceRevision} session={session} space={space} disabled={busy || !!dialog || library} onChange={switchSpace} memberPage={memberPage} showAudit warehouses={state?.warehouses}/>}
      <div hidden={!!session && memberPage}>
      {error && !dialog && <Alert type="error" showIcon message={error}/>}
      {!session ? <Card className="login"><h1>{label}</h1><Tabs items={[
        {key:'login',label:'登录',children:<AuthForm action="login" authenticate={authenticate} busy={busy}/>},
        {key:'register',label:'注册',children:<AuthForm action="register" authenticate={authenticate} busy={busy}/>}
      ]}/></Card> : !state ? <p>正在读取库存…</p> : <>
        <div className="heading"><div><span className="secondary">{session.name}</span><h1>{library ? '商品库' : label}</h1></div>{owner && !library && <Space><Button onClick={()=>setLibrary(true)}>商品库</Button><Button type="primary" onClick={()=>open('warehouse')}>创建仓库</Button></Space>}</div>
        {library ? <ProductLibrary initialWarehouse={warehouse?.id} state={state} token={client} onChange={setState} open={open} onBack={()=>setLibrary(false)}/> : warehouse ? <>
          <Card className="workspace-warehouse"><Space wrap>
            <Select aria-label="当前仓库" value={warehouse.id} options={state.warehouses.map(w=>({value:w.id,label:w.name+' · '+w.type}))} onChange={setWarehouse}/>
            {owner && <Button onClick={()=>setLibrary(true)}>从商品库添加</Button>}
            {space && (owner || state.grants[warehouse.id]?.canExport) && <Button onClick={()=>exportWarehouse(client,warehouse.id).catch(e=>setError(e.message))}>导出仓库</Button>}
          </Space></Card>
          <div className="metrics">{[[stock.length,'商品规格'],[stock.reduce((n,p)=>n+warehouse.stock[p.id],0),'可售库存'],[stock.filter(p=>warehouse.stock[p.id]<=p.threshold).length,'缺货及低库存']].map(([count,text])=><Card key={text}><strong>{count}</strong><div>{text}</div></Card>)}</div>
          <Card className="workspace-inventory"><Tabs items={[
            {key:'stock',label:'商品库存',children:<><Input.Search aria-label="搜索库存" placeholder="搜索品名、款号、规格或条码" value={query} onChange={e=>setQuery(e.target.value)}/><Table size="middle" scroll={{x:680}} rowKey="id" dataSource={shown} columns={columns} pagination={{pageSize:12}}/></>},
            {key:'history',label:'库存流水',children:history},
            ...(owner ? [{key:'warehouses',label:'仓库概览',children:<Table rowKey="id" dataSource={state.warehouses} columns={[
              {title:'仓库',dataIndex:'name'},{title:'类型',dataIndex:'type'},
              {title:'SKU 数',render:(_,w)=>Object.keys(w.stock).length},
              {title:'残次数量',render:(_,w)=>Object.values(w.damaged).reduce((a,b)=>a+b,0)}
            ]}/>}]:[])
          ]}/></Card>
        </> : <Card>{owner ? "创建第一个仓库后，即可开始管理库存。" : "暂无已授权的仓库"}</Card>}
      </>}
      </div>
    </main>
    <Modal open={Boolean(dialog)} title={kind==='warehouse'?'创建仓库':kind==='product'?'新建商品':kind==='edit'?'编辑商品':kind==='attach'?'从商品库添加':kinds[kind]} onCancel={()=>{if(!busy) setDialog(null);}} onOk={submit} footer={["product","edit"].includes(kind) ? null : undefined} confirmLoading={busy} afterClose={()=>form.resetFields()}>
      {error && <Alert type="error" message={error}/>}
      {['product','edit'].includes(kind) ? <CatalogEditor key={dialog.id} state={state} code={dialog.record?.code} busy={busy}
        submit={async body => {
          setBusy(true);
          setError('');
          try {
            setState(await saveResource(client,{...body,id:crypto.randomUUID(),warehouse:dialog.warehouse},state));
            if (body.kind==='catalog') setDialog(null);
            return true;
          } catch(e) { setError(e.message); return false; }
          finally { setBusy(false); }
        }}/> : <Form form={form} layout="vertical" preserve={false}>
        {kind==='warehouse' && <>{input('name','仓库名称')}{select('type','仓库类型',warehouseTypes)}</>}
        {kind==='attach' && <Form.Item name="sku" label="商品规格" rules={required}><Select options={state.products.filter(p=>!p.archived && !Object.hasOwn(warehouse.stock,p.id)).map(p=>({value:p.id,label:p.name+' · '+p.spec}))}/></Form.Item>}
        {kinds[kind] && <><Form.Item name="qty" label={kind==='count'?'实盘可售数量':kind==='receipt'?'可售入库数量':'数量'} rules={required}><InputNumber min={['receipt','count'].includes(kind)?0:1} max={kind==='recovery'?dialog.record.damagedBalance:100000000} precision={0}/></Form.Item>
          {['receipt','count'].includes(kind) && <Form.Item name="damagedQty" rules={required}
            label={kind==='count'?'实盘残次数量':'残次入库数量'}
            initialValue={kind==='count'?dialog.record.damagedBalance:0}>
            <InputNumber min={0} max={100000000} precision={0}/>
          </Form.Item>}
          {kind==='return' && <Form.Item name="damaged" label="退货状态" initialValue="sellable"><Select options={[{value:'sellable',label:'可再次销售'},{value:'damaged',label:'残次'}]}/></Form.Item>}
          {kind==='recovery' && <p>当前可售 {dialog.record.balance} · 当前残次 {dialog.record.damagedBalance}。复检合格后填写转为可售的数量。</p>}
          <Form.Item name="note" label={kind==='recovery'?'复检或处理说明':'备注'}
            rules={kind==='recovery'?[{required:true,whitespace:true}]:[]}><Input maxLength={120}/></Form.Item></>}
      </Form>}
    </Modal>
  </ConfigProvider>;
}
