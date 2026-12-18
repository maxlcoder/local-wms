import React, {useEffect, useState} from 'react';
import {Alert, Button, Card, ConfigProvider, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import './style.css';
import {api} from './api.js';

const categories = ['服装','帽子','首饰','其他'];
const warehouseTypes = ['门店仓','后备仓','中心仓','其他'];
const units = ['件','顶','对','条','套'];
const kinds = {receipt:'入库', sale:'销售', count:'盘点', return:'退货', damaged_return:'残次退货'};
const choices = values => values.map(value => ({value,label:value}));
const required = [{required:true}];

export default function App({mode}) {
  const [session, setSession] = useState(() => JSON.parse(sessionStorage.getItem('wms-session') || 'null'));
  const [state, setState] = useState(null);
  const [warehouseId, setWarehouse] = useState('');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const warehouse = state?.warehouses.find(w => w.id === warehouseId) ?? state?.warehouses[0];
  const stock = state?.products.filter(p => warehouse && Object.hasOwn(warehouse.stock,p.id)) ?? [];
  const shown = stock.filter(p => [p.name,p.code,p.spec,p.barcode].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  const label = {pc:'仓库工作台',admin:'仓库管理后台'}[mode];

  function changeSession(value) {
    if (value) sessionStorage.setItem('wms-session', JSON.stringify(value));
    else sessionStorage.removeItem('wms-session');
    setSession(value);
    setState(null);
    setWarehouse('');
  }
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    api('state',session.token).then(data => {
      if (!cancelled) setState(data);
    }).catch(e => {
      if (cancelled) return;
      if (e.status === 401) changeSession(null);
      setError(e.message);
    });
    return () => { cancelled = true; };
  },[session]);

  async function authenticate(values, action) {
    setBusy(true);
    setError('');
    try { changeSession(await api(action,null,values)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  function open(kind, record) {
    setError('');
    form.resetFields();
    setDialog({kind,record,warehouse:warehouse?.id,id:crypto.randomUUID()});
  }

  async function submit() {
    const values = await form.validateFields().catch(() => null);
    if (!values || busy) return;
    const {kind,record,id,warehouse: target} = dialog;
    const body = {id,kind,warehouse:target,...values};
    if (kind === 'product') body.product = values;
    if (record) body.sku = kind === 'return' ? record.sku : record.id;
    if (kind === 'return') {
      body.sale = record.id;
      body.damaged = values.damaged === 'damaged';
    }
    if (kind === 'count') body.expected = record.balance;
    setBusy(true);
    try {
      setState(await api('commands',session.token,body));
      setDialog(null);
      setError('');
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const authForm = action => <Form layout="vertical" onFinish={values => authenticate(values,action)}>
    <Form.Item name="name" label="账户" rules={required}><Input autoComplete="username"/></Form.Item>
    <Form.Item name="password" label="密码" rules={[{required:true,min:8,max:72}]}><Input.Password autoComplete={action === 'register' ? 'new-password' : 'current-password'}/></Form.Item>
    <Button type="primary" htmlType="submit" loading={busy}>{action === 'register' ? '注册' : '登录'}</Button>
  </Form>;
  const columns = [
    {title:'商品',render:(_,p) => <><strong>{p.name}</strong><div className="secondary">{p.code} · {p.spec} · {p.category}</div></>},
    {title:'可售',render:(_,p) => <Tag color={warehouse.stock[p.id] <= p.threshold ? 'volcano' : 'green'}>{warehouse.stock[p.id]} {p.unit}</Tag>},
    {title:'操作',render:(_,p) => <Space wrap>{['receipt','sale','count'].map(kind =>
      <Button key={kind} size="small" onClick={() => open(kind,{...p,balance:warehouse.stock[p.id]})}>{kinds[kind]}</Button>)}</Space>}
  ];
  const events = [...(warehouse?.events ?? [])].reverse();
  const history = <Table rowKey="id" pagination={{pageSize:12}} dataSource={events} scroll={{x:550}} columns={[
    {title:'操作',dataIndex:'kind',render:value=>kinds[value]},
    {title:'规格',dataIndex:'sku',render:value=>state.products.find(p=>p.id===value)?.spec},
    {title:'数量',dataIndex:'qty'},
    {title:'可售变化',render:(_,e)=>`${e.before} → ${e.after}`},
    {title:'时间',dataIndex:'time',render:value=>new Date(value).toLocaleString('zh-CN')},
    {title:'操作',render:(_,e)=>e.kind==='sale' && e.returned<e.qty && <Button size="small" onClick={()=>open('return',e)}>退货</Button>}
  ]}/>;
  const input = (name,label) => <Form.Item name={name} label={label} rules={required}><Input maxLength={80}/></Form.Item>;
  const select = (name,label,values) => <Form.Item name={name} label={label} rules={required}><Select options={choices(values)}/></Form.Item>;
  const kind = dialog?.kind;

  return <ConfigProvider locale={zhCN} theme={{token:{colorPrimary:'#854054',borderRadius:10}}}>
    <header><strong>衣仓</strong><span>{label}</span>{session && <Button size="small" onClick={async()=> {
      try { await api('logout',session.token,{}); changeSession(null); }
      catch(e) { if(e.status===401) changeSession(null); else setError(e.message); }
    }}>退出</Button>}</header>
    <main className={mode}>
      {error && !dialog && <Alert type="error" showIcon message={error}/>}
      {!session ? <Card className="login"><h1>{label}</h1><Tabs items={[
        {key:'login',label:'登录',children:authForm('login')},
        {key:'register',label:'注册',children:authForm('register')}
      ]}/></Card> : !state ? <p>正在读取库存…</p> : <>
        <div className="heading"><div><span className="secondary">{session.name}</span><h1>{label}</h1></div><Button type="primary" onClick={()=>open('warehouse')}>创建仓库</Button></div>
        {warehouse ? <>
          <Card><Space wrap>
            <Select aria-label="当前仓库" value={warehouse.id} options={state.warehouses.map(w=>({value:w.id,label:w.name+' · '+w.type}))} onChange={setWarehouse}/>
            <Button onClick={()=>open('product')}>新建规格</Button><Button onClick={()=>open('attach')}>从商品库添加</Button>
          </Space></Card>
          <div className="metrics">{[[stock.length,'商品规格'],[stock.reduce((n,p)=>n+warehouse.stock[p.id],0),'可售库存'],[stock.filter(p=>warehouse.stock[p.id]<=p.threshold).length,'缺货及低库存']].map(([count,text])=><Card key={text}><strong>{count}</strong><div>{text}</div></Card>)}</div>
          <Card><Tabs items={[
            {key:'stock',label:'商品库存',children:<><Input.Search aria-label="搜索库存" placeholder="搜索品名、款号、规格或条码" value={query} onChange={e=>setQuery(e.target.value)}/><Table size="middle" rowKey="id" dataSource={shown} columns={columns} pagination={{pageSize:12}}/></>},
            {key:'history',label:'库存流水',children:history},
            ...(mode==='admin' ? [{key:'warehouses',label:'仓库概览',children:<Table rowKey="id" dataSource={state.warehouses} columns={[
              {title:'仓库',dataIndex:'name'},{title:'类型',dataIndex:'type'},
              {title:'SKU 数',render:(_,w)=>Object.keys(w.stock).length},
              {title:'残次数量',render:(_,w)=>Object.values(w.damaged).reduce((a,b)=>a+b,0)}
            ]}/>}]:[])
          ]}/></Card>
        </> : <Card>创建第一个仓库后，即可开始管理库存。</Card>}
      </>}
    </main>
    <Modal open={Boolean(dialog)} title={kind==='warehouse'?'创建仓库':kind==='product'?'新建商品规格':kind==='attach'?'从商品库添加':kinds[kind]} onCancel={()=>{if(!busy) setDialog(null);}} onOk={submit} confirmLoading={busy} afterClose={()=>form.resetFields()}>
      {error && <Alert type="error" message={error}/>}
      <Form form={form} layout="vertical" preserve={false}>
        {kind==='warehouse' && <>{input('name','仓库名称')}{select('type','仓库类型',warehouseTypes)}</>}
        {kind==='product' && <>{input('code','款号')}{input('name','商品名称')}{select('category','品类',categories)}
          <Form.Item name="spec" label="规格"><Input placeholder="例如 黑色 / M，留空为默认规格"/></Form.Item>
          {select('unit','计量单位',units)}
          <Form.Item name="barcode" label="条码"><Input/></Form.Item><Form.Item name="threshold" label="低库存阈值" initialValue={2}><InputNumber min={0} precision={0}/></Form.Item></>}
        {kind==='attach' && <Form.Item name="sku" label="商品规格" rules={required}><Select options={state.products.filter(p=>!Object.hasOwn(warehouse.stock,p.id)).map(p=>({value:p.id,label:p.name+' · '+p.spec}))}/></Form.Item>}
        {kinds[kind] && <><Form.Item name="qty" label={kind==='count'?'实盘数量':'数量'} rules={required}><InputNumber min={kind==='count'?0:1} precision={0}/></Form.Item>
          {kind==='return' && <Form.Item name="damaged" label="退货状态" initialValue="sellable"><Select options={[{value:'sellable',label:'可再次销售'},{value:'damaged',label:'残次'}]}/></Form.Item>}
          <Form.Item name="note" label="备注"><Input maxLength={120}/></Form.Item></>}
      </Form>
    </Modal>
  </ConfigProvider>;
}
