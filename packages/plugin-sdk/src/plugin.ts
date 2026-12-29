/** The version of these contracts. It only goes up when an old plugin would stop working. */
export const API_VERSION = 1;

/** One text for everyone, or one for each language. English is used where a language is missing. */
export type LocalText =
  | string
  | { en: string; si?: string; ta?: string; ar?: string; [language: string]: string | undefined };

/** One line of the form that an organization fills in. */
export interface SettingField {
  /** Letters and digits, such as `clientId`. */
  key: string;
  label: LocalText;
  hint?: LocalText;
  /** `secret`: stored encrypted, and never shown again. */
  type: 'text' | 'secret' | 'toggle' | 'choice';
  required?: boolean;
  /** Only for `choice`. */
  options?: { value: string; label: LocalText }[];
  /** Only for `text` and `secret`: a regular expression that the whole value has to match. */
  pattern?: string;
}

/** What one organization entered. Secrets are already decrypted. */
export interface Account {
  /** Stays the same for one organization. Use it as a key when you keep something in memory. */
  readonly tenantId: string;
  readonly settings: Readonly<Record<string, string | boolean>>;
}

// --- Meetings ---------------------------------------------------------------------

export interface MeetingRequest {
  /** The name of the class. */
  title: string;
  timeZone: string;
  /** The account at the service that holds this class, if it is not the usual one. */
  host: string | null;
}
export interface Meeting {
  /** The number of the meeting at the service. */
  id: string;
  /** Where students go. It has to start with https:// and stay the same. */
  joinUrl: string;
}
export interface MeetingProvider {
  /** Classes can name another account of the service, by email address. */
  hosts?: boolean;
  /** Makes one meeting that a class uses for all of its lessons. */
  create(account: Account, request: MeetingRequest): Promise<Meeting>;
  /**
   * Where a teacher goes. Leave it out when teachers use the same address as students. `null`: the
   * meeting does not exist any more, so a new one is made.
   */
  hostUrl?(account: Account, meeting: Meeting): Promise<string | null>;
  /** The class is gone, or meets somewhere else now. */
  remove?(account: Account, meeting: Meeting): Promise<void>;
}

// --- Payments ---------------------------------------------------------------------

export interface CheckoutRequest {
  /** Our own number of the payment. It has to come back in every message. */
  orderId: string;
  title: string;
  /** In the smallest unit of the currency, such as cents. */
  amount: number;
  /** Such as LKR. */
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
export interface Checkout {
  /** On one of the `origins` below. */
  url: string;
  /** Sent there as a form. Leave it out to only open the address. */
  fields?: Record<string, string>;
}
export interface PaymentMessage {
  orderId: string;
  /** The number of the payment at the service. The same number never counts twice. */
  reference: string;
  /** `chargeback`: the bank took the money back. */
  outcome: 'pending' | 'succeeded' | 'failed' | 'chargeback';
  currency: string;
  /** In the smallest unit of the currency. */
  amount: number;
}
export interface PaymentNotice {
  headers: Readonly<Record<string, string | undefined>>;
  /** Exactly as it arrived, for checking a signature. */
  rawBody: string;
  /** The same, taken apart when it was JSON or a form. */
  body: Readonly<Record<string, unknown>>;
}
export interface PaymentGateway {
  /** Codes of three letters that the service takes. */
  currencies: readonly string[];
  /** Pages that the browser may open for a payment, such as `https://pay.example.com`. */
  origins: readonly string[];
  /** The organization is only trying it out, and no money moves. */
  sandbox?(account: Account): boolean;
  checkout(account: Account, request: CheckoutRequest): Promise<Checkout> | Checkout;
  /**
   * Reads a message of the service. Anyone can send one, so check the signature first. `null`: it is
   * not genuine, or makes no sense.
   */
  read(
    account: Account,
    notice: PaymentNotice,
  ): Promise<PaymentMessage | null> | PaymentMessage | null;
}

// --- SMS --------------------------------------------------------------------------

export interface SmsProvider {
  /**
   * Sends one SMS and returns its number at the service, or an empty text. Throw an error when it
   * was not sent. Give the error a property `retry: true` only when it certainly did not go out and
   * may work later.
   */
  send(account: Account, sms: { to: string; text: string }): Promise<string>;
}

// --- Quiz questions ---------------------------------------------------------------

export interface QuestionRequest {
  /** A topic, or the text of a lesson. */
  material: string;
  courseTitle: string;
  count: number;
  kinds: ('single' | 'multiple' | 'true_false' | 'short')[];
  /** The language of the teacher, such as `si`. */
  language: string;
}
export type SuggestedQuestion = { text: string; explanation?: string } & (
  | { kind: 'single' | 'multiple'; options: { text: string; correct: boolean }[] }
  | { kind: 'true_false'; correct: boolean }
  | { kind: 'short'; accepted: string[] }
);
export interface QuestionAssistant {
  /** Suggestions for a teacher, who reads them before any student does. */
  suggest(account: Account, request: QuestionRequest): Promise<SuggestedQuestion[]>;
}

// --- Events -----------------------------------------------------------------------

export interface PluginEvent {
  /** The same event can come more than once. Its id stays the same. */
  id: string;
  /** Such as `payment.received`. The guide has the whole list. */
  type: string;
  /** Ids only. Ask the API for the rest. */
  data: Readonly<Record<string, unknown>>;
}
export interface EventHandler {
  types: readonly string[];
  /** Runs in the background. After an error it is tried again a few times. */
  handle(account: Account, event: PluginEvent): Promise<void>;
}

// --- Signing in at the other service ----------------------------------------------

/** For services where a person signs in once and gives this system access (OAuth). */
export interface Connection {
  /** The page of the service. It has to come back to `redirectUrl` with `code` and `state`. */
  start(account: Account, request: { redirectUrl: string; state: string }): string;
  /** Changes the code into something lasting. `secrets` join the settings of the account. */
  finish(
    account: Account,
    result: { code: string; redirectUrl: string },
  ): Promise<{ secrets: Record<string, string>; accountName: string }>;
}

// --- The plugin -------------------------------------------------------------------

export interface Plugin {
  apiVersion: number;
  /** Lower-case letters, digits and `-`. It never changes, because settings are stored under it. */
  key: string;
  name: string;
  version?: string;
  description?: LocalText;
  /** Which data leaves the server, and who gets it. Organizations read it before they agree. */
  dataNotice?: LocalText;
  /** Where to read how to set it up. */
  helpUrl?: string;
  settings?: readonly SettingField[];
  connection?: Connection;
  /** Throws an error with a clear text when the settings do not work. Runs before they are saved. */
  check?(account: Account): Promise<void>;

  meetings?: MeetingProvider;
  payments?: PaymentGateway;
  sms?: SmsProvider;
  questions?: QuestionAssistant;
  events?: EventHandler;
}
