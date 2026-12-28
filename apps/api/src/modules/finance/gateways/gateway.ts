/** What a payment service needs to know for one payment. */
export interface CheckoutRequest {
  /** Our own number of the payment. It comes back in every message. */
  orderId: string;
  title: string;
  amount: number;
  currency: string;
  payer: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    country: string;
  };
  /** The browser comes back to these. That says nothing about the money. */
  returnUrl: string;
  cancelUrl: string;
  /** The service sends its messages here. */
  notifyUrl: string;
}

export interface GatewayAccount {
  settings: Record<string, unknown>;
  secret: string;
}

export interface GatewayMessage {
  orderId: string;
  /** The number of the payment at the service. */
  reference: string;
  outcome: 'pending' | 'succeeded' | 'failed' | 'chargeback';
  currency: string;
  amount: number;
}

/**
 * A payment service. To add one, write this and list it in `index.ts`. The rest of the module, which
 * decides what a message changes, is the same for all of them.
 */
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
