import type { SavedCard, StudentAccount } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../../api';
import { InvoiceList } from '../../components/InvoiceList';
import {
  MoneyTotals,
  PercentField,
  percentText,
  readPercent,
  today,
  useDay,
  usePercent,
} from '../../components/money';
import { CardFacts } from '../../components/SavedCard';
import { PaymentList } from '../../components/PaymentList';
import {
  buttonStyle,
  Card,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';
import { useCan } from '../../session';

export default function Student() {
  const { t } = useTranslation();
  const can = useCan();
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<StudentAccount>(`/finance/students/${id}`);
  if (!data) {
    return (
      <Page key="loading" title={t('students')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={data.displayName}>
      <p className="mt-2">
        <Link to="/finance" className="underline">
          {t('backToFinance')}
        </Link>
      </p>
      <MoneyTotals
        items={[
          [t('leftToPay'), data.due],
          [t('creditLeft'), data.credit],
        ]}
      />
      {can('finance.manage') && (
        <p className="mt-6">
          <Link to="invoices/new" className={buttonStyle('main')}>
            {t('addInvoice')}
          </Link>
        </p>
      )}
      <h2 className="mt-8 text-lg font-semibold">{t('invoices')}</h2>
      <InvoiceList query={`studentId=${id}`} withStudent={false} />
      <h2 className="mt-8 text-lg font-semibold">{t('payments')}</h2>
      <PaymentList query={`studentId=${id}&show=all`} withStudent={false} />
      <TimeToPay account={data} canManage={can('finance.manage')} onChange={reload} />
      {data.card?.status === 'active' && (
        <OfficeCard
          account={data}
          card={data.card}
          canManage={can('finance.manage')}
          onChange={reload}
        />
      )}
      <Scholarship account={data} canManage={can('finance.manage')} onChange={reload} />
    </Page>
  );
}

function OfficeCard({
  account,
  card,
  canManage,
  onChange,
}: {
  account: StudentAccount;
  card: SavedCard;
  canManage: boolean;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const remove = useAction(async () => {
    await api('DELETE', `/finance/students/${account.id}/card`);
    onChange();
  });
  return (
    <Card title={t('autopay')}>
      <CardFacts card={card} />
      {canManage && (
        <div className="mt-4">
          <ConfirmButton
            label={t('removeCard')}
            busy={remove.busy}
            onConfirm={() => void remove.run()}
          />
          <ErrorMessage error={remove.error} />
        </div>
      )}
    </Card>
  );
}

function Scholarship({
  account: { id, scholarship },
  canManage,
  onChange,
}: {
  account: StudentAccount;
  canManage: boolean;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const percent = usePercent();
  const [rate, setRate] = useState(scholarship ? percentText(scholarship.percent) : '');
  const [reason, setReason] = useState(scholarship?.reason ?? '');
  const [endsOn, setEndsOn] = useState(scholarship?.endsOn ?? '');
  const path = `/finance/students/${id}/scholarship`;
  const { run, ...state } = useAction(async () => {
    await api('PUT', path, { percent: readPercent(rate), reason, endsOn: endsOn || null });
    onChange();
  });
  const end = useAction(async () => {
    await api('DELETE', path);
    onChange();
  });
  if (!canManage && !scholarship) return null;
  return (
    <Card title={t('scholarship')}>
      {scholarship && (
        <p className="mb-3">
          {percent(scholarship.percent)}
          {scholarship.reason && (
            <>
              {' · '}
              <bdi>{scholarship.reason}</bdi>
            </>
          )}
          {scholarship.endsOn && ` · ${t('untilDay', { day: day(scholarship.endsOn) })}`}
        </p>
      )}
      <p className="text-slate-700">{t('scholarshipHint')}</p>
      {canManage && (
        <>
          <Form onSubmit={() => void run()} submit={t('save')} {...state}>
            <PercentField label={t('discount')} value={rate} onChange={setRate} required />
            <Field
              label={t('reasonForOffice')}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={200}
            />
            <Field
              label={t('lastDay')}
              hint={t('noEndHint')}
              type="date"
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
            />
          </Form>
          {scholarship && (
            <div className="mt-4">
              <ConfirmButton
                label={t('endScholarship')}
                busy={end.busy}
                onConfirm={() => void end.run()}
              />
              <ErrorMessage error={end.error} />
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** Lessons that an unpaid fee would close stay open until a day. */
function TimeToPay({
  account: { id, extension },
  canManage,
  onChange,
}: {
  account: StudentAccount;
  canManage: boolean;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const [endsOn, setEndsOn] = useState(extension?.endsOn ?? '');
  const [reason, setReason] = useState(extension?.reason ?? '');
  const path = `/finance/students/${id}/extension`;
  const { run, ...state } = useAction(async () => {
    await api('PUT', path, { endsOn, reason });
    onChange();
  });
  const end = useAction(async () => {
    await api('DELETE', path);
    setEndsOn('');
    setReason('');
    onChange();
  });
  if (!canManage && !extension) return null;
  return (
    <Card title={t('timeToPay')}>
      {extension && (
        <p className="mb-3">
          {t('untilDay', { day: day(extension.endsOn) })}
          {extension.reason && (
            <>
              {' · '}
              <bdi>{extension.reason}</bdi>
            </>
          )}
        </p>
      )}
      <p className="text-slate-700">{t('timeToPayHint')}</p>
      {canManage && (
        <>
          <Form onSubmit={() => void run()} submit={t('save')} {...state}>
            <Field
              label={t('lastDay')}
              type="date"
              min={today()}
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
              required
            />
            <Field
              label={t('reasonForOffice')}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={200}
            />
          </Form>
          {extension && (
            <div className="mt-4">
              <ConfirmButton
                label={t('endTimeToPay')}
                busy={end.busy}
                onConfirm={() => void end.run()}
              />
              <ErrorMessage error={end.error} />
            </div>
          )}
        </>
      )}
    </Card>
  );
}
