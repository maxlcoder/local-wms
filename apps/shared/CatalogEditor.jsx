import React, {useState} from 'react';
import './catalog.css';
import {prepareImage} from './catalogImage.js';

const blank = () => ({spec:'',skuCode:'',unit:'件',barcode:'',threshold:2,image:''});
export default function CatalogEditor({state, code, submit, busy}) {
  const group = state.products.filter(p => !p.archived && p.code === code);
  const first = group[0];
  const [draft,setDraft] = useState({code:first?.code ?? '',name:first?.name ?? '',category:first?.category ?? '服装',
    image:first?.productImage ?? '',skus:group.length ? group.map(({id,spec,skuCode,unit,barcode,threshold,image}) => ({id,spec,skuCode,unit,barcode,threshold,image})) : [blank()]});
  const [error,setError] = useState('');
  const [optionName,setOptionName] = useState('');
  const [parent,setParent] = useState('');
  const [optionType,setOptionType] = useState('');
  const [reading,setReading] = useState(false);
  const categories = state.categories ?? [];
  function tree(parentName = '', depth = 0) {
    return categories.filter(c => c.parent === parentName).flatMap(c => [{...c,depth},...tree(c.name,depth+1)]);
  }
  const nodes = tree();
  const categoryOptions = nodes.map(c => <option key={c.name} value={c.name}>{'　'.repeat(c.depth)}{c.name}</option>);
  const update = (key,value) => setDraft(d => ({...d,[key]:value}));
  const updateSku = (index,key,value) => setDraft(d => ({...d,skus:d.skus.map((p,i) => i===index ? {...p,[key]:value} : p)}));
  async function image(file,apply) {
    if (!file) return;
    setError('');
    if (!['image/png','image/jpeg','image/webp'].includes(file.type)) {
      setError('请选择 JPG、PNG 或 WebP 图片。');
      return;
    }
    setReading(true);
    try {
      const prepared = await prepareImage(file);
      const value = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(prepared);
      });
      apply(value);
    } catch { setError('图片读取或压缩失败，请换一张图片重试。'); }
    finally { setReading(false); }
  }
  function picture(value,apply,label) {
    return <div className="catalog-picture"><label>{label}<input type="file" accept="image/png,image/jpeg,image/webp"
      onChange={e => { const file = e.target.files[0]; e.target.value=''; image(file,apply); }}/></label>
      {value && <><img src={value} alt={label}/><button type="button" onClick={()=>apply('')}>移除图片</button></>}</div>;
  }
  return <form className="catalog-editor" onSubmit={async e => {
    e.preventDefault();
    setError('');
    await submit({kind:'catalog',catalog:{...draft,original:code ?? '',previous:group.map(p=>p.id)}});
  }}>
    <fieldset disabled={busy || reading}>
      <label>商品名称<input required value={draft.name} onChange={e=>update('name',e.target.value)}/></label>
      <label>款号<input required value={draft.code} onChange={e=>update('code',e.target.value)}/></label>
      <div className="catalog-row"><label>品类<select required value={draft.category} onChange={e=>update('category',e.target.value)}>
        {!nodes.some(c=>c.name===draft.category) && <option value={draft.category}>{draft.category}</option>}
        {categoryOptions}</select></label>
        <button type="button" onClick={()=>setOptionType('category')}>新增品类</button>
        <button type="button" onClick={()=>setOptionType('unit')}>新增单位</button>
      </div>
      {optionType && <div className="catalog-option">
        <label>{optionType==='category'?'品类名称':'单位名称'}<input maxLength={40} value={optionName} onChange={e=>setOptionName(e.target.value)}/></label>
        {optionType==='category' && <label>父品类<select value={parent} onChange={e=>setParent(e.target.value)}><option value="">顶级品类</option>{categoryOptions}</select></label>}
        <button type="button" disabled={!optionName.trim()} onClick={async()=>{
          const name=optionName.trim();
          if (await submit({kind:optionType,name,parent})) {
            if (optionType==='category') update('category',name);
            setOptionType(''); setOptionName(''); setParent('');
          }
        }}>保存选项</button> <button type="button" onClick={()=>setOptionType('')}>取消</button>
      </div>}
      {picture(draft.image,value=>update('image',value),'商品图片')}
      {draft.skus.map((p,i)=><fieldset key={p.id ?? i} className="catalog-sku">
        <legend>规格 {i+1}</legend>
        <label>规格<input placeholder="例如 黑色 / M，留空为默认规格" value={p.spec} onChange={e=>updateSku(i,'spec',e.target.value)}/></label>
        <div className="catalog-row">
          <label>单位<select value={p.unit} onChange={e=>updateSku(i,'unit',e.target.value)}>{[...new Set([...(state.units??[]),p.unit])].map(unit=><option key={unit}>{unit}</option>)}</select></label>
          <label>SKU 编码<input value={p.skuCode ?? ""} maxLength={80} onChange={e=>updateSku(i,"skuCode",e.target.value)}/></label>
          <label>条码<input value={p.barcode} onChange={e=>updateSku(i,'barcode',e.target.value)}/></label>
          <label>低库存阈值<input required type="number" min="0" max="100000000" value={p.threshold} onChange={e=>updateSku(i,'threshold',Number(e.target.value))}/></label>
        </div>
        {picture(p.image,value=>updateSku(i,'image',value),'规格图片')}
        {(draft.skus.length>1 || code) && <button type="button" onClick={()=>update('skus',draft.skus.filter((_,index)=>index!==i))}>删除规格</button>}
      </fieldset>)}
      <div className="catalog-row"><button type="button" disabled={draft.skus.length>=24}
        onClick={()=>update('skus',[...draft.skus,blank()])}>添加规格</button>
        <button type="submit">保存商品</button></div>
    </fieldset>
    {reading && <p role="status">正在处理图片…</p>}
    {error && <p role="alert">{error}</p>}
  </form>;
}
