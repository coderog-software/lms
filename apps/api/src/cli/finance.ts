import type pg from 'pg';
import { asTenant } from './people.js';

interface DemoFinance {
  details: string;
  bank: string;
  tax: [name: string, rate: number];
  fee: { name: string; schedule: 'once' | 'monthly'; amount: number };
  coupon: [code: string, percent: number];
}

/** A fee and a coupon for the course of each demo organization. Amounts are in cents of a rupee. */
const DEMO: Record<string, DemoFinance> = {
  nimali: {
    details: '12 Temple Road, Galle',
    bank: 'Demo Bank, Galle branch\nAccount 000 123 456\nName: Nimali Maths Academy',
    tax: ['', 0],
    fee: { name: 'Monthly tuition', schedule: 'monthly', amount: 250_000 },
    coupon: ['WELCOME10', 1000],
  },
  brightpath: {
    details: '5 Lake Drive, Colombo\nVAT number 000000000',
    bank: 'Demo Bank, Colombo branch\nAccount 000 654 321\nName: BrightPath International',
    tax: ['VAT', 1800],
    fee: { name: 'Course fee', schedule: 'once', amount: 1_500_000 },
    coupon: ['EARLYBIRD', 500],
  },
};

/** The worker makes the invoices, in the same way as for every other fee. */
export async function seedDemoFinance(client: pg.Client): Promise<void> {
  for (const [slug, { details, bank, tax, fee, coupon }] of Object.entries(DEMO)) {
    await asTenant(client, slug, async (tenantId) => {
      if ((await client.query('SELECT 1 FROM fees LIMIT 1')).rows.length > 0) return;
      await client.query(
        `INSERT INTO finance_settings (tenant_id, invoice_details, bank_details, tax_name, tax_rate)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [tenantId, details, bank, ...tax],
      );
      await client.query(
        `INSERT INTO fees (tenant_id, course_id, name, schedule, currency, amount, due_days, tax_rate,
           starts_on)
         SELECT tenant_id, id, $1, $2, 'LKR', $3, 14, $4,
           CASE WHEN $2 = 'monthly' THEN date_trunc('month', now())::date ELSE current_date END
         FROM courses ORDER BY id LIMIT 1`,
        [fee.name, fee.schedule, fee.amount, tax[1]],
      );
      await client.query('INSERT INTO coupons (tenant_id, code, percent) VALUES ($1, $2, $3)', [
        tenantId,
        ...coupon,
      ]);
      await client.query('UPDATE tenants SET next_billing_at = now() WHERE id = $1', [tenantId]);
    });
  }
}
