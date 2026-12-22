import {damagedTotal} from './damagedStock.js';
import WarehouseSync from './WarehouseSync.jsx';
import React, {useState} from 'react';
import {api} from './api.js';
import './library.css';

export default function ProductLibrary({state, token, onChange, open, onBack, initialWarehouse}) {
  const [query,setQuery] = useState('');
  const [category,setCategory] = useState('');
  const [target,setTarget] = useState(initialWarehouse ?? '');
  const [pending,setPending] = useState(false);
  const [message,setMessage] = useState('');
  const warehouse = state.warehouses.find(w => w.id === target) ?? state.warehouses[0];
  const groups = new Map();
  const parents = new Map(state.categories.map(c => [c.name,c.parent]));
  const search = query.trim().toLowerCase();

  for (const sku of state.products) {
    if (sku.archived) continue;
    if (!groups.has(sku.productId)) groups.set(sku.productId,[]);
    groups.get(sku.productId).push(sku);
  }
  const visible = [...groups.values()].filter(rows => {
    let name = rows[0].category;
    while (name && name !== category) name = parents.get(name);
    if (category && name !== category) return false;
    return rows.some(p => [p.name,p.code,p.spec,p.skuCode ?? "",p.barcode].some(text => text.toLowerCase().includes(search)));
  });

  async function change(path, method, success) {
    setPending(true);
    setMessage('');
    try {
      const result = await api(path,token,undefined,method);
      onChange(result ?? await api('inventory',token));
      setMessage(success);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setPending(false);
    }
  }

  return <section className="product-library">
    <div className="library-toolbar">
      <button onClick={onBack} disabled={pending}>返回工作台</button>
      <button className="library-primary" disabled={pending} onClick={()=>open('product')}>＋ 新建商品</button>
    </div>
    <div className="library-filters">
      <input type="search" aria-label="搜索商品库" placeholder="品名、款号、规格或条码" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select aria-label="筛选品类" value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="">全部品类</option>
        {state.categories.map(c=><option key={c.name} value={c.name}>{c.parent && c.parent+' / '}{c.name}</option>)}
      </select>
    </div>
    <div className="library-toolbar">
      <span>{visible.length} 款 · {visible.reduce((sum,rows)=>sum+rows.length,0)} 个规格</span>
      {warehouse ? <label>加入到 <select disabled={pending} value={warehouse.id} onChange={e=>setTarget(e.target.value)}>
        {state.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
      </select></label> : <button onClick={()=>open('warehouse')}>创建仓库</button>}
    </div>
    {message && <p role="status">{message}</p>}
    {!visible.length && <p>{groups.size ? '没有符合条件的商品' : '商品库为空，可以先建档，再将规格加入仓库。'}</p>}
    {visible.map(rows=>{
      const item = rows[0];
      const cover = item.productImage || rows.find(p=>p.image)?.image;
      return <article key={item.productId}>
        <div className="library-toolbar">
          <div className="library-name">
            {cover && <img src={cover} alt={item.name}/>}
            <div><strong>{item.name}</strong><small>{item.code} · {item.category}</small><small>各仓整款残次 {damagedTotal(state.warehouses,item)}</small></div>
          </div>
          <div className="library-controls">
            <button disabled={pending} onClick={()=>open('edit',item)}>编辑商品</button>
            <button disabled={pending} onClick={()=>{
              if (window.confirm('确定归档「'+item.name+'」的全部规格？各仓余额和历史流水会保留。')) {
                change('products/'+item.productId,'DELETE','商品已归档');
              }
            }}>归档</button>
          </div>
        </div>
        {warehouse && <WarehouseSync token={token} warehouse={warehouse} product={item} onChange={onChange} fromLibrary/>}
        <details>
          <summary>{rows.length} 个规格 · 查看各仓库存</summary>
          {rows.map(p=>{
            const warehouseSKU = w => w.skus?.[p.id] ?? Object.values(w.skus ?? {}).find(
              row => row.catalogLink === p.id || (row.productId === p.productId && row.spec.toLowerCase() === p.spec.toLowerCase())
            );
            const attached = state.warehouses.flatMap(w => {
              const row = warehouseSKU(w);
              return row ? [{...w,skuId:row.id,unit:row.unit}] : [];
            });
            const inTarget = warehouse && Boolean(warehouseSKU(warehouse));
            return <div key={p.id} className="library-toolbar library-sku">
              <div className="library-name">
                {p.image && <img src={p.image} alt={p.spec}/>}
                <div><strong>{p.spec}</strong>{p.skuCode && <small>SKU {p.skuCode}</small>}{p.barcode && <small>条码 {p.barcode}</small>}
                  {!attached.length && <small>尚未加入仓库</small>}
                  {attached.map(w=><small key={w.id}>{w.name} · 可售 {w.stock[w.skuId]} {w.unit} · 残次 {w.damaged?.[w.skuId] ?? 0} {w.unit}</small>)}
                </div>
              </div>
              {warehouse && <button disabled={pending || inTarget} onClick={()=>change(
                'warehouses/'+warehouse.id+'/skus/'+p.id,'PUT',p.spec+' 已加入 '+warehouse.name
              )}>{inTarget ? '已加入' : '加入仓库'}</button>}
            </div>;
          })}
        </details>
      </article>;
    })}
  </section>;
}
