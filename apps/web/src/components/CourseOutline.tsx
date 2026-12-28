import type { CourseDetail, CourseModule, Lesson } from '@coderog/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api } from '../api';
import { useAction } from '../hooks';
import { moveLesson, moveModule } from '../outline';
import { Button, Card, ConfirmButton, ErrorMessage, Field, Form } from './ui';

interface Props {
  course: CourseDetail;
  onChange: (course: CourseDetail) => void;
}

/** Sections and lessons, with buttons that work for everyone in place of dragging. */
export function CourseOutline({ course, onChange }: Props) {
  const { t } = useTranslation();
  const { modules } = course;
  // The button that was pressed keeps the focus while its line moves.
  const pressed = useRef<string | null>(null);
  const reorder = useAction(async (changed: CourseModule[], button: string) => {
    const order = changed.map(({ id, lessons }) => ({ id, lessonIds: lessons.map((l) => l.id) }));
    const saved = await api<CourseDetail>('PUT', `/courses/${course.id}/outline`, {
      modules: order,
    });
    pressed.current = button;
    onChange(saved);
  });
  useEffect(() => {
    if (!pressed.current || reorder.busy) return;
    const [id, direction] = pressed.current.split(' ');
    pressed.current = null;
    const find = (name?: string) =>
      document.querySelector<HTMLButtonElement>(`[data-move="${id} ${name}"]:enabled`);
    (find(direction) ?? find(direction === 'up' ? 'down' : 'up'))?.focus();
  });

  const lessons = modules.flatMap((module) => module.lessons);
  const move = (id: string, name: string, first: boolean, last: boolean, section = false) => (
    <span className="flex gap-1">
      {(['up', 'down'] as const).map((direction) => (
        <Button
          key={direction}
          data-move={`${id} ${direction}`}
          aria-label={t(direction === 'up' ? 'moveUp' : 'moveDown', { name })}
          disabled={reorder.busy || (direction === 'up' ? first : last)}
          onClick={() =>
            void reorder.run(
              (section ? moveModule : moveLesson)(modules, id, direction === 'up' ? -1 : 1),
              `${id} ${direction}`,
            )
          }
        >
          <span aria-hidden="true">{direction === 'up' ? '↑' : '↓'}</span>
        </Button>
      ))}
    </span>
  );

  return (
    <Card title={t('content')}>
      {modules.length === 0 && <p>{t('sectionHint')}</p>}
      {modules.map((module, index) => (
        <section key={module.id} className="mb-6 border-b border-slate-200 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="min-w-0 font-semibold break-words">
              <bdi>{module.title}</bdi>
            </h3>
            {move(module.id, module.title, index === 0, index === modules.length - 1, true)}
          </div>
          {module.lessons.length === 0 && <p className="mt-2 text-slate-600">{t('noLessons')}</p>}
          <ul className="mt-1 divide-y divide-slate-100">
            {module.lessons.map((lesson) => (
              <li
                key={lesson.id}
                className="flex flex-wrap items-center justify-between gap-2 py-1 ps-3"
              >
                <span className="min-w-0 break-words">
                  <Link to={`/lessons/${lesson.id}`} className="inline-block py-2 underline">
                    <bdi>{lesson.title}</bdi>
                  </Link>
                  {!lesson.published && (
                    <span className="ms-2 text-sm text-slate-600">({t('status.draft')})</span>
                  )}
                </span>
                {move(
                  lesson.id,
                  lesson.title,
                  index === 0 && lesson.id === lessons[0]?.id,
                  index === modules.length - 1 && lesson.id === lessons.at(-1)?.id,
                )}
              </li>
            ))}
          </ul>
          <Section course={course} module={module} onChange={onChange} />
        </section>
      ))}
      <ErrorMessage error={reorder.error} />
      <TitleForm
        label={t('sectionTitle')}
        submit={t('addSection')}
        onSubmit={async (title) =>
          onChange(await api<CourseDetail>('POST', `/courses/${course.id}/modules`, { title }))
        }
      />
    </Card>
  );
}

function Section({ course, module, onChange }: Props & { module: CourseModule }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState<'lesson' | 'name' | null>(null);
  const url = `/courses/${course.id}/modules/${module.id}`;
  const remove = useAction(async () => onChange(await api<CourseDetail>('DELETE', url)));
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button aria-expanded={open === 'lesson'} onClick={() => setOpen('lesson')}>
          {t('addLessonTo', { name: module.title })}
        </Button>
        <Button aria-expanded={open === 'name'} onClick={() => setOpen('name')}>
          {t('rename', { name: module.title })}
        </Button>
        {module.lessons.length === 0 && (
          <ConfirmButton
            label={t('deleteSection')}
            busy={remove.busy}
            onConfirm={() => void remove.run()}
          />
        )}
      </div>
      <ErrorMessage error={remove.error} />
      {open === 'lesson' && (
        <TitleForm
          label={t('lessonTitle')}
          submit={t('addLesson')}
          autoFocus
          onSubmit={async (title) => {
            const lesson = await api<Lesson>('POST', `/courses/${course.id}/lessons`, {
              moduleId: module.id,
              title,
            });
            await navigate(`/lessons/${lesson.id}`);
          }}
        />
      )}
      {open === 'name' && (
        <TitleForm
          label={t('sectionTitle')}
          submit={t('save')}
          value={module.title}
          autoFocus
          onSubmit={async (title) => {
            onChange(await api<CourseDetail>('PATCH', url, { title }));
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function TitleForm({
  label,
  submit,
  value = '',
  autoFocus = false,
  onSubmit,
}: {
  label: string;
  submit: string;
  value?: string;
  autoFocus?: boolean;
  onSubmit: (title: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(value);
  const { run, ...state } = useAction(async () => {
    await onSubmit(title);
    setTitle('');
  });
  return (
    <Form onSubmit={() => void run()} submit={submit} {...state}>
      <Field
        label={label}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        required
        maxLength={200}
        autoFocus={autoFocus}
      />
    </Form>
  );
}
