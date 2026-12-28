import { FILE_TYPES, type Lesson, type LessonFile } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { FileList } from '../components/FileList';
import { RichText } from '../components/RichText';
import {
  Button,
  buttonStyle,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Success,
  TextArea,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { uploadFile } from '../upload';

export default function LessonEditor() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: lesson, error, reload, setData } = useLoad<Lesson>(`/lessons/${id}`);
  if (!lesson) {
    return (
      <Page key="loading" title={t('content')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key={lesson.id} title={lesson.title}>
      <div className="mt-3 flex flex-wrap gap-3">
        <Link to={`/courses/${lesson.courseId}`} className={buttonStyle('plain')}>
          {t('backToEditing')}
        </Link>
        <Link to={`/learn/lessons/${lesson.id}`} className={buttonStyle('plain')}>
          {t('viewAsStudent')}
        </Link>
      </div>
      <TextForm lesson={lesson} onChange={setData} />
      <Files lesson={lesson} onChange={setData} />
      <Remove lesson={lesson} />
    </Page>
  );
}

interface Props {
  lesson: Lesson;
  onChange: (lesson: Lesson) => void;
}

function TextForm({ lesson, onChange }: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(lesson.title);
  const [body, setBody] = useState(lesson.body);
  const [videoUrl, setVideoUrl] = useState(lesson.videoUrl ?? '');
  const [published, setPublished] = useState(lesson.published);
  const [preview, setPreview] = useState(false);
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    onChange(
      await api<Lesson>('PATCH', `/lessons/${lesson.id}`, {
        title,
        body,
        videoUrl: videoUrl || null,
        published,
      }),
    );
    setDone(true);
  });
  return (
    <Card>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Field
          label={t('lessonTitle')}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
          maxLength={200}
        />
        <TextArea
          label={t('lessonText')}
          hint={t('lessonTextHint')}
          rows={12}
          maxLength={100_000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <div className="mt-3">
          <Button aria-expanded={preview} onClick={() => setPreview(!preview)}>
            {t('preview')}
          </Button>
        </div>
        {preview && (
          <section
            aria-label={t('preview')}
            className="mt-3 rounded border border-dashed border-slate-400 p-4"
          >
            <RichText text={body} />
          </section>
        )}
        <Field
          label={t('videoLink')}
          hint={t('videoLinkHint')}
          type="url"
          dir="ltr"
          value={videoUrl}
          onChange={(event) => setVideoUrl(event.target.value)}
          maxLength={500}
        />
        <div className="mt-4">
          <Checkbox
            label={t('lessonVisible')}
            checked={published}
            onChange={(event) => setPublished(event.target.checked)}
          />
        </div>
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function Files({ lesson, onChange }: Props) {
  const { t } = useTranslation();
  const [percent, setPercent] = useState<number | null>(null);
  const upload = useAction(async (chosen: File) => {
    setPercent(0);
    try {
      const file = await uploadFile(lesson.id, chosen, setPercent);
      onChange({ ...lesson, files: [...lesson.files, file] });
    } finally {
      setPercent(null);
    }
  });
  const remove = useAction(async (file: LessonFile) => {
    await api('DELETE', `/files/${file.id}`);
    onChange({ ...lesson, files: lesson.files.filter(({ id }) => id !== file.id) });
  });
  return (
    <Card title={t('files')}>
      <FileList
        files={lesson.files}
        action={(file) => (
          <ConfirmButton
            label={t('remove')}
            busy={remove.busy || upload.busy}
            onConfirm={() => void remove.run(file)}
          />
        )}
      />
      <ErrorMessage error={remove.error} />
      <Field
        label={t('addFile')}
        hint={t('fileHint')}
        type="file"
        accept={Object.keys(FILE_TYPES)
          .map((ending) => `.${ending}`)
          .join()}
        disabled={upload.busy}
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          // Choosing the same file again must work after an error.
          target.value = '';
          if (file) void upload.run(file);
        }}
      />
      <div role="status">
        {percent !== null && (
          <div className="mt-3">
            <p>{t('uploading', { percent })}</p>
            <progress
              aria-label={t('uploading', { percent })}
              className="h-2 w-full"
              value={percent}
              max={100}
            />
          </div>
        )}
      </div>
      <ErrorMessage error={upload.error} />
    </Card>
  );
}

function Remove({ lesson }: { lesson: Lesson }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { run, busy, error } = useAction(async () => {
    await api('DELETE', `/lessons/${lesson.id}`);
    await navigate(`/courses/${lesson.courseId}`, { replace: true });
  });
  return (
    <div className="mt-6">
      <ConfirmButton label={t('deleteLesson')} busy={busy} onConfirm={() => void run()} />
      <ErrorMessage error={error} />
    </div>
  );
}
