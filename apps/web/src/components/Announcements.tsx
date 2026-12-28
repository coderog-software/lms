import type { Announcement, CoursePlaces, NewAnnouncement } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction, useDateTime, useLoad, useMore } from '../hooks';
import { CoursePlace } from './CourseFields';
import { RichText } from './RichText';
import { Button, ConfirmButton, ErrorMessage, Field, Form, LoadState, More, TextArea } from './ui';

/** Announcements of one class, or everything that concerns me. */
export function Announcements({ classId, canWrite }: { classId?: string; canWrite: boolean }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const [writing, setWriting] = useState(false);
  const list = useMore<Announcement>(`/announcements?${classId ? `classId=${classId}` : ''}`);
  const { data, error, reload } = list;
  const remove = useAction(async (id: string) => {
    await api('DELETE', `/announcements/${id}`);
    reload();
  });
  const done = () => {
    setWriting(false);
    reload();
  };
  const Heading = classId ? 'h3' : 'h2';
  return (
    <>
      {canWrite &&
        (!writing ? (
          <div className="mt-3">
            <Button onClick={() => setWriting(true)}>{t('addAnnouncement')}</Button>
          </div>
        ) : classId ? (
          <Write audience={{ classId }} onDone={done} />
        ) : (
          <WriteToPlace onDone={done} />
        ))}
      <ErrorMessage error={remove.error} />
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-4">{t('noAnnouncements')}</p>
      ) : (
        <ul className="mt-4 max-w-2xl divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {data.items.map((item) => (
            <li key={item.id} className="p-4">
              <Heading className="font-semibold break-words">
                <bdi>{item.title}</bdi>
              </Heading>
              <p className="mb-2 text-sm text-slate-600">
                <bdi>{item.audienceName ?? t('everyone')}</bdi>
                {item.authorName && (
                  <>
                    {' · '}
                    <bdi>{item.authorName}</bdi>
                  </>
                )}
                {' · '}
                {dateTime(item.createdAt)}
              </p>
              <RichText text={item.body} />
              {item.canDelete && (
                <div className="mt-3">
                  <ConfirmButton
                    label={t('delete')}
                    busy={remove.busy}
                    onConfirm={() => void remove.run(item.id)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
    </>
  );
}

function WriteToPlace({ onDone }: { onDone: () => void }) {
  const { data, error, reload } = useLoad<CoursePlaces>('/announcements/places');
  const [chosen, setChosen] = useState<string | null>();
  if (!data) return <LoadState error={error} reload={reload} />;
  const first = data.wholeOrganization ? null : (data.orgUnits[0]?.id ?? null);
  const orgUnitId = chosen === undefined ? first : chosen;
  return (
    <Write audience={{ orgUnitId }} onDone={onDone}>
      <CoursePlace places={data} value={orgUnitId} onChange={setChosen} />
    </Write>
  );
}

function Write({
  audience,
  onDone,
  children,
}: {
  audience: NewAnnouncement['audience'];
  onDone: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState({ title: '', body: '' });
  const { run, ...state } = useAction(async () => {
    await api('POST', '/announcements', { ...input, audience });
    onDone();
  });
  return (
    <div className="mt-4 max-w-2xl rounded border border-slate-200 bg-slate-50 px-4 pb-4">
      <Form onSubmit={() => void run()} submit={t('announce')} {...state}>
        {children}
        <Field
          label={t('courseTitle')}
          value={input.title}
          onChange={(event) => setInput({ ...input, title: event.target.value })}
          required
          maxLength={200}
        />
        <TextArea
          label={t('message')}
          hint={t('lessonTextHint')}
          rows={5}
          value={input.body}
          onChange={(event) => setInput({ ...input, body: event.target.value })}
          required
          maxLength={10_000}
        />
      </Form>
    </div>
  );
}
