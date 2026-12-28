import { type ClassSession, JOIN_MINUTES_BEFORE } from '@coderog/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { wallClock, zoneName } from '../intl';
import { buttonStyle } from './ui';

const MINUTE = 60_000;

/** The time now, kept up to date while the page is open. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE / 2);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Dated lessons under a heading for each day, in the reader's own time zone. */
export function Sessions({
  items,
  day: Day = 'h3',
  canJoin = true,
}: {
  items: ClassSession[];
  day?: 'h2' | 'h3' | 'h4';
  /** Parents look on, but only students and teachers join. */
  canJoin?: boolean;
}) {
  const { t, i18n } = useTranslation();
  if (items.length === 0) return <p className="mt-3">{t('noSessions')}</p>;
  const heading = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full' });
  const days = Map.groupBy(items, (item) => wallClock(item.startsAt).date);
  return [...days].map(([day, sessions]) => (
    <section key={day} className="mt-4">
      <Day className="font-semibold">{heading.format(new Date(sessions[0]!.startsAt))}</Day>
      <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {sessions.map((session) => (
          <Session key={session.id} session={session} canJoin={canJoin} />
        ))}
      </ul>
    </section>
  ));
}

function Session({ session, canJoin }: { session: ClassSession; canJoin: boolean }) {
  const { t } = useTranslation();
  const cancelled = session.status === 'cancelled';
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 p-4">
      <div className="min-w-0">
        <SessionTime session={session} />
        <p className="break-words">
          {session.staff ? (
            <Link to={`/sessions/${session.id}`} className="inline-block py-1 underline">
              <bdi>{session.className}</bdi>
            </Link>
          ) : (
            <bdi>{session.className}</bdi>
          )}{' '}
          <bdi className="text-sm text-slate-600">{session.courseTitle}</bdi>
        </p>
        <SessionNotes session={session} />
        {session.attendance && !cancelled && (
          <p className="text-sm">
            {t('attendance')}: {t(`attendance.${session.attendance}`)}
          </p>
        )}
      </div>
      {canJoin && <JoinMeeting session={session} />}
    </li>
  );
}

export function SessionTime({ session }: { session: ClassSession }) {
  const { t, i18n } = useTranslation();
  const [start, end] = [new Date(session.startsAt), new Date(session.endsAt)];
  const range = (timeZone?: string) =>
    new Intl.DateTimeFormat(i18n.language, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    }).formatRange(start, end);
  const mine = wallClock(session.startsAt);
  const there = wallClock(session.startsAt, session.timeZone);
  const elsewhere = mine.time !== there.time || mine.date !== there.date;
  const weekday = new Intl.DateTimeFormat(i18n.language, {
    weekday: 'short',
    timeZone: session.timeZone,
  });
  return (
    <p>
      <bdi className={`font-medium ${session.status === 'cancelled' ? 'line-through' : ''}`}>
        {range()}
      </bdi>
      {elsewhere && (
        <span className="block text-sm text-slate-600">
          {t('timeThere', {
            time: `${mine.date === there.date ? '' : `${weekday.format(start)} `}${range(session.timeZone)}`,
            zone: zoneName(session.timeZone),
          })}
        </span>
      )}
    </p>
  );
}

/** Everything that is unusual about this lesson. */
export function SessionNotes({ session }: { session: ClassSession }) {
  const { t } = useTranslation();
  const cancelled = session.status === 'cancelled';
  const notes = [
    session.moved && !cancelled && t('sessionMoved'),
    session.extra && !cancelled && t('sessionExtra'),
    session.online && !cancelled && t('sessionOnline'),
  ].filter(Boolean);
  return (
    <>
      {cancelled && <p className="font-medium text-red-800">{t('sessionCancelled')}</p>}
      {notes.length > 0 && <p className="text-sm text-slate-600">{notes.join(' · ')}</p>}
      {session.note && (
        <p dir="auto" className="text-sm break-words">
          {session.note}
        </p>
      )}
    </>
  );
}

/** Appears shortly before the lesson. Teachers can open the room earlier, to prepare it. */
export function JoinMeeting({ session }: { session: ClassSession }) {
  const { t } = useTranslation();
  const now = useNow();
  const opens = Date.parse(session.startsAt) - (session.staff ? 60 : JOIN_MINUTES_BEFORE) * MINUTE;
  const open = now >= opens && now <= Date.parse(session.endsAt);
  if (!session.online || session.status === 'cancelled' || !open) return null;
  return (
    <a
      href={`/api/v1/sessions/${session.id}/meeting`}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonStyle('main')}
    >
      {t('joinMeeting')}
    </a>
  );
}
