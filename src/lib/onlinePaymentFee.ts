import type Stripe from 'stripe';
import type { NewLineItem } from './crm/purchases';

export const ONLINE_PAYMENT_FEE_RATE = 0.05;
export const ONLINE_PAYMENT_FEE_NAME = 'Online Payment Processing Fee — 5%';
export const ONLINE_PAYMENT_FEE_SLUG = 'online-payment-processing-fee';

/** Calculates the online checkout fee from a pre-fee subtotal in integer cents. */
export function onlinePaymentFeeCents(subtotalCents: number): number {
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0) throw new Error('Online payment fee subtotal must be non-negative whole cents');
  return Math.round(subtotalCents * ONLINE_PAYMENT_FEE_RATE);
}

export function onlinePaymentTotals(subtotalCents: number) {
  const feeCents = onlinePaymentFeeCents(subtotalCents);
  return { subtotalCents, feeCents, totalCents: subtotalCents + feeCents };
}

export function onlinePaymentFeePurchaseItem(subtotalCents: number): NewLineItem {
  return {
    itemType: 'adjustment',
    slug: ONLINE_PAYMENT_FEE_SLUG,
    description: ONLINE_PAYMENT_FEE_NAME,
    quantity: 1,
    unitPriceCents: onlinePaymentFeeCents(subtotalCents),
    metadata: { kind: 'online_payment_fee', rate: ONLINE_PAYMENT_FEE_RATE },
  };
}

export function onlinePaymentFeeStripeLineItem(subtotalCents: number): Stripe.Checkout.SessionCreateParams.LineItem {
  return {
    quantity: 1,
    price_data: {
      currency: 'usd',
      unit_amount: onlinePaymentFeeCents(subtotalCents),
      product_data: { name: ONLINE_PAYMENT_FEE_NAME },
    },
  };
}
