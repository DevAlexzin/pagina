export const catalog = Object.freeze({
  'premium-month': { kind: 'premium', name: 'Socket Premium', period: '1 mes', cents: 255 },
  'premium-two-months': { kind: 'premium', name: 'Socket Premium', period: '2 meses', cents: 480 },
  'premium-year': { kind: 'premium', name: 'Socket Premium', period: '1 año', cents: 2738 },
  'seller-month': { kind: 'seller', name: 'Plan de vendedor', period: '1 mes', cents: 1007 }
})

export function formatPrice(cents) {
  return '$' + (cents / 100).toFixed(2) + ' USD'
}
