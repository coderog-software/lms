import type { PaperQuestion } from '@coderog/contracts';
import { fileUrl } from './FileList';

export function QuestionPicture({ picture }: Pick<PaperQuestion, 'picture'>) {
  if (!picture) return null;
  return (
    <img
      src={fileUrl(picture.fileId)}
      alt={picture.alt}
      className="mt-2 max-h-96 max-w-full rounded border border-slate-200"
    />
  );
}
