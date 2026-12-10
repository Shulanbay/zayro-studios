import { describe, expect, it } from 'vitest';
import { ONLINE_PAYMENT_FEE_NAME, onlinePaymentFeeCents, onlinePaymentFeeStripeLineItem, onlinePaymentTotals } from './onlinePaymentFee';

describe('online payment processing fee', () => {
  it.each([
    [20000, 1000, 21000],
    [199, 10, 209],
    [0, 0, 0],
  ])('calculates %i cents as fee %i and total %i', (subtotal, fee, total) => {
    expect(onlinePaymentFeeCents(subtotal)).toBe(fee);
    expect(onlinePaymentTotals(subtotal)).toEqual({ subtotalCents: subtotal, feeCents: fee, totalCents: total });
  });

  it('uses the exact Stripe line item name', () => {
    expect(onlinePaymentFeeStripeLineItem(20000).price_data?.product_data?.name).toBe(ONLINE_PAYMENT_FEE_NAME);
  });
});
