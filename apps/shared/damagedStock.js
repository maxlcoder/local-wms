export function damagedTotal(warehouses, product) {
  const totals = new Map();
  for (const warehouse of warehouses) {
    for (const sku of Object.values(warehouse.skus ?? {})) {
      if (sku.productId !== product.productId) continue;
      totals.set(sku.unit, (totals.get(sku.unit) ?? 0) + (warehouse.damaged?.[sku.id] ?? 0));
    }
  }
  return totals.size ? [...totals].map(([unit, count]) => count + ' ' + unit).join('、') : '0';
}
