import AccountTools from '../shared/AccountTools';
import Spaces, {canOperate, exportWarehouse, useMemberPage} from '../shared/Spaces';
import {CaptchaImage,useCaptcha} from '@local-wms/shared/captcha';
import {damagedTotal} from '@local-wms/shared/damaged-stock';
import WarehouseSync from '@local-wms/shared/warehouse-sync';
import ProductLibrary from '@local-wms/shared/library';
import React, {useEffect, useRef, useState} from 'react';
import {
  Button, Card, Empty, Form, Input, List, NavBar, NoticeBar,
  Popup, SearchBar, Selector, Space, Tabs, Tag
} from 'antd-mobile';
import {api, saveResource} from '@local-wms/shared/api';
import CatalogEditor from '@local-wms/shared/catalog';
import '../shared/workspaceTheme.css';
import './mobile.css';

const sessionKey = 'wms-session';
const actions = {
  warehouse:'创建仓库', product:'新建商品', edit:'编辑商品', attach:'从商品库添加',
  receipt:'入库', sale:'销售', count:'盘点', return:'退货', damaged_return:'残次退货', recovery:'转为可售'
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
  const captcha = useCaptcha();
  const [answer,setAnswer] = useState("");
  return <Card title="门店库存" className="mobile-login">
    <Tabs activeKey={register ? 'register' : 'login'} onChange={key => {setRegister(key === 'register'); setAnswer(""); captcha.refresh();}}>
      <Tabs.Tab title="登录" key="login"/>
      <Tabs.Tab title="注册" key="register"/>
    </Tabs>
    <Form key={String(register)} layout="vertical" onFinish={async values => {
      if (!captcha.challenge || !/^\d{6}$/.test(answer) || busy) return;
      await submit(register,{...values,captchaId:captcha.challenge.id,captchaAnswer:answer});
      setAnswer('');
      captcha.refresh();
    }}
      footer={<Button block color="primary" type="submit" disabled={!captcha.challenge || !/^\d{6}$/.test(answer)} loading={busy}>{register ? '注册' : '登录'}</Button>}>
      <TextField name="name" label="账户" autoComplete="username"/>
      <Form.Item name="password" label="密码" rules={[{required:true,min:register ? 8 : 1,max:72,message:register?'请输入 8 至 72 个字符的密码':'请输入密码'}]}>
        <Input type="password" autoComplete={register ? 'new-password' : 'current-password'}/>
      </Form.Item>
      <Form.Item label="图形验证码">
        <CaptchaImage captcha={captcha} disabled={busy}/>
        <Input aria-label="图形验证码" value={answer} onChange={setAnswer} inputMode="numeric" maxLength={6} placeholder="输入图中的六位数字"/>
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
  if (kind === 'attach') return <ChoiceField name="sku" label="商品规格"
    options={state.products.filter(p => !p.archived && !Object.hasOwn(warehouse.stock,p.id))
      .map(p => ({value:p.id,label:`${p.code} · ${p.name} · ${p.spec}`}))}/>;
  const maximum = kind === 'return' ? record.qty - record.returned : kind === 'recovery' ? record.damagedBalance : 100000000;
  return <>
    {kind === 'count' && <p className="sheet-context">当前账面可售 {record.balance} · 残次 {record.damagedBalance}</p>}
    <Form.Item name="qty" label={kind === 'count' ? '实盘可售数量' : kind === 'receipt' ? '可售入库数量' : '数量'} rules={[{
      validator:(_, value) => /^\d+$/.test(value ?? '') && Number(value) >= (['count','receipt'].includes(kind) ? 0 : 1) &&
        Number(value) <= maximum ? Promise.resolve() : Promise.reject(new Error(`请输入有效数量（上限 ${maximum}）`))
    }]}>
      <Input inputMode="numeric"/>
    </Form.Item>
    {['receipt','count'].includes(kind) && <Form.Item name="damagedQty"
      label={kind === 'count' ? '实盘残次数量' : '残次入库数量'}
      rules={[{validator:(_,value) => /^\d+$/.test(value ?? '') && Number(value)<=100000000
        ? Promise.resolve() : Promise.reject(new Error('请输入有效残次数量'))}]}>
      <Input inputMode="numeric"/>
    </Form.Item>}
    {kind === 'return' && <ChoiceField name="condition" label="退货状态"
      options={[{value:'sellable',label:'可再次销售'},{value:'damaged',label:'残次'}]}/>}
    {kind === 'recovery' && <p className="sheet-context">当前可售 {record.balance} · 当前残次 {record.damagedBalance}。复检合格后填写转为可售的数量。</p>}
    <TextField name="note" label={kind === 'recovery' ? '复检或处理说明' : '备注'} maxLength={120} optional={kind !== 'recovery'}/>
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
    case 'attach':
      return {...result,sku:values.sku[0]};
    default:
      return {...result,sku:kind === 'return' ? record.sku : record.id,qty:Number(values.qty),note:values.note,
        ...(kind === 'count' ? {expected:record.balance,expectedDamaged:record.damagedBalance} : {}),
        ...(['receipt','count'].includes(kind) ? {damagedQty:Number(values.damagedQty)} : {}),
        ...(kind === 'return' ? {sale:record.id,damaged:values.condition[0] === 'damaged'} : {})};
  }
}

export default function MobileApp() {
  const [library,setLibrary] = useState(false);
  const [session, setSession] = useState(() => JSON.parse(sessionStorage.getItem(sessionKey) || 'null'));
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
  const [warehouseId, setWarehouseId] = useState('');
  const [switching, setSwitching] = useState(false);
  const [command, setCommand] = useState(null);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('stock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owner = !state?.grants;
  const warehouse = state?.warehouses.find(w => w.id === warehouseId) ?? state?.warehouses[0];
  const stock = warehouse ? Object.values(warehouse.skus ?? {}).filter(p =>
    !p.archived || warehouse.stock[p.id] > 0 || warehouse.damaged[p.id] > 0
  ) : [];
  const found = stock.filter(p => [p.name,p.code,p.spec,p.skuCode ?? "",p.barcode].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));

  function updateSession(value) {
    if (value) sessionStorage.setItem(sessionKey,JSON.stringify(value));
    else sessionStorage.removeItem(sessionKey);
    setSession(value);
    ++generation.current;
    setSpace(value?.spaceId ?? '');
    setLibrary(false);
    updateState(null);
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
      if (state?.grants && [403,404].includes(failure.status)) {
        setCommand(null);
        setState(null);
        try {
          setState(await api('inventory',client));
        } catch (refreshFailure) {
          if (refreshFailure.status === 401) updateSession(null);
          if (refreshFailure.status === 404) switchSpace(session.spaceId ?? '');
        }
      }
      setError(failure.message);
    } finally { setBusy(false); }
  }

  function switchSpace(id) {
    ++generation.current;
    setSpace(id);
    updateState(null);
    setLibrary(false);
    setQuery('');
    setError('');
    setWarehouseId('');
    setCommand(null);
    setSwitching(false);
    setTab('stock');
  }

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    api('inventory',client).then(data => {
      if (!cancelled) setState(data);
    }).catch(failure => {
      if (cancelled) return;
      if (failure.status === 401) updateSession(null);
      setError(failure.message);
    });
    return () => { cancelled = true; };
  },[session,space]);

  function open(kind, record) {
    setError('');
    setCommand({kind,record,warehouse:library ? undefined : warehouse,id:commandId()});
  }

  function submit(values) {
    return run(async () => {
      const result = await saveResource(client,buildCommand(command,values));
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
    <NavBar back={null} className="mobile-header" right={session && <AccountTools key={session.token} session={session} mobile disabled={busy || !!command}
      onAccepted={()=>setSpaceRevision(n=>n+1)} onSignedOut={message=>{updateSession(null);setError(message ?? '');}}/>}>
      衣仓
    </NavBar>
    <main className="mobile-main">
      {!command && feedback}
      {session && <Spaces key={session.token+spaceRevision} session={session} space={space} disabled={busy || !!command || !!state && (library || switching)} onChange={switchSpace} memberPage={memberPage} warehouses={state?.warehouses}/>}
      <div hidden={!!session && memberPage}>
      {!session ? <Login busy={busy} submit={(register,values) =>
        run(async () => updateSession(await api(register ? 'accounts' : 'sessions',null,values)))}/>
      : !state ? <p role="status">{error ? '暂时无法读取库存' : '正在读取库存…'}</p> : <>
        <div className="mobile-heading"><h1>{library ? "商品库" : "库存工作台"}</h1>
          {owner && !library && <Space><Button size="small" onClick={()=>setLibrary(true)}>商品库</Button>
            <Button color="primary" size="small" onClick={() => open('warehouse')}>创建仓库</Button></Space>}
        </div>
        {library ? <ProductLibrary initialWarehouse={warehouse?.id} state={state} token={client} onChange={setState} open={open} onBack={()=>setLibrary(false)}/> : warehouse ? <>
          <Card className="warehouse-card" title="当前仓库"
            extra={<Button size="mini" onClick={() => setSwitching(true)}>切换</Button>}>
            <strong>{warehouse.name}</strong> <Tag>{warehouse.type}</Tag>
            {space && (owner || state.grants[warehouse.id]?.canExport) && <Button size="mini" disabled={busy} onClick={()=>run(()=>exportWarehouse(client,warehouse.id))}>导出仓库</Button>}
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
            {owner && <Space wrap className="stock-actions">
              <Button size="small" onClick={() => open('product')}>新建商品</Button>
              <Button size="small" onClick={()=>setLibrary(true)}>从商品库添加</Button>
            </Space>}
            <SearchBar value={query} onChange={setQuery} placeholder="搜索商品、款号、规格或条码"/>
            {found.length ? <List className="mobile-list">{found.map(p => {
              const balance = warehouse.stock[p.id];
              return <List.Item key={p.id} extra={<Tag color={balance <= p.threshold ? 'warning' : 'success'}>可售 {balance} {p.unit}</Tag>}>
                <div className="stock-identity">
                  {(p.image || p.productImage) && <img className="catalog-thumbnail" src={p.image || p.productImage} alt="" loading="lazy"/>}
                  <div><strong>{p.name}{p.archived ? " · 已移除" : ""}</strong>
                    <small>{p.code} · {p.spec} · {p.category}{p.skuCode && " · SKU "+p.skuCode}</small></div>
                </div>
                <div className="stock-detail">规格残次 {warehouse.damaged?.[p.id] ?? 0} {p.unit} · 本仓整款残次 {damagedTotal([warehouse],p)}</div>
                <Space wrap className="item-actions">{[...(p.archived ? ['sale','count'] : ['receipt','sale','count']), ...(warehouse.damaged?.[p.id] > 0 ? ['recovery'] : [])].filter(kind=>canOperate(state,warehouse,kind)).map(kind =>
                  <Button size="mini" key={kind} onClick={() => open(kind,{...p,balance,damagedBalance:warehouse.damaged?.[p.id] ?? 0})}>{actions[kind]}</Button>)}
                  {owner && p.productId &&
                    <WarehouseSync token={client} warehouse={warehouse} product={p} units={state.units} categories={state.categories} canExport={state.products.some(item=>!item.archived && item.productId===p.productId)} onChange={setState}/>}</Space>
              </List.Item>;
            })}</List> : <Empty description={query ? '没有匹配的商品规格' : '当前仓库还没有商品'}/>}
          </> : warehouse.events.length ? <List className="mobile-list">{[...warehouse.events].reverse().map(event => {
            const product = warehouse.skus?.[event.sku] ?? state.products.find(p => p.id === event.sku);
            return <List.Item key={event.id} extra={event.kind === 'sale' && event.returned < event.qty && canOperate(state,warehouse,'return') &&
              <Button size="mini" onClick={() => open('return',event)}>退货</Button>}>
              <strong>{actions[event.kind]} · {product?.name} · {product?.spec}</strong>
              <div className="mobile-meta">数量 {event.qty} · 可售 {event.before} → {event.after}{event.damagedAfter != null && <> · 残次 {event.damagedBefore} → {event.damagedAfter}</>}</div>
              <div className="mobile-meta">{new Date(event.time).toLocaleString('zh-CN')}{event.note ? ' · ' + event.note : ''}</div>
            </List.Item>;
          })}</List> : <Empty description="暂无库存流水"/>}
        </> : <Empty description={owner ? "创建第一个仓库后开始管理库存" : "暂无已授权的仓库"}/>}
      </>}
      </div>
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
        {command.kind !== 'warehouse' && <p className="sheet-context">{command.warehouse?.name ?? "商品库"}</p>}
        {feedback}
        {['product','edit'].includes(command.kind) ? <CatalogEditor key={command.id} state={state} code={command.record?.code} busy={busy}
          submit={async body => {
            let success = false;
            await run(async () => {
              setState(await saveResource(client,{...body,id:commandId(),warehouse:command.warehouse?.id},state));
              if (body.kind === 'catalog') setCommand(null);
              success = true;
            });
            return success;
          }}/> : <Form key={command.id} layout="vertical" onFinish={submit}
          initialValues={{threshold:'2',condition:['sellable'],damagedQty:command.kind==='count'?String(command.record.damagedBalance):'0'}}
          footer={<Button block type="submit" color="primary" loading={busy}>确认</Button>}>
          <CommandFields command={command} state={state}/>
        </Form>}
      </>}
    </Popup>
  </>;
}
