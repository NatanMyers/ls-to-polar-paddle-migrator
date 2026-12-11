import { describe, expect, it } from 'vitest';
import {
  paddle,
  parseLemonSqueezyCsv,
  parseLemonSqueezyJson,
  polar,
} from '../src/index.js';

const SAMPLE_LS_CSV = `id,customer_id,variant_id,user_email,status,payment_method,renews_at
ls_sub_101,ls_cust_1,987654,alice@acme.dev,active,card,2027-01-15T00:00:00Z
ls_sub_102,ls_cust_2,987654,bob@paypaluser.io,active,paypal,2027-01-20T00:00:00Z
ls_sub_103,ls_cust_3,987654,carol@unmapped.dev,active,card,2027-01-25T00:00:00Z
`;

describe('Database Customer & Subscription ID Migration Mapper', () => {
  it('parses Lemon Squeezy CSV and JSON exports and segregates PayPal subscriptions', () => {
    const csvRecords = parseLemonSqueezyCsv(SAMPLE_LS_CSV);
    expect(csvRecords).toHaveLength(3);
    expect(csvRecords[0]?.paymentMethod).toBe('card');
    expect(csvRecords[1]?.paymentMethod).toBe('paypal');

    const jsonRecords = parseLemonSqueezyJson(
      JSON.stringify({
        data: [
          {
            id: 'ls_sub_201',
            attributes: {
              customer_id: 'ls_cust_201',
              variant_id: '987654',
              user_email: 'dave@acme.dev',
              status: 'active',
              payment_method: 'PayPal',
            },
          },
        ],
      })
    );
    expect(jsonRecords).toHaveLength(1);
    expect(jsonRecords[0]?.paymentMethod).toBe('paypal');
  });

  it('generates idempotent Polar SQL & Prisma scripts while excluding PayPal subscribers', () => {
    const lsRecords = parseLemonSqueezyCsv(SAMPLE_LS_CSV);
    const artifacts = polar.generatePolarDbMigration({
      lsRecords,
      targetMappings: [
        {
          lsCustomerId: 'ls_cust_1',
          lsSubscriptionId: 'ls_sub_101',
          targetCustomerId: 'cust_polar_101',
          targetSubscriptionId: 'sub_polar_101',
        },
        // Even if someone accidentally passes a mapping for a PayPal sub, it must stay flagged
        {
          lsCustomerId: 'ls_cust_2',
          lsSubscriptionId: 'ls_sub_102',
          targetCustomerId: 'cust_polar_102',
          targetSubscriptionId: 'sub_polar_102',
        },
      ],
      variantToPolarPriceMap: {
        '987654': 'prod_polar_pro',
      },
    });

    expect(artifacts.plan.totals).toEqual({
      inputRecords: 3,
      autoMigratable: 1,
      paypalManualRebill: 1,
      unmappedMissingTargetIds: 1,
    });

    expect(artifacts.plan.paypalManualRebill[0]?.email).toBe('bob@paypaluser.io');
    expect(artifacts.plan.paypalManualRebill[0]?.reason).toBe('paypal_cannot_auto_migrate');

    // SQL includes Alice, excludes Bob (PayPal), and uses safe idempotent guards
    expect(artifacts.sql).toContain('cust_polar_101');
    expect(artifacts.sql).toContain('sub_polar_101');
    expect(artifacts.sql).not.toContain('sub_polar_102');
    expect(artifacts.sql).toContain('ON CONFLICT (ls_subscription_id) DO NOTHING');
    expect(artifacts.sql).toContain('AND polar_subscription_id IS NULL');

    // Prisma helper targets polar fields
    expect(artifacts.prismaScript).toContain('polarCustomerId');
    expect(artifacts.prismaScript).toContain('polarSubscriptionId');
    expect(artifacts.prismaScript).toContain('DRY_RUN');
  });

  it('generates Paddle Billing SQL & Prisma migration artifacts', () => {
    const lsRecords = parseLemonSqueezyCsv(SAMPLE_LS_CSV);
    const artifacts = paddle.generatePaddleDbMigration({
      lsRecords,
      targetMappings: [
        {
          lsCustomerId: 'ls_cust_1',
          lsSubscriptionId: 'ls_sub_101',
          targetCustomerId: 'ctm_paddle_101',
          targetSubscriptionId: 'sub_paddle_101',
        },
      ],
      variantToPaddlePriceMap: {
        '987654': 'pri_paddle_pro',
      },
    });

    expect(artifacts.sql).toContain('paddle_customer_id');
    expect(artifacts.sql).toContain('ctm_paddle_101');
    expect(artifacts.sql).toContain('pri_paddle_pro');
    expect(artifacts.prismaScript).toContain('paddleSubscriptionId');
  });
});
