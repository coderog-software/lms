import type { PaymentGateway } from './gateway.js';
import { payhere } from './payhere.js';

const GATEWAYS: readonly PaymentGateway[] = [payhere];

export const gatewayOf = (key: string): PaymentGateway | undefined =>
  GATEWAYS.find((gateway) => gateway.key === key);

/** Pages that the browser may send a payment form to. */
export const PAYMENT_ORIGINS = GATEWAYS.flatMap(({ origins }) => origins);

export type { GatewayAccount, GatewayMessage } from './gateway.js';
export { payhere, type PayhereAccountSettings } from './payhere.js';
