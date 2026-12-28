import { fileExtension, type FileUpload, type FileInfo } from '@coderog/contracts';
import { api, ApiError } from './api';

/** Sends a file to wherever the server says: to itself, or straight to its file storage. */
export async function uploadFile(
  /** What the file belongs to, such as `/lessons/…`. */
  owner: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<FileInfo> {
  if (!fileExtension(file.name)) throw new ApiError('file_kind');
  const place = await api<FileUpload>('POST', `${owner}/files`, {
    name: file.name,
    size: file.size,
  });
  await send(place, file, onProgress);
  return api<FileInfo>('POST', `/files/${place.id}/complete`);
}

/** With XMLHttpRequest, because fetch cannot say how much has been sent. */
function send(place: FileUpload, file: File, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(place.method, place.url);
    for (const [name, value] of Object.entries(place.headers))
      request.setRequestHeader(name, value);
    request.upload.onprogress = ({ loaded, total }) =>
      onProgress(Math.floor((loaded / total) * 100));
    request.onload = () =>
      request.status < 300 ? resolve() : reject(new ApiError('file_not_received'));
    request.onerror = () => reject(new ApiError('offline'));
    request.send(file);
  });
}
