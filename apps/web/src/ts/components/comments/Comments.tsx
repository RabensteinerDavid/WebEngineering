import { AuthContext } from '../auth/AuthContext';
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import {
  addComment,
  deleteComment,
  loadComments,
  subscribeToComments,
  type Comment,
} from '../../api/comments';
import Highlight from '../search/Highlight';

const increment = 1;
const initialRevision = 0;

interface CommentsProps {
  query: string;
  bearId: string;
}

export default function Comments({
  query,
  bearId,
}: CommentsProps): JSX.Element {
  const { user } = useContext(AuthContext);
  const [isVisible, setIsVisible] = useState(false);
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const [comments, setComments] = useState<Comment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [retry, setRetry] = useState(initialRevision);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submissionKey = useRef<string | undefined>(undefined);
  const canSubmit = name.trim() !== '' && comment.trim() !== '';

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    async function fetchComments(): Promise<void> {
      try {
        const data = await loadComments(bearId, controller.signal, cursor);
        if (controller.signal.aborted) return;
        setComments((previous) =>
          cursor === null ? data.items : [...previous, ...data.items]
        );
        setNextCursor(data.nextCursor);
        setError('');
      } catch {
        if (!controller.signal.aborted) setError('Could not load comments.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void fetchComments();
    return () => {
      controller.abort();
    };
  }, [bearId, cursor, retry]);

  useEffect(
    () =>
      subscribeToComments(
        bearId,
        () => {
          setCursor(null);
          setRetry((value) => value + increment);
        },
        () => {
          setError('Live updates disconnected. Reconnecting...');
        }
      ),
    [bearId]
  );

  async function handleSubmit(): Promise<void> {
    const key = submissionKey.current ?? crypto.randomUUID();
    submissionKey.current = key;
    setSubmitting(true);
    try {
      await addComment(bearId, name.trim(), comment.trim(), key);
      setCursor(null);
      setRetry((value) => value + increment);
      if (submissionKey.current === key) {
        submissionKey.current = undefined;
        setName('');
        setComment('');
      }
      setError('');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Could not save comment.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    try {
      await deleteComment(id);
      setComments((previous) => previous.filter((entry) => entry.id !== id));
      setError('');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Could not delete comment.'
      );
    }
  }

  return (
    <section className="comments">
      <h3>
        <Highlight query={query}>Comments</Highlight>
      </h3>
      <button
        type="button"
        className="show-hide"
        aria-expanded={isVisible}
        onClick={() => {
          setIsVisible((visible) => !visible);
        }}
        aria-controls="comment-wrapper"
      >
        <Highlight query={query}>
          {isVisible ? 'Hide comments' : 'Show comments'}
        </Highlight>
      </button>

      <div className="comment-wrapper" id="comment-wrapper" hidden={!isVisible}>
        <h4>
          <Highlight query={query}>Add comment</Highlight>
        </h4>
        {user === null ? (
          <p>Log in to add a comment.</p>
        ) : (
          <form
            className="comment-form"
            onSubmit={(event) => {
              event.preventDefault();

              if (!canSubmit) {
                setError('Please enter your name and a comment.');
                return;
              }

              void handleSubmit();
            }}
          >
            <div className="flex-pair">
              <label htmlFor="name">
                <Highlight query={query}>Your name:</Highlight>
              </label>
              <input
                type="text"
                name="name"
                id="name"
                placeholder="Enter your name"
                disabled={submitting}
                value={name}
                maxLength={80}
                onChange={(event) => {
                  submissionKey.current = undefined;
                  setName(event.target.value);
                }}
              />
            </div>
            <div className="flex-pair">
              <label htmlFor="comment">
                <Highlight query={query}>Your comment:</Highlight>
              </label>
              <input
                type="text"
                name="comment"
                id="comment"
                placeholder="Enter your comment"
                disabled={submitting}
                value={comment}
                maxLength={2000}
                onChange={(event) => {
                  submissionKey.current = undefined;
                  setComment(event.target.value);
                }}
              />
            </div>
            <div>
              <input
                type="submit"
                disabled={loading || submitting}
                value="Submit comment"
              />
            </div>
          </form>
        )}

        {error !== '' && (
          <p role="alert" className="comment-error">
            {error}
          </p>
        )}
        <h4>
          <Highlight query={query}>Existing comments</Highlight>
        </h4>
        <ul className="comment-container">
          {comments.map((entry) => (
            <li key={entry.id}>
              <p>
                <Highlight query={query}>{entry.author}</Highlight>
              </p>
              <p>
                <Highlight query={query}>{entry.text}</Highlight>
              </p>
              {user !== null &&
                (user.role === 'moderator' || entry.authorId === user.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleDelete(entry.id);
                    }}
                    aria-label={`Delete comment by ${entry.author}`}
                  >
                    Delete
                  </button>
                )}
            </li>
          ))}
        </ul>
        {nextCursor !== null && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              if (cursor === nextCursor) setRetry((value) => value + increment);
              else setCursor(nextCursor);
            }}
          >
            Load more comments
          </button>
        )}
      </div>
    </section>
  );
}
