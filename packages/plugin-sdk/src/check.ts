import { API_VERSION, type Plugin } from './plugin.js';

/** Only for the types. The server checks every plugin when it starts. */
export const definePlugin = (plugin: Plugin): Plugin => plugin;

const PARTS = ['meetings', 'payments', 'sms', 'questions', 'events'] as const;
type Part = (typeof PARTS)[number];

/** What a plugin can do. */
export const partsOf = (plugin: Plugin): Part[] => PARTS.filter((part) => plugin[part]);

const FUNCTIONS: Record<Part, readonly string[]> = {
  meetings: ['create'],
  payments: ['checkout', 'read'],
  sms: ['send'],
  questions: ['suggest'],
  events: ['handle'],
};

/** Everything that is wrong with a plugin, in words for its author. An empty list: it can be used. */
export function checkPlugin(value: unknown): string[] {
  if (!isObject(value)) return ['The module has to export an object as its default export'];
  const plugin = value as unknown as Plugin;
  const wrong: string[] = [];
  const need = (condition: boolean, text: string) => {
    if (!condition) wrong.push(text);
  };

  need(
    plugin.apiVersion === API_VERSION,
    `apiVersion has to be ${API_VERSION}, but is ${String(plugin.apiVersion)}`,
  );
  need(
    typeof plugin.key === 'string' && /^[a-z][a-z0-9-]{1,49}$/.test(plugin.key),
    'key has to be 2 to 50 lower-case letters, digits or "-", and start with a letter',
  );
  need(typeof plugin.name === 'string' && plugin.name.length > 0, 'name is missing');
  for (const part of ['description', 'dataNotice'] as const) {
    need(plugin[part] === undefined || isText(plugin[part]), `${part} needs an English text`);
  }
  need(
    plugin.helpUrl === undefined || isHttps(plugin.helpUrl),
    'helpUrl has to start with https://',
  );
  need(plugin.check === undefined || typeof plugin.check === 'function', 'check is no function');

  checkFields(plugin.settings, need);
  if (plugin.connection !== undefined) {
    need(hasFunctions(plugin.connection, ['start', 'finish']), 'connection needs start and finish');
  }

  need(partsOf(plugin).length > 0, `At least one of these has to be there: ${PARTS.join(', ')}`);
  for (const part of partsOf(plugin)) {
    const names = FUNCTIONS[part];
    need(hasFunctions(plugin[part], names), `${part} needs the functions ${names.join(' and ')}`);
  }
  const { payments, events } = plugin;
  if (payments) {
    need(
      isList(payments.currencies, (code) => /^[A-Z]{3}$/.test(code)),
      'payments.currencies has to list codes such as LKR',
    );
    need(
      isList(payments.origins, (url) => isHttps(url) && new URL(url).origin === url),
      'payments.origins has to list addresses such as https://pay.example.com',
    );
  }
  if (events)
    need(
      isList(events.types, () => true),
      'events.types has to list the events',
    );
  return wrong;
}

function checkFields(fields: unknown, need: (condition: boolean, text: string) => void): void {
  if (fields === undefined) return;
  if (!Array.isArray(fields)) {
    need(false, 'settings has to be a list');
    return;
  }
  const keys = new Set<string>();
  for (const [index, field] of (fields as unknown[]).entries()) {
    const place = `settings[${index}]`;
    if (!isObject(field)) {
      need(false, `${place} has to be an object`);
      continue;
    }
    const { key, type, label, hint, options, pattern } = field;
    if (typeof key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]{0,49}$/.test(key)) {
      need(false, `${place}.key has to be letters and digits`);
    } else {
      need(!keys.has(key), `${place}.key "${key}" is there twice`);
      keys.add(key);
    }
    need(isText(label), `${place}.label is missing`);
    need(hint === undefined || isText(hint), `${place}.hint needs an English text`);
    need(
      ['text', 'secret', 'toggle', 'choice'].includes(type as string),
      `${place}.type has to be text, secret, toggle or choice`,
    );
    if (type === 'choice') {
      const fine =
        Array.isArray(options) &&
        options.length > 0 &&
        (options as unknown[]).every(
          (one) => isObject(one) && typeof one.value === 'string' && isText(one.label),
        );
      need(fine, `${place}.options needs a value and a label for each choice`);
    }
    if (pattern !== undefined) need(isPattern(pattern), `${place}.pattern is not valid`);
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): boolean =>
  typeof value === 'string' || (isObject(value) && typeof value.en === 'string');
const isList = (value: unknown, fits: (item: string) => boolean): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  (value as unknown[]).every((item) => typeof item === 'string' && fits(item));
const hasFunctions = (value: unknown, names: readonly string[]): boolean =>
  isObject(value) && names.every((name) => typeof value[name] === 'function');
const isHttps = (value: unknown): boolean =>
  typeof value === 'string' && value.startsWith('https://') && URL.canParse(value);

function isPattern(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    new RegExp(value, 'u');
    return true;
  } catch {
    return false;
  }
}
