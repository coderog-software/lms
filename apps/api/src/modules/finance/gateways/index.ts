import { payhere } from './payhere.js';

/** Pages that the browser may send a payment form to. */
export const PAYMENT_ORIGINS = payhere.origins;

export type {
  AutomaticGateway,
  ChargeAnswer,
  CheckoutRequest,
  GatewayAccount,
  GatewayMessage,
  GatewayNotice,
} from './gateway.js';
export { payhere, type PayhereAccountSettings } from './payhere.js';
