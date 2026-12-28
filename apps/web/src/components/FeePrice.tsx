import { type CourseFeeList, share } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useMoney } from './money';

/** What it costs to join a course, tax included. */
export function FeePrice({ fees }: { fees: CourseFeeList['items'] }) {
  const { t } = useTranslation();
  const money = useMoney();
  if (fees.length === 0) return null;
  return (
    <ul className="mt-2">
      {fees.map((fee) => (
        <li key={fee.id}>
          <bdi>{fee.name}</bdi>:{' '}
          <span className="font-semibold">
            <bdi>{money(fee.amount + share(fee.amount, fee.taxRate), fee.currency)}</bdi>
            {fee.schedule === 'monthly' && ` ${t('perMonth')}`}
          </span>
        </li>
      ))}
    </ul>
  );
}
