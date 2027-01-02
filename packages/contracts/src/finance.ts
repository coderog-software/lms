import { z } from 'zod';
import { FEATURES } from './limits.js';
import { fileInfoSchema } from './courses.js';
import { currencySchema } from './site.js';

/** A whole number of the smallest unit of the currency, such as cents. Never a fraction. */
export const moneySchema = z.number().int().min(0).max(100_000_000_000);
const paidMoneySchema = moneySchema.min(1);
const daySchema = z.iso.date();
const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{3,30}$/);
/** In hundredths of a percent, so 1800 is 18%. */
const rateSchema = z.number().int().min(0).max(10_000);

const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.uuid().nullable() });
const pageQuery = {
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};

// --- Settings ---------------------------------------------------------------------

export const financeSettingsSchema = z.object({
  /** Before the number of each invoice, such as INV-. */
  invoicePrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/-]{0,12}$/),
  /** The address and tax number that an invoice shows. */
  invoiceDetails: z.string().trim().max(1000),
  /** Where people send a bank transfer. Empty turns bank slips off. */
  bankDetails: z.string().trim().max(1000),
  taxName: z.string().trim().max(50),
  taxRate: rateSchema,
});
export type FinanceSettings = z.infer<typeof financeSettingsSchema>;

export const payhereInputSchema = z.object({
  enabled: z.boolean(),
  /** Test payments that move no money. */
  sandbox: z.boolean(),
  merchantId: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/),
  /** Leave it out to keep the one that is stored. */
  merchantSecret: z.string().trim().min(1).max(500).optional(),
  /** An API key, for saved cards and refunds. Empty turns both off. Leave it out to keep it. */
  appId: z.string().trim().max(200).optional(),
  appSecret: z.string().trim().min(1).max(500).optional(),
});
export type PayhereInput = z.infer<typeof payhereInputSchema>;
/** The secret itself never leaves the server. */
export const payhereSettingsSchema = z.object({
  enabled: z.boolean(),
  sandbox: z.boolean(),
  merchantId: z.string(),
  hasSecret: z.boolean(),
  appId: z.string(),
  hasAppSecret: z.boolean(),
  /** Why PayHere refused a charge or refund because of this account. Empty: nothing is known. */
  problem: z.string(),
  /** PayHere asks for this name when it creates the secret. */
  domain: z.string(),
});
export type PayhereSettings = z.infer<typeof payhereSettingsSchema>;

/** What does not work with the API key, or an empty text. */
export const gatewayCheckSchema = z.object({ problem: z.string() });
export type GatewayCheck = z.infer<typeof gatewayCheckSchema>;

// --- Fees ---------------------------------------------------------------------------

export const feeScheduleSchema = z.enum(['once', 'monthly']);
/**
 * When an open invoice of this fee closes the lessons of the course for the student: never, from the
 * start until it is paid, or once its last day to pay has passed.
 */
export const lessonLockSchema = z.enum(['never', 'unpaid', 'overdue']);
export type LessonLock = z.infer<typeof lessonLockSchema>;

/** Courses, classes and places for which I may set fees. */
export const billableQuerySchema = z.object({ search: z.string().trim().max(100).default('') });
export type BillableQuery = z.infer<typeof billableQuerySchema>;
export const billableListSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      currency: z.string(),
      /** False: only for these classes of it. */
      wholeCourse: z.boolean(),
      classes: z.array(z.object({ id: z.uuid(), name: z.string(), currency: z.string() })),
    }),
  ),
});
export type BillableList = z.infer<typeof billableListSchema>;

const feeFields = {
  name: z.string().trim().min(1).max(200),
  amount: paidMoneySchema,
  /** Days to pay, counted from the date of the invoice. */
  dueDays: z.number().int().min(0).max(90),
  taxRate: rateSchema,
  /** Monthly fees: the last month, such as 2027-12. Null: until someone stops it. */
  endsOn: daySchema.nullable(),
};
export const newFeeSchema = z.object({
  ...feeFields,
  courseId: z.uuid(),
  /** Null: for everyone in the course. */
  classId: z.uuid().nullable().default(null),
  schedule: feeScheduleSchema,
  currency: currencySchema,
  /** The first month of a monthly fee. Its day does not matter. */
  startsOn: daySchema,
  endsOn: feeFields.endsOn.default(null),
  lessonLock: lessonLockSchema.default('never'),
});
export type NewFee = z.input<typeof newFeeSchema>;
/**
 * A new amount counts for invoices that are made from now on. `lessonLock` counts at once, also for
 * invoices that were sent.
 */
export const feeUpdateSchema = z
  .object({ ...feeFields, active: z.boolean(), lessonLock: lessonLockSchema })
  .partial();
export type FeeUpdate = z.infer<typeof feeUpdateSchema>;

export const feeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  courseId: z.uuid(),
  courseTitle: z.string(),
  classId: z.uuid().nullable(),
  className: z.string().nullable(),
  schedule: feeScheduleSchema,
  amount: moneySchema,
  currency: z.string(),
  dueDays: z.number().int(),
  taxRate: z.number().int(),
  startsOn: daySchema,
  endsOn: daySchema.nullable(),
  active: z.boolean(),
  lessonLock: lessonLockSchema,
});
export type Fee = z.infer<typeof feeSchema>;
export const feeListQuerySchema = z.object({ courseId: z.uuid().optional(), ...pageQuery });
export type FeeListQuery = z.infer<typeof feeListQuerySchema>;
export const feeListSchema = page(feeSchema);
export type FeeList = z.infer<typeof feeListSchema>;

/** What courses cost that students can join by themselves. */
export const courseFeeListSchema = z.object({
  items: z.array(
    feeSchema.pick({
      id: true,
      name: true,
      courseId: true,
      schedule: true,
      amount: true,
      currency: true,
      taxRate: true,
    }),
  ),
});
export type CourseFeeList = z.infer<typeof courseFeeListSchema>;

// --- Discounts ------------------------------------------------------------------------

const couponFields = {
  /** One of these two. */
  percent: rateSchema.min(1).nullable(),
  amount: paidMoneySchema.nullable(),
  currency: currencySchema.nullable(),
  startsOn: daySchema.nullable(),
  endsOn: daySchema.nullable(),
  /** Null: no limit. Each student can use it once in any case. */
  maxUses: z.number().int().min(1).max(1_000_000).nullable(),
};
export const newCouponSchema = z
  .object({
    ...couponFields,
    code: codeSchema,
    /** Null: for every course. */
    courseId: z.uuid().nullable().default(null),
  })
  .refine(({ percent, amount }) => (percent === null) !== (amount === null), { path: ['percent'] })
  .refine(({ amount, currency }) => (amount === null) === (currency === null), {
    path: ['currency'],
  });
export type NewCoupon = z.infer<typeof newCouponSchema>;
export const couponUpdateSchema = z.object({ active: z.boolean() });
export type CouponUpdate = z.infer<typeof couponUpdateSchema>;
export const couponSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  ...couponFields,
  currency: z.string().nullable(),
  courseId: z.uuid().nullable(),
  courseTitle: z.string().nullable(),
  uses: z.number().int(),
  active: z.boolean(),
});
export type Coupon = z.infer<typeof couponSchema>;
export const couponListQuerySchema = z.object(pageQuery);
export type CouponListQuery = z.infer<typeof couponListQuerySchema>;
export const couponListSchema = page(couponSchema);
export type CouponList = z.infer<typeof couponListSchema>;
export const couponCodeSchema = z.object({ code: codeSchema });
export type CouponCode = z.infer<typeof couponCodeSchema>;

/** A scholarship: a part of every fee that one student does not pay. */
export const scholarshipInputSchema = z.object({
  percent: rateSchema.min(1),
  reason: z.string().trim().max(200).default(''),
  endsOn: daySchema.nullable().default(null),
});
export type ScholarshipInput = z.infer<typeof scholarshipInputSchema>;

/** More time to pay: the lessons of one student stay open until this day, whatever is unpaid. */
export const paymentExtensionSchema = z.object({
  endsOn: daySchema,
  reason: z.string().trim().max(200).default(''),
});
export type PaymentExtension = z.infer<typeof paymentExtensionSchema>;

// --- Saved cards ------------------------------------------------------------------------

/** A card that pays the monthly fees of one student. Its number stays at the payment service. */
export const savedCardSchema = z.object({
  id: z.uuid(),
  /** `pending`: the page of the payment service was opened. */
  status: z.enum(['pending', 'active', 'ended']),
  /** Such as VISA. */
  brand: z.string(),
  last4: z.string(),
  endedReason: z
    .enum(['removed', 'replaced', 'declined', 'failed', 'account_changed', 'not_related'])
    .nullable(),
  /** The last charge was refused, and it is tried again after this time. */
  nextTryAt: z.iso.datetime().nullable(),
});
export type SavedCard = z.infer<typeof savedCardSchema>;
/** Without a student: my own. */
export const cardQuerySchema = z.object({ studentId: z.uuid().optional() });
export type CardQuery = z.infer<typeof cardQuerySchema>;
export const cardStateSchema = z.object({
  /** Null: this organization takes no saved cards. */
  service: z.object({ name: z.string(), sandbox: z.boolean() }).nullable(),
  /** The one that is used, or else the last one. */
  card: savedCardSchema.nullable(),
});
export type CardState = z.infer<typeof cardStateSchema>;

// --- Students ---------------------------------------------------------------------------

export const billedStudentListSchema = z.object({
  items: z.array(z.object({ id: z.uuid(), displayName: z.string(), contact: z.string() })),
});
export type BilledStudentList = z.infer<typeof billedStudentListSchema>;

/** An amount in each currency. */
export const sumsSchema = z.array(z.object({ currency: z.string(), amount: z.number().int() }));
export type Sums = z.infer<typeof sumsSchema>;

export const studentAccountSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  /** Suggested for a new invoice. */
  currency: z.string(),
  scholarship: scholarshipInputSchema.nullable(),
  /** Null when there is none, or when it has ended. */
  extension: paymentExtensionSchema.nullable(),
  due: sumsSchema,
  /** Received, but not used for an invoice. */
  credit: sumsSchema,
  card: savedCardSchema.nullable(),
});
export type StudentAccount = z.infer<typeof studentAccountSchema>;

// --- Invoices -----------------------------------------------------------------------------

export const invoiceStateSchema = z.enum(['open', 'paid', 'void']);
export type InvoiceState = z.infer<typeof invoiceStateSchema>;

export const newInvoiceSchema = z.object({
  studentId: z.uuid(),
  currency: currencySchema,
  dueOn: daySchema,
  taxRate: rateSchema.default(0),
  note: z.string().trim().max(500).default(''),
  lines: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(300),
        quantity: z.number().int().min(1).max(1000),
        unitAmount: moneySchema,
      }),
    )
    .min(1)
    .max(30),
});
export type NewInvoice = z.input<typeof newInvoiceSchema>;

export const invoiceSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  studentId: z.uuid(),
  studentName: z.string(),
  /** What it is for: its first line. */
  title: z.string(),
  state: invoiceStateSchema,
  overdue: z.boolean(),
  currency: z.string(),
  total: moneySchema,
  /** What is left to pay. */
  due: moneySchema,
  issuedOn: daySchema,
  dueOn: daySchema,
});
export type Invoice = z.infer<typeof invoiceSchema>;

export const paymentMethodSchema = z.enum(['cash', 'bank', 'card', 'other', 'online']);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
/** `review`: someone has to check the bank slip. `pending`: the payment page was opened. */
export const paymentStatusSchema = z.enum(['pending', 'review', 'succeeded', 'failed', 'rejected']);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export const invoiceDetailSchema = invoiceSchema.extend({
  lines: z.array(
    z.object({
      text: z.string(),
      quantity: z.number().int(),
      unitAmount: moneySchema,
      amount: moneySchema,
    }),
  ),
  subtotal: moneySchema,
  discount: moneySchema,
  tax: moneySchema,
  taxName: z.string(),
  taxRate: z.number().int(),
  /** What the student does not owe any more. */
  credited: moneySchema,
  paid: moneySchema,
  note: z.string(),
  couponCode: z.string().nullable(),
  canUseCoupon: z.boolean(),
  /** Who sends it. */
  organization: z.string(),
  details: z.string(),
  payments: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      method: paymentMethodSchema,
      paidOn: daySchema,
      amount: moneySchema,
    }),
  ),
  canManage: z.boolean(),
});
export type InvoiceDetail = z.infer<typeof invoiceDetailSchema>;

export const invoiceListQuerySchema = z.object({
  studentId: z.uuid().optional(),
  show: z.enum(['open', 'overdue', 'paid', 'void', 'all']).default('all'),
  /** A name or a number. */
  search: z.string().trim().max(100).default(''),
  ...pageQuery,
});
export type InvoiceListQuery = z.infer<typeof invoiceListQuerySchema>;
export const invoiceListSchema = page(invoiceSchema);
export type InvoiceList = z.infer<typeof invoiceListSchema>;

/** The student does not have to pay this part. */
export const creditSchema = z.object({
  amount: paidMoneySchema,
  reason: z.string().trim().min(1).max(300),
});
export type Credit = z.infer<typeof creditSchema>;
export const reasonSchema = z.object({ reason: z.string().trim().min(1).max(300) });
export type Reason = z.infer<typeof reasonSchema>;

// --- Payments -------------------------------------------------------------------------------

const invoiceIdsSchema = z.array(z.uuid()).min(1).max(20);

/** Money that someone in the office received. The oldest invoice is paid first. */
export const newPaymentSchema = z.object({
  invoiceIds: invoiceIdsSchema,
  method: paymentMethodSchema.exclude(['online']),
  amount: paidMoneySchema,
  paidOn: daySchema,
  reference: z.string().trim().max(200).default(''),
});
export type NewPayment = z.input<typeof newPaymentSchema>;

/** A student or parent says that they sent money to the bank. The slip follows as a file. */
export const newSlipSchema = z.object({
  invoiceIds: invoiceIdsSchema,
  amount: paidMoneySchema,
  paidOn: daySchema,
  reference: z.string().trim().max(200).default(''),
});
export type NewSlip = z.input<typeof newSlipSchema>;

const payerText = (max: number) => z.string().trim().min(1).max(max);
/** What the payment service asks for. It goes there and is not kept here. */
const payerSchema = z.object({
  firstName: payerText(100),
  lastName: payerText(100),
  email: z.email().max(200),
  phone: payerText(30),
  address: payerText(200),
  city: payerText(100),
  country: payerText(100),
});
export type Payer = z.infer<typeof payerSchema>;
export const checkoutInputSchema = z.object({
  /** One of the payment services in the options. */
  gateway: z.string().max(60).default('payhere'),
  invoiceIds: invoiceIdsSchema,
  payer: payerSchema,
});
export type CheckoutInput = z.infer<typeof checkoutInputSchema>;
/** Where the browser goes now. The payment service then takes the money. */
export const checkoutSchema = z.object({
  paymentId: z.uuid(),
  url: z.url(),
  /** Sent there as a form. Null: only open the address. */
  fields: z.record(z.string(), z.string()).nullable(),
});
export type Checkout = z.infer<typeof checkoutSchema>;

export const newCardSchema = z.object({ studentId: z.uuid().optional(), payer: payerSchema });
export type NewCard = z.infer<typeof newCardSchema>;
export const cardPageSchema = checkoutSchema.omit({ paymentId: true });
export type CardPage = z.infer<typeof cardPageSchema>;

export const paymentOptionsSchema = z.object({
  /** Payment services. Empty: online payment is off. */
  online: z.array(
    z.object({
      gateway: z.string(),
      name: z.string(),
      currencies: z.array(z.string()),
      /** Only for trying it out. No money moves. */
      sandbox: z.boolean(),
    }),
  ),
  bankDetails: z.string(),
});
export type PaymentOptions = z.infer<typeof paymentOptionsSchema>;

export const paymentSchema = z.object({
  id: z.uuid(),
  /** The number of the receipt. Null until the money is there. */
  number: z.string().nullable(),
  studentId: z.uuid(),
  studentName: z.string(),
  method: paymentMethodSchema,
  status: paymentStatusSchema,
  currency: z.string(),
  amount: moneySchema,
  refunded: moneySchema,
  /** Received, but not used for an invoice. */
  available: moneySchema,
  paidOn: daySchema,
  createdAt: z.iso.datetime(),
});
export type Payment = z.infer<typeof paymentSchema>;
export const paymentDetailSchema = paymentSchema.extend({
  reference: z.string(),
  /** Why a slip was rejected, or a saved card refused. */
  note: z.string(),
  /** The number at the payment service. */
  gatewayRef: z.string().nullable(),
  invoices: z.array(
    z.object({ id: z.uuid(), number: z.string(), title: z.string(), amount: moneySchema }),
  ),
  refunds: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(['refund', 'chargeback']),
      amount: moneySchema,
      reason: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
  files: z.array(fileInfoSchema),
  canManage: z.boolean(),
  /** The name of the payment service that can pay it back. Null: someone has to do it by hand. */
  refundService: z.string().nullable(),
  /** The service was asked for this refund, and its answer is missing. */
  openRefund: z
    .object({ amount: moneySchema, reason: z.string(), createdAt: z.iso.datetime() })
    .nullable(),
});
export type PaymentDetail = z.infer<typeof paymentDetailSchema>;

export const paymentListQuerySchema = z.object({
  studentId: z.uuid().optional(),
  /** `credit`: money that is not used for an invoice. */
  show: z.enum(['received', 'review', 'credit', 'all']).default('received'),
  ...pageQuery,
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;
export const paymentListSchema = page(paymentSchema);
export type PaymentList = z.infer<typeof paymentListSchema>;

/** The amount that the bank account really received. */
export const slipApprovalSchema = z.object({ amount: paidMoneySchema });
export type SlipApproval = z.infer<typeof slipApprovalSchema>;

export const newRefundSchema = z.object({
  amount: paidMoneySchema,
  reason: z.string().trim().min(1).max(300),
  /** True: the student has to pay the invoice again. */
  owesAgain: z.boolean(),
  /** True: the payment service pays it back now. False: someone has paid it back already. */
  online: z.boolean().default(false),
});
/** Someone looked at the payment service: was the open refund paid back? */
export const refundDecisionSchema = z.object({ paidBack: z.boolean() });
export type RefundDecision = z.infer<typeof refundDecisionSchema>;
export type NewRefund = z.infer<typeof newRefundSchema>;
export const allocationSchema = z.object({ invoiceId: z.uuid() });
export type Allocation = z.infer<typeof allocationSchema>;

export const financeOverviewSchema = z.object({
  receivedThisMonth: sumsSchema,
  due: sumsSchema,
  overdue: sumsSchema,
  overdueInvoices: z.number().int(),
  slipsToCheck: z.number().int(),
  /** Payments with money that is not used for an invoice. */
  creditPayments: z.number().int(),
  /** The payment service refuses our account, so saved cards are not charged. */
  gatewayProblem: z.boolean(),
});
export type FinanceOverview = z.infer<typeof financeOverviewSchema>;

// --- Plans of the platform --------------------------------------------------------------------

export const featureSchema = z.enum(FEATURES);
export type Feature = z.infer<typeof featureSchema>;

const planFields = {
  name: z.string().trim().min(1).max(100),
  /** What an organization pays for each period. For information: the platform sends no invoices. */
  price: moneySchema,
  currency: currencySchema,
  period: z.enum(['month', 'year']),
  /** Null: no limit. */
  maxPeople: z.number().int().min(1).max(10_000_000).nullable(),
  maxStorageMb: z.number().int().min(1).max(1_000_000_000).nullable(),
  features: z.array(featureSchema),
};
export const planInputSchema = z.object(planFields);
export type PlanInput = z.infer<typeof planInputSchema>;
export const planSchema = z.object({
  id: z.uuid(),
  ...planFields,
  organizations: z.number().int(),
});
export type Plan = z.infer<typeof planSchema>;
export const planListSchema = z.object({ items: z.array(planSchema) });
export type PlanList = z.infer<typeof planListSchema>;

/** Null as plan: everything, without limits. Null as date: it never ends. */
export const subscriptionInputSchema = z.object({
  planId: z.uuid().nullable(),
  paidUntil: daySchema.nullable(),
  /** What the platform received for it, if anything. */
  payment: z
    .object({
      amount: paidMoneySchema,
      currency: currencySchema,
      reference: z.string().trim().max(200).default(''),
    })
    .nullable()
    .default(null),
});
export type SubscriptionInput = z.input<typeof subscriptionInputSchema>;
export const subscriptionSchema = z.object({
  planId: z.uuid().nullable(),
  planName: z.string().nullable(),
  paidUntil: daySchema.nullable(),
  maxPeople: z.number().int().nullable(),
  maxStorageMb: z.number().int().nullable(),
  storageMb: z.number().int(),
  payments: z.array(
    z.object({
      id: z.uuid(),
      planName: z.string(),
      paidUntil: daySchema.nullable(),
      amount: moneySchema,
      currency: z.string(),
      reference: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type Subscription = z.infer<typeof subscriptionSchema>;

/** For the people who run an organization. */
export const planUsageSchema = z.object({
  /** Null: this server has no plans, or this organization has no limits. */
  name: z.string().nullable(),
  people: z.number().int(),
  maxPeople: z.number().int().nullable(),
  storageMb: z.number().int(),
  maxStorageMb: z.number().int().nullable(),
  missingFeatures: z.array(featureSchema),
  paidUntil: daySchema.nullable(),
  /** `late`: past the date. `stopped`: nothing new can be added until it is renewed. */
  state: z.enum(['active', 'late', 'stopped']),
  /** When it stops, while it is late. */
  stopsOn: daySchema.nullable(),
});
export type PlanUsage = z.infer<typeof planUsageSchema>;
