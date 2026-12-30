import type { CheckoutRequest, PaymentMessage, PaymentNotice } from '@coderog/plugin-sdk';

/** The same for our own payment services and for those of plugins. */
export type { CheckoutRequest };
export type GatewayMessage = PaymentMessage;
export type GatewayNotice = PaymentNotice;

export interface GatewayAccount {
  settings: Record<string, unknown>;
  secret: string;
  /** For the API of the service. Without it nothing works automatically. */
  apiSecret?: string | undefined;
}

export interface ChargeRequest {
  /** Our own number of the payment. */
  orderId: string;
  title: string;
  /** Stands for the card. */
  token: string;
  amount: number;
  currency: string;
  notifyUrl: string;
}
/**
 * `account`: the service does not accept our account or cannot be reached, so nothing happened.
 * `unknown`: it may have happened. Never ask for the same again before that is clear.
 */
type Trouble = { state: 'refused' | 'account' | 'unknown'; reason: string };
export type ChargeAnswer =
  { state: 'succeeded'; reference: string; currency: string; amount: number } | Trouble;
export interface RefundRequest {
  /** The number of the payment at the service. */
  reference: string;
  /** Null: everything. */
  amount: number | null;
  currency: string;
  reason: string;
}
export type RefundAnswer = { state: 'done'; reference: string } | Trouble;

/** A message about a card that someone allowed us to charge. */
export interface CardMessage {
  orderId: string;
  outcome: 'pending' | 'succeeded' | 'failed';
  token: string;
  brand: string;
  last4: string;
}

/** What a service can do without the payer: charge a saved card and pay money back. */
export interface AutomaticGateway {
  /** The account that saved cards belong to. */
  readonly account: string;
  /** The page where someone enters a card and agrees. */
  saveCard(request: Omit<CheckoutRequest, 'amount'>): {
    url: string;
    fields: Record<string, string>;
  };
  readCard(body: Record<string, unknown>): CardMessage | null;
  charge(request: ChargeRequest): Promise<ChargeAnswer>;
  /** `none`: the service knows no payment with this number of ours. */
  find(orderId: string): Promise<ChargeAnswer | { state: 'none' }>;
  refund(request: RefundRequest): Promise<RefundAnswer>;
  /** What does not work, or an empty text. */
  check(): Promise<string>;
}

/** A payment service that comes with the system. Others are plugins. */
export interface PaymentGateway {
  readonly key: string;
  readonly currencies: readonly string[];
  /** Pages that a payment form may open. */
  readonly origins: readonly string[];
  checkout(
    request: CheckoutRequest,
    account: GatewayAccount,
  ): { url: string; fields: Record<string, string> };
  /** Null when the message does not come from the service, or makes no sense. */
  read(body: Record<string, unknown>, account: GatewayAccount): GatewayMessage | null;
  /** Null when the organization has not set it up. */
  automatic(account: GatewayAccount): AutomaticGateway | null;
}
