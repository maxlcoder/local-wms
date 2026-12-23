export async function api(path, token, body, method = body === undefined ? 'GET' : 'POST', key) {
  if (typeof token === 'object' && token !== null) {
    if (token.space) path = 'spaces/' + encodeURIComponent(token.space) + '/' + path;
    token = token.token;
  }
  const response = await fetch('/api/' + path, {
    method,
    headers:{
      'Content-Type':'application/json',
      ...(token ? {Authorization:'Bearer ' + token} : {}),
      ...(key ? {'Idempotency-Key':key} : {})
    },
    body:body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败'), {status:response.status});
  return data;
}

const collections = {warehouse:'warehouses',category:'categories',unit:'units'};
const movements = {receipt:'receipts',sale:'sales',return:'returns',count:'counts',recovery:'recoveries'};

export async function saveResource(token, {id,kind,warehouse,catalog,...fields}, state) {
  if (kind === 'catalog') {
    const {original,...product} = catalog;
    const existing = state.products.find(p => !p.archived && p.code === original);
    if (!original) return api('products',token,{...product,warehouse},'POST',id);
    if (!existing?.productId) throw new Error('请刷新商品列表后重试');
    const path = 'products/' + existing.productId;
    if (product.skus.length === 0) {
      await api(path,token,undefined,'DELETE',id);
      return api('inventory',token);
    }
    return api(path,token,{...product,warehouse},'PUT',id);
  }
  if (collections[kind]) return api(collections[kind],token,fields,'POST',id);
  const base = 'warehouses/' + warehouse + '/';
  if (kind === 'attach') return api(base+'skus/'+fields.sku,token,undefined,'PUT',id);
  if (!movements[kind]) throw new Error('未知库存操作');
  return api(base+movements[kind],token,fields,'POST',id);
}
