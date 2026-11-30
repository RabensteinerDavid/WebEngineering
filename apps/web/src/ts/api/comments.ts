import { checkResponse } from './problem';
import { apiUrl } from './url';

export interface Comment {
  id: string;
  bearId: string;
  authorId: string | null;
  author: string;
  text: string;
  createdAt: string;
}

function isComment(value: unknown): value is Comment {
  return (
    typeof value === 'object' &&
    value !== null &&
    'authorId' in value &&
    (value.authorId === null || typeof value.authorId === 'string') &&
    ['id', 'bearId', 'author', 'text', 'createdAt'].every(
      (key) => key in value && typeof Reflect.get(value, key) === 'string'
    )
  );
}

export async function loadComments(
  bearId: string,
  signal: AbortSignal,
  cursor: string | null
): Promise<{ items: Comment[]; nextCursor: string | null }> {
  const response = await fetch(
    apiUrl(
      `/api/bears/${encodeURIComponent(bearId)}/comments${cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`}`
    ),
    {
      signal,
    }
  );
  await checkResponse(response);
  const data: unknown = await response.json();
  if (
    typeof data !== 'object' ||
    data === null ||
    !('items' in data) ||
    !Array.isArray(data.items) ||
    !data.items.every(isComment) ||
    !('nextCursor' in data) ||
    !(data.nextCursor === null || typeof data.nextCursor === 'string')
  ) {
    throw new Error('Invalid comment data.');
  }
  return { items: data.items, nextCursor: data.nextCursor };
}

export async function addComment(
  bearId: string,
  author: string,
  text: string,
  idempotencyKey: string
): Promise<Comment> {
  const response = await fetch(
    apiUrl(`/api/bears/${encodeURIComponent(bearId)}/comments`),
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ author, text }),
    }
  );
  await checkResponse(response);
  const data: unknown = await response.json();
  if (!isComment(data)) throw new Error('Invalid comment data.');
  return data;
}

export async function deleteComment(commentId: string): Promise<void> {
  const response = await fetch(
    apiUrl(`/api/comments/${encodeURIComponent(commentId)}`),
    {
      method: 'DELETE',
      credentials: 'include',
    }
  );
  await checkResponse(response);
}

export function subscribeToComments(
  bearId: string,
  refresh: () => void,
  onError: () => void
): () => void {
  const stream = new EventSource(
    apiUrl(`/api/bears/${encodeURIComponent(bearId)}/comments/stream`),
    { withCredentials: true }
  );
  stream.addEventListener('ready', refresh);
  stream.addEventListener('comment.created', refresh);
  stream.addEventListener('comment.deleted', refresh);
  stream.onerror = onError;
  return () => {
    stream.close();
  };
}
