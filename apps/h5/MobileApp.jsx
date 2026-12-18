import React, {useEffect, useState} from 'react';
import {
  Button, Card, Empty, Form, Input, List, NavBar, NoticeBar,
  Popup, SearchBar, Selector, Space, Tabs, Tag
} from 'antd-mobile';
import {api} from '@local-wms/shared/api';
import './mobile.css';

const sessionKey = 'wms-session';
const actions = {
  warehouse:'创建仓库', product:'新建商品规格', attach:'从商品库添加',
  receipt:'入库', sale:'销售', count:'盘点', return:'退货', damaged_return:'残次退货'
};
const required = [{required:true, message:'请填写或选择此项'}];
const option = values => values.map(value => ({value,label:value}));

function TextField({name, label, optional, ...props}) {
  return <Form.Item name={name} label={label} rules={optional ? [] : required}>
    <Input {...props}/>
  </Form.Item>;
}

function ChoiceField({name, label, options}) {
  return <Form.Item name={name} label={label}
    rules={[{validator:(_, values) => values?.length ? Promise.resolve() : Promise.reject(new Error('请选择'))}]}>
    <Selector options={options}/>
  </Form.Item>;
}

function Login({submit, busy}) {
  const [register, setRegister] = useState(false);
  return <Card title="门店库存" className="mobile-login">
    <Tabs activeKey={register ? 'register' : 'login'} onChange={key => setRegister(key === 'register')}>
      <Tabs.Tab title="登录" key="login"/>
      <Tabs.Tab title="注册" key="register"/>
    </Tabs>
    <Form key={String(register)} layout="vertical" onFinish={values => submit(register,values)}
      footer={<Button block color="primary" type="submit" loading={busy}>{register ? '注册' : '登录'}</Button>}>
      <TextField name="name" label="账户" autoComplete="username"/>
      <Form.Item name="password" label="密码" rules={[{required:true,min:8,max:72,message:'请输入 8 至 72 个字符的密码'}]}>
        <Input type="password" autoComplete={register ? 'new-password' : 'current-password'}/>
      </Form.Item>
    </Form>
  </Card>;
}

function CommandFields({command, state}) {
  const {kind, warehouse, record} = command;
  if (kind === 'warehouse') return <>
    <TextField name="name" label="仓库名称" maxLength={60}/>
    <ChoiceField name="type" label="仓库类型" options={option(['门店仓','后备仓','中心仓','其他'])}/>
  </>;
  if (kind === 'product') return <>
    <TextField name="code" label="款号" maxLength={80}/>
    <TextField name="name" label="商品名称" maxLength={80}/>
    <ChoiceField name="category" label="品类" options={option(['服装','帽子','首饰','其他'])}/>
    <TextField name="spec" label="规格" optional placeholder="例如 黑色 / M"/>
    <ChoiceField name="unit" label="计量单位" options={option(['件','顶','对','条','套'])}/>
    <TextField name="barcode" label="条码" optional/>
    <Form.Item name="threshold" label="低库存阈值"
      rules={[{pattern:/^\d{1,8}$/,message:'请输入非负整数'}]}>
      <Input inputMode="numeric"/>
    </Form.Item>
  </>;
  if (kind === 'attach') return <ChoiceField name="sku" label="商品规格"
    options={state.products.filter(p => !Object.hasOwn(warehouse.stock,p.id))
      .map(p => ({value:p.id,label:`${p.code} · ${p.name} · ${p.spec}`}))}/>;
  const maximum = kind === 'return' ? record.qty - record.returned : 100000000;
  return <>
    {kind === 'count' && <p className="sheet-context">当前账面库存 {record.balance}</p>}
    <Form.Item name="qty" label={kind === 'count' ? '实盘数量' : '数量'} rules={[{
      validator:(_, value) => /^\d+$/.test(value ?? '') && Number(value) >= (kind === 'count' ? 0 : 1) &&
        Number(value) <= maximum ? Promise.resolve() : Promise.reject(new Error(`请输入有效数量（上限 ${maximum}）`))
    }]}>
      <Input inputMode="numeric"/>
    </Form.Item>
    {kind === 'return' && <ChoiceField name="condition" label="退货状态"
      options={[{value:'sellable',label:'可再次销售'},{value:'damaged',label:'残次'}]}/>}
    <TextField name="note" label="备注" maxLength={120} optional/>
  </>;
}

function commandId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
}

function buildCommand(command, values) {
  const {kind, id, warehouse, record} = command;
  const result = {kind,id,warehouse:warehouse?.id};
  switch (kind) {
    case 'warehouse':
      return {...result,name:values.name,type:values.type[0]};
    case 'product':
      return {...result,product:{...values,category:values.category[0],unit:values.unit[0],threshold:Number(values.threshold || 0)}};
    case 'attach':
      return {...result,sku:values.sku[0]};
    default:
      return {...result,sku:kind === 'return' ? record.sku : record.id,qty:Number(values.qty),note:values.note,
        ...(kind === 'count' ? {expected:record.balance} : {}),
        ...(kind === 'return' ? {sale:record.id,damaged:values.condition[0] === 'damaged'} : {})};
  }
}

export default function MobileApp() {
  const [session, setSession] = useState(() => JSON.parse(sessionStorage.getItem(sessionKey) || 'null'));
  const [state, setState] = useState(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [switching, setSwitching] = useState(false);
  const [command, setCommand] = useState(null);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('stock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const warehouse = state?.warehouses.find(w => w.id === warehouseId) ?? state?.warehouses[0];
  const stock = warehouse ? state.products.filter(p => Object.hasOwn(warehouse.stock,p.id)) : [];
  const found = stock.filter(p => [p.name,p.code,p.spec,p.barcode].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));

  function updateSession(value) {
    if (value) sessionStorage.setItem(sessionKey,JSON.stringify(value));
    else sessionStorage.removeItem(sessionKey);
    setSession(value);
    setState(null);
    setWarehouseId('');
    setSwitching(false);
    setCommand(null);
    setTab('stock');
    setQuery('');
  }

  async function run(operation) {
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (failure) {
      if (failure.status === 401 && session) updateSession(null);
      setError(failure.message);
    } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    api('state',session.token).then(data => {
      if (!cancelled) setState(data);
    }).catch(failure => {
      if (cancelled) return;
      if (failure.status === 401) updateSession(null);
      setError(failure.message);
    });
    return () => { cancelled = true; };
  },[session]);

  function open(kind, record) {
    setError('');
    setCommand({kind,record,warehouse,id:commandId()});
  }

  function submit(values) {
    return run(async () => {
      const result = await api('commands',session.token,buildCommand(command,values));
      setState(result);
      if (command.kind === 'warehouse') {
        const created = result.warehouses.find(w => w.name === values.name.trim());
        if (created) {
          setWarehouseId(created.id);
          setQuery('');
          setTab('stock');
        }
      }
      setCommand(null);
    });
  }

  const feedback = error && <NoticeBar color="alert" content={error} wrap/>;
  return <>
    <NavBar back={null} className="mobile-header" right={session && <Button size="mini" disabled={busy}
      onClick={() => run(async () => { await api('logout',session.token,{}); updateSession(null); })}>退出</Button>}>
      衣仓
    </NavBar>
    <main className="mobile-main">
      {!command && feedback}
      {!session ? <Login busy={busy} submit={(register,values) =>
        run(async () => updateSession(await api(register ? 'register' : 'login',null,values)))}/>
      : !state ? <p role="status">{error ? '暂时无法读取库存' : '正在读取库存…'}</p> : <>
        <div className="mobile-heading"><h1>库存工作台</h1>
          <Button color="primary" size="small" onClick={() => open('warehouse')}>创建仓库</Button>
        </div>
        {warehouse ? <>
          <Card className="warehouse-card" title="当前仓库"
            extra={<Button size="mini" onClick={() => setSwitching(true)}>切换</Button>}>
            <strong>{warehouse.name}</strong> <Tag>{warehouse.type}</Tag>
            <div className="mobile-summary">
              <span><strong>{stock.length}</strong> 个规格</span>
              <span><strong>{stock.filter(p => warehouse.stock[p.id] <= p.threshold).length}</strong> 个缺货或低库存</span>
            </div>
          </Card>
          <Tabs activeKey={tab} onChange={setTab}>
            <Tabs.Tab title="商品库存" key="stock"/>
            <Tabs.Tab title="库存流水" key="history"/>
          </Tabs>
          {tab === 'stock' ? <>
            <Space wrap className="stock-actions">
              <Button size="small" onClick={() => open('product')}>新建规格</Button>
              <Button size="small" disabled={stock.length === state.products.length} onClick={() => open('attach')}>从商品库添加</Button>
            </Space>
            <SearchBar value={query} onChange={setQuery} placeholder="搜索商品、款号、规格或条码"/>
            {found.length ? <List className="mobile-list">{found.map(p => {
              const balance = warehouse.stock[p.id];
              return <List.Item key={p.id} extra={<Tag color={balance <= p.threshold ? 'warning' : 'success'}>{balance} {p.unit}</Tag>}>
                <strong>{p.name}</strong>
                <div className="mobile-meta">{p.code} · {p.spec} · {p.category}</div>
                <Space wrap className="item-actions">{['receipt','sale','count'].map(kind =>
                  <Button size="mini" key={kind} onClick={() => open(kind,{...p,balance})}>{actions[kind]}</Button>)}</Space>
              </List.Item>;
            })}</List> : <Empty description={query ? '没有匹配的商品规格' : '当前仓库还没有商品'}/>}
          </> : warehouse.events.length ? <List className="mobile-list">{[...warehouse.events].reverse().map(event => {
            const product = state.products.find(p => p.id === event.sku);
            return <List.Item key={event.id} extra={event.kind === 'sale' && event.returned < event.qty &&
              <Button size="mini" onClick={() => open('return',event)}>退货</Button>}>
              <strong>{actions[event.kind]} · {product?.name} · {product?.spec}</strong>
              <div className="mobile-meta">数量 {event.qty} · 可售 {event.before} → {event.after}</div>
              <div className="mobile-meta">{new Date(event.time).toLocaleString('zh-CN')}{event.note ? ' · ' + event.note : ''}</div>
            </List.Item>;
          })}</List> : <Empty description="暂无库存流水"/>}
        </> : <Empty description="创建第一个仓库后开始管理库存"/>}
      </>}
    </main>
    <Popup visible={switching} onMaskClick={() => setSwitching(false)} bodyClassName="mobile-sheet">
      <NavBar back={null} right={<Button size="mini" onClick={() => setSwitching(false)}>关闭</Button>}>切换仓库</NavBar>
      <List>{state?.warehouses.map(w => <List.Item key={w.id} description={w.type} onClick={() => {
        setWarehouseId(w.id);
        setSwitching(false);
        setQuery('');
      }} extra={w.id === warehouse?.id ? <Tag color="primary">当前</Tag> : null}>{w.name}</List.Item>)}</List>
    </Popup>
    <Popup visible={Boolean(command)} onMaskClick={() => { if (!busy) setCommand(null); }} bodyClassName="mobile-sheet">
      {command && <>
        <NavBar back={null} right={<Button disabled={busy} size="mini" onClick={() => setCommand(null)}>关闭</Button>}>{actions[command.kind]}</NavBar>
        {command.kind !== 'warehouse' && <p className="sheet-context">{command.warehouse.name}</p>}
        {feedback}
        <Form key={command.id} layout="vertical" onFinish={submit}
          initialValues={{threshold:'2',condition:['sellable']}}
          footer={<Button block type="submit" color="primary" loading={busy}>确认</Button>}>
          <CommandFields command={command} state={state}/>
        </Form>
      </>}
    </Popup>
  </>;
}
