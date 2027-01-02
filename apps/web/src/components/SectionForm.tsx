import type { QuizSection, SectionInput } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiError } from '../api';
import { Button, Checkbox, Field, Form, TextArea } from './ui';

/** The rules of one part of a quiz. */
export function SectionForm({
  section,
  fixed = false,
  submit,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  section?: QuizSection;
  /** Students have started, so everyone keeps the number of questions. */
  fixed?: boolean;
  submit: string;
  busy: boolean;
  error: ApiError | null;
  onSubmit: (section: SectionInput) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(section?.title ?? '');
  const [body, setBody] = useState(section?.body ?? '');
  const [random, setRandom] = useState(section ? section.draw !== null : false);
  const [draw, setDraw] = useState(section?.draw ?? 5);
  const [pointsEach, setPointsEach] = useState(section?.pointsEach ?? 1);
  const [penalty, setPenalty] = useState(section?.penaltyPercent?.toString() ?? '');
  return (
    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-4">
      <Form
        submit={submit}
        busy={busy}
        error={error}
        onSubmit={() =>
          onSubmit({
            title,
            body,
            draw: random ? draw : null,
            pointsEach: random ? pointsEach : null,
            penaltyPercent: penalty === '' ? null : Number(penalty),
          })
        }
      >
        <Field
          label={t('sectionTitle')}
          dir="auto"
          autoFocus
          value={title}
          maxLength={200}
          required
          onChange={(event) => setTitle(event.target.value)}
        />
        <TextArea
          label={t('sectionText')}
          hint={t('sectionTextHint')}
          rows={4}
          maxLength={20_000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <div className="mt-4">
          <Checkbox
            label={t('drawAtRandom')}
            checked={random}
            disabled={fixed}
            onChange={(event) => setRandom(event.target.checked)}
          />
        </div>
        {random && (
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field
              label={t('drawCount')}
              type="number"
              min={1}
              max={200}
              value={draw || ''}
              disabled={fixed}
              required
              onChange={(event) => setDraw(Number(event.target.value))}
            />
            <Field
              label={t('pointsEach')}
              type="number"
              min={0}
              max={1000}
              step={0.25}
              value={Number.isNaN(pointsEach) ? '' : pointsEach}
              required
              onChange={(event) => setPointsEach(event.target.valueAsNumber)}
            />
          </div>
        )}
        <Field
          label={t('sectionPenalty')}
          hint={t('sectionPenaltyHint')}
          type="number"
          min={0}
          max={100}
          step={0.01}
          value={penalty}
          onChange={(event) => setPenalty(event.target.value)}
        />
      </Form>
      <div className="mt-3">
        <Button onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </div>
  );
}
