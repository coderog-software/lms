import { useTranslation } from 'react-i18next';

export function CourseProgress({ done, total }: { done: number; total: number }) {
  const { t } = useTranslation();
  const text = t('lessonsDone', { done, total });
  return (
    <div className="mt-2 text-sm">
      <p>{text}</p>
      {total > 0 && (
        <progress aria-label={text} className="mt-1 h-2 w-full" value={done} max={total} />
      )}
    </div>
  );
}
