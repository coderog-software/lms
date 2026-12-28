/** Files that people may upload. No imports here, so the web page stays small. */
export const FILE_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  txt: 'text/plain',
  csv: 'text/csv',
} as const;
export type FileExtension = keyof typeof FILE_TYPES;

/** The ending of a file name, if files like that may be uploaded. */
export function fileExtension(name: string): FileExtension | null {
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  return Object.hasOwn(FILE_TYPES, ending) ? (ending as FileExtension) : null;
}

/** The player's address for a YouTube or Vimeo link. Other links give null. */
export function videoEmbedUrl(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^(www|m)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let youtube: string | null | undefined;
  if (host === 'youtu.be') youtube = parts[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    youtube = ['embed', 'shorts', 'live'].includes(parts[0] ?? '')
      ? parts[1]
      : url.searchParams.get('v');
  }
  if (youtube && /^[\w-]{11}$/.test(youtube)) {
    return `https://www.youtube-nocookie.com/embed/${youtube}`;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const [id, hash] = parts[0] === 'video' ? parts.slice(1) : parts;
    // Unlisted videos have a second part, which the player needs as well.
    const secret = hash ?? url.searchParams.get('h') ?? '';
    if (id && /^\d+$/.test(id)) {
      const query = /^[0-9a-f]+$/.test(secret) ? `?h=${secret}` : '';
      return `https://player.vimeo.com/video/${id}${query}`;
    }
  }
  return null;
}
export const VIDEO_ORIGINS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'];
