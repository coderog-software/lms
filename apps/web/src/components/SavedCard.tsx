import type { CardState, SavedCard as Saved } from '@coderog/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { useAction, useDateTime, useLoad } from '../hooks';
import { Button, buttonStyle, Card, ConfirmButton, ErrorMessage } from './ui';

const TRIES = 20;

/** The card that pays the monthly fees of one student. Nothing at all where nobody offers it. */
export function MyCard({ child }: { child?: string }) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const query = child ? `?studentId=${child}` : '';
  const { data, reload } = useLoad<CardState>(`/learning/cards${query}`);
  const card = data?.card;
  // The payment page sends people back here, often before its message arrives.
  const waiting = card?.status === 'pending' && params.get('card') === card.id;
  const tries = useRef(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      tries.current += 1;
      if (tries.current > TRIES) clearInterval(timer);
      else reload();
    }, 3000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  const remove = useAction(async () => {
    await api('DELETE', `/learning/cards/${card!.id}`);
    reload();
  });
  if (!data || (!data.service && card?.status !== 'active')) return null;
  const active = card?.status === 'active';
  return (
    <Card title={t('autopay')}>
      <div role="status">
        {active ? (
          <CardFacts card={card} />
        ) : waiting ? (
          <p>{t('paymentText.pending')}</p>
        ) : (
          card?.endedReason && <p>{t(`cardEnded.${card.endedReason}`, { card: card.last4 })}</p>
        )}
      </div>
      {waiting ? (
        <div className="mt-3">
          <Button onClick={reload}>{t('checkAgain')}</Button>
        </div>
      ) : (
        <>
          <p className="mt-2 text-slate-700">{t('autopayHint')}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            {data.service && (
              <Link to={`/fees/card${query}`} className={buttonStyle('plain')}>
                {t(active ? 'changeCard' : 'saveCard')}
              </Link>
            )}
            {active && (
              <ConfirmButton
                label={t('removeCard')}
                busy={remove.busy}
                onConfirm={() => void remove.run()}
              />
            )}
          </div>
          <ErrorMessage error={remove.error} />
        </>
      )}
    </Card>
  );
}

/** A card that is used. */
export function CardFacts({ card }: { card: Saved }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  return (
    <>
      <p className="font-medium">
        {t('cardUsed', { brand: card.brand || t('method.card'), card: card.last4 })}
      </p>
      {card.nextTryAt && (
        <p className="mt-2">{t('cardNextTry', { time: dateTime(card.nextTryAt) })}</p>
      )}
    </>
  );
}
