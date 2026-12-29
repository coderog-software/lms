import type { CheckoutRequest, PaymentMessage, PaymentNotice } from '@coderog/plugin-sdk';

/** The same for our own payment services and for those of plugins. */
export type { CheckoutRequest };
export type GatewayMessage = PaymentMessage;
export type GatewayNotice = PaymentNotice;

export interface GatewayAccount {
  settings: Record<string, unknown>;
  secret: string;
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
}
