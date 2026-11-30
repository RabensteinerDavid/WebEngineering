import { randomUUID } from 'node:crypto';

type EventType = 'comment.created' | 'comment.deleted' | 'resync' | 'ready';
interface CommentEvent {
  id: string;
  type: EventType;
  data: { bearId: string; commentId?: string };
}
type Listener = (event: CommentEvent) => void;

const historyLimit = 500;
const increment = 1;
const sequenceIndex = 1;

function sequenceOf(id: string | undefined): number {
  return Number(id?.split(':')[sequenceIndex]);
}

export function createCommentEvents(): {
  publish: (
    bearId: string,
    type: 'comment.created' | 'comment.deleted',
    commentId: string
  ) => void;
  subscribe: (
    bearId: string,
    lastId: string | undefined,
    listener: Listener
  ) => () => void;
} {
  const instanceId = randomUUID();
  let sequence = 0;
  const history: CommentEvent[] = [];
  const listeners = new Map<Listener, string>();
  const currentId = (): string => `${instanceId}:${sequence}`;

  function canReplay(lastId: string | undefined): boolean {
    const previous = sequenceOf(lastId);
    return (
      lastId?.startsWith(`${instanceId}:`) === true &&
      Number.isSafeInteger(previous) &&
      previous >= sequence - history.length &&
      previous <= sequence
    );
  }

  return {
    publish(bearId, type, commentId) {
      sequence += increment;
      const event: CommentEvent = {
        id: currentId(),
        type,
        data: { bearId, commentId },
      };
      history.push(event);
      if (history.length > historyLimit) history.shift();
      for (const [listener, subscribedBear] of listeners) {
        if (subscribedBear === bearId) listener(event);
      }
    },
    subscribe(bearId, lastId, listener) {
      listeners.set(listener, bearId);
      const previousSequence = sequenceOf(lastId);
      if (canReplay(lastId)) {
        for (const event of history) {
          const eventSequence = sequenceOf(event.id);
          if (event.data.bearId === bearId && eventSequence > previousSequence)
            listener(event);
        }
      } else if (lastId !== undefined) {
        listener({ id: currentId(), type: 'resync', data: { bearId } });
      }
      listener({ id: currentId(), type: 'ready', data: { bearId } });
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const commentEvents = createCommentEvents();
