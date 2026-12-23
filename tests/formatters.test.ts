import { describe, expect, it } from 'vitest';
import {
  buildDueReminderMessage,
  buildInvoiceWhatsAppMessage,
  buildUpiLink,
  buildWhatsAppLink,
  formatInrNumber,
  formatInvoiceQty,
  formatNum,
  formatRupees,
  padReceiptLine,
  productLineLabel,
} from '../src/shared/formatters.ts';
import { DEFAULT_SETTINGS } from '../src/shared/constants.ts';

describe('Shared Formatters', () => {
  it('formats numbers using Indian numbering commas', () => {
    expect(formatInrNumber(0)).toBe('0.00');
    expect(formatInrNumber(999)).toBe('999.00');
    expect(formatInrNumber(1234.5)).toBe('1,234.50');
    expect(formatInrNumber(1234567.89)).toBe('12,34,567.89');
    expect(formatRupees(-500)).toBe('₹-500.00');
  });

  it('formats numbers cleanly without trailing decimals', () => {
    expect(formatNum(10)).toBe('10');
    expect(formatNum(10.5)).toBe('10.5');
    expect(formatNum(10.25)).toBe('10.25');
  });

  it('converts gram/ml to kg/lit and pluralizes pack units', () => {
    expect(formatInvoiceQty(1200, 'gram')).toBe('1.2 kg');
    expect(formatInvoiceQty(500, 'gram')).toBe('500 gram');
    expect(formatInvoiceQty(1500, 'ml')).toBe('1.5 lit');
    expect(formatInvoiceQty(1, 'bottle')).toBe('1 bottle');
    expect(formatInvoiceQty(5, 'bottle')).toBe('5 bottles');
    expect(formatInvoiceQty(2, 'bag')).toBe('2 bags');
    expect(formatInvoiceQty(1, 'jar')).toBe('1 jar');
  });

  it('builds readable product line labels for single and dual unit items', () => {
    expect(
      productLineLabel({
        product_name: 'Urea',
        dual: true,
        unit: 'bag',
        pack_unit: 'bag',
        pack_size: 50,
        base_unit: 'kg',
      })
    ).toBe('Urea - 50 kg');
    expect(
      productLineLabel({
        product_name: 'Seeds',
        dual: false,
        unit: 'kg',
        pack_unit: null,
        pack_size: null,
        base_unit: null,
      })
    ).toBe('Seeds - kg');
  });

  it('builds UPI links, WhatsApp links, and Bengali reminder messages', () => {
    const upi = buildUpiLink(DEFAULT_SETTINGS, 250, 'Invoice KB-0001');
    expect(upi).toContain('upi://pay?');
    expect(upi).toContain('am=250.00');
    expect(buildWhatsAppLink('9876543210', 'Hello')).toBe('https://wa.me/919876543210?text=Hello');
    expect(buildDueReminderMessage(DEFAULT_SETTINGS, 'Ramesh', 500, 'KB-0001')).toContain('₹500.00');
    expect(buildInvoiceWhatsAppMessage(DEFAULT_SETTINGS, 'Ramesh', 'KB-0002', 300, 0)).toContain(
      'সম্পূর্ণ পরিশোধিত'
    );
  });

  it('pads 32-column thermal receipt lines properly', () => {
    const line = padReceiptLine('Total:', 'Rs.500.00', 32);
    expect(line.length).toBe(32);
    expect(line.startsWith('Total:')).toBe(true);
    expect(line.endsWith('Rs.500.00')).toBe(true);
  });
});
