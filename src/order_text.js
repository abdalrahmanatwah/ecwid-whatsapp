// Short "what's in this order" text for owner alerts: "Shoe name (مقاس 42) + …".
export function itemsText(order) {
  return (order?.items || []).map((i) => {
    const name = String(i.name || '').replace(/\s*-\s*499K Sneakers\s*$/i, '').trim();
    const size = (i.selectedOptions || []).map((x) => x.value).filter(Boolean).join(' / ');
    return name + (size ? ` (مقاس ${size})` : '') + (i.quantity > 1 ? ` ×${i.quantity}` : '');
  }).join(' + ');
}
