import type { Exception, StudentResult } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction, useDateTime } from '../hooks';
import { MomentField } from './MomentField';
import { Button, ErrorMessage, Field, Form } from './ui';

const NONE: Exception = { opensAt: null, dueAt: null, timeLimitMinutes: null, maxAttempts: null };

/** Other times or more attempts for one student, such as someone who was ill or needs longer. */
export function StudentRules({
  assessmentId,
  student,
  quiz,
  onDone,
}: {
  assessmentId: string;
  student: StudentResult;
  quiz: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const { exception } = student;
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState(exception ?? NONE);
  const change = (part: Partial<Exception>) => setInput((before) => ({ ...before, ...part }));
  const path = `/assessments/${assessmentId}/exceptions/${student.id}`;
  const save = useAction(async () => {
    const isEmpty = Object.values(input).every((value) => value === null);
    if (isEmpty) await api('DELETE', path);
    else await api('PUT', path, input);
    setOpen(false);
    onDone();
  });
  const remove = useAction(async () => {
    await api('DELETE', path);
    setInput(NONE);
    setOpen(false);
    onDone();
  });
  const facts = exception
    ? [
        exception.opensAt && t('opensAt', { time: dateTime(exception.opensAt) }),
        exception.dueAt && t('dueAt', { time: dateTime(exception.dueAt) }),
        exception.timeLimitMinutes &&
          `${t('timeLimit')}: ${t('minutesCount', { number: exception.timeLimitMinutes })}`,
        exception.maxAttempts && `${t('attempts')}: ${exception.maxAttempts}`,
      ].filter(Boolean)
    : [];
  return (
    <div className="mt-1">
      {facts.length > 0 && (
        <p className="text-sm">
          <strong>{t('ownRules')}:</strong> {facts.join(' · ')}
        </p>
      )}
      <button
        type="button"
        aria-expanded={open}
        className="min-h-11 text-sm underline"
        onClick={() => setOpen(!open)}
      >
        {t(exception ? 'changeRules' : 'giveRules')}
        <span className="sr-only">: {student.displayName}</span>
      </button>
      {open && (
        <div className="rounded border border-slate-200 bg-slate-50 p-4">
          <p>{t('ownRulesHint')}</p>
          <Form
            onSubmit={() => void save.run()}
            submit={t('save')}
            busy={save.busy}
            error={save.error}
          >
            <MomentField
              label={t('opens')}
              value={input.opensAt}
              onChange={(opensAt) => change({ opensAt })}
            />
            <MomentField
              label={t('closes')}
              value={input.dueAt}
              onChange={(dueAt) => change({ dueAt })}
            />
            {quiz && (
              <>
                <Field
                  label={t('timeLimitMinutes')}
                  type="number"
                  min={1}
                  max={1440}
                  value={input.timeLimitMinutes ?? ''}
                  onChange={(event) =>
                    change({ timeLimitMinutes: Number(event.target.value) || null })
                  }
                />
                <Field
                  label={t('attempts')}
                  type="number"
                  min={1}
                  max={20}
                  value={input.maxAttempts ?? ''}
                  onChange={(event) => change({ maxAttempts: Number(event.target.value) || null })}
                />
              </>
            )}
          </Form>
          {exception && (
            <div className="mt-3">
              <Button disabled={remove.busy} onClick={() => void remove.run()}>
                {t('removeRules')}
              </Button>
            </div>
          )}
          <ErrorMessage error={remove.error} />
        </div>
      )}
    </div>
  );
}
