import type { FileInfo } from '@coderog/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export const fileUrl = (id: string) => `/api/v1/files/${id}/content`;

export function useFileSize(): (bytes: number) => string {
  const { i18n } = useTranslation();
  return (bytes) => {
    const large = bytes >= 1_000_000;
    return new Intl.NumberFormat(i18n.language, {
      style: 'unit',
      unit: large ? 'megabyte' : 'kilobyte',
      maximumFractionDigits: large ? 1 : 0,
    }).format(Math.max(1, bytes / (large ? 1_000_000 : 1000)));
  };
}

/** Files to open or download. Sound and video play right here. */
export function FileList({
  files,
  action,
}: {
  files: FileInfo[];
  action?: (file: FileInfo) => ReactNode;
}) {
  const size = useFileSize();
  return (
    <ul className="divide-y divide-slate-200">
      {files.map((file) => (
        <li key={file.id} className="py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 break-words">
              <a href={fileUrl(file.id)} target="_blank" rel="noopener" className="py-2 underline">
                <bdi>{file.name}</bdi>
              </a>{' '}
              <span className="text-sm text-slate-600">({size(file.size)})</span>
            </span>
            {action?.(file)}
          </div>
          {!action && file.mimeType.startsWith('audio/') && (
            <audio controls preload="none" src={fileUrl(file.id)} className="mt-2 w-full" />
          )}
          {!action && file.mimeType.startsWith('video/') && (
            <video
              controls
              playsInline
              preload="metadata"
              src={fileUrl(file.id)}
              className="mt-2 max-h-[70vh] w-full rounded-lg bg-black"
            />
          )}
        </li>
      ))}
    </ul>
  );
}
