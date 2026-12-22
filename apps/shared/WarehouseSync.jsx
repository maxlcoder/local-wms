import React, {useState} from 'react';
import {prepareImage} from './catalogImage.js';
import {api} from './api.js';

export default function WarehouseSync({token,warehouse,product,units,categories,onChange,fromLibrary=false,canExport=true}) {
  const [form,setForm]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [image,setImage]=useState('');
  const [reading,setReading]=useState(false);
  async function selectImage(file) {
    if (!file) return;
    setReading(true);
    setMessage('');
    try {
      const prepared = await prepareImage(file);
      const data = await new Promise((resolve,reject)=>{
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(prepared);
      });
      setImage(data);
    } catch {
      setMessage('图片读取或压缩失败，请重新选择');
    } finally {
      setReading(false);
    }
  }
  async function submit(resource, data, method='POST') {
    setBusy(true);
    setMessage('');
    try {
      const path = 'warehouses/'+warehouse.id+'/products/'+product.productId+(resource ? '/'+resource : '');
      onChange(await api(path,token,data,method));
      setForm('');
      setMessage(method==='PUT'?(resource?'仓库规格已保存':'仓库商品已保存'):resource==='exports'?'新增规格同步完成':resource==='imports'?'同步完成':'仓库规格已新增');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <details className="product-library">
    <summary>{fromLibrary ? '同步到 '+warehouse.name : '编辑商品 / 规格'}</summary>
    {fromLibrary ? <div className="library-controls">
      <button disabled={busy} onClick={()=>submit('imports',{basic:true,specs:false})}>同步基础信息</button>
      <button disabled={busy} onClick={()=>submit('imports',{basic:false,specs:true})}>同步规格</button>
      <button disabled={busy} onClick={()=>submit('imports',{basic:true,specs:true})}>同步基础信息和规格</button>
    </div> : <>
      <div className="library-controls">
        <button disabled={busy || reading} onClick={()=>{
          setImage(product.productImage ?? '');
          setForm(form==='basic'?'':'basic');
        }}>编辑仓库商品</button>
        <button disabled={busy || reading} onClick={()=>setForm(form==='edit'?'':'edit')}>编辑规格</button>
        <button disabled={busy || reading} onClick={()=>setForm(form==='new'?'':'new')}>新增规格</button>
        <button disabled={busy || reading || !canExport} onClick={()=>submit('exports',{})}>将新增规格同步到商品库</button>
      </div>
      {form==='basic' ? <form className="catalog-editor" onSubmit={e=>{
        e.preventDefault();
        if (busy || reading) return;
        const fields=Object.fromEntries(new FormData(e.currentTarget));
        submit('',{...fields,productImage:image},'PUT');
      }}>
        <fieldset disabled={busy || reading}>
          <label>仓库款号<input name="code" required maxLength={80} defaultValue={product.code}/></label>
          <label>仓库品名<input name="name" required maxLength={80} defaultValue={product.name}/></label>
          <label>仓库品类<select name="category" defaultValue={product.category}>
            {[...new Set([product.category,...categories.map(c=>c.name)])].map(name=><option key={name}>{name}</option>)}
          </select></label>
          <label>仓库商品图<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
            selectImage(e.target.files[0]);
            e.target.value='';
          }}/></label>
          {image && <div className="catalog-picture">
            <img src={image} alt="仓库商品图"/>
            <button type="button" onClick={()=>setImage('')}>移除图片</button>
          </div>}
          <button type="submit">保存仓库商品</button>
        </fieldset>
      </form> : form && <form key={form} className="catalog-editor" onSubmit={e=>{
        e.preventDefault();
        const data=Object.fromEntries(new FormData(e.currentTarget));
        if (form==='edit') submit('skus/'+product.id,data,'PUT');
        else submit('skus',data);
      }}>
        <fieldset disabled={busy}>
          <label>规格名称<input name="spec" required maxLength={80} defaultValue={form==='edit'?product.spec:''}/></label>
          <label>SKU 编码<input name="skuCode" maxLength={80} defaultValue={form==='edit'?product.skuCode:''}/></label>
          <label>条码<input name="barcode" maxLength={80} defaultValue={form==='edit'?product.barcode:''}/></label>
          <label>计量单位<select name="unit" defaultValue={product.unit}>
            {[...new Set([...units,product.unit])].map(u=><option key={u}>{u}</option>)}
          </select></label>
          <button type="submit">{form==='edit'?'保存规格':'确认新增规格'}</button>
        </fieldset>
      </form>}
    </>}
    {reading && <p role="status">正在处理图片…</p>}
    {message && <p role="status">{message}</p>}
  </details>;
}
