export async function api(path, token, body) {
  const response = await fetch('/api/' + path, {
    method:body === undefined ? 'GET' : 'POST',
    headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer ' + token} : {})},
    body:body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败'), {status:response.status});
  return data;
}
