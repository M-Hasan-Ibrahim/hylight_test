
"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { requestAiDescription } from "@/lib/photos/request-ai-description";
import { PHOTOS_UPLOADED_EVENT } from "./photo-uploader";

interface Photo {
  id: string;
  storage_path: string;
  imageUrl: string;
  ai_description: string | null;
  latitude: number;
  longitude: number;
}

interface Comment {
  id: string;
  user_id: string;
  content: string;
  created_at: string;
}

interface PhotoDetailsProps {
  photo: Photo;
  userId: string;
  onClose: () => void;
  /** Changes on every Comment click, so repeating it scrolls again. */
  focusKey?: number;
}

export default function PhotoDetails({
  photo,
  userId,
  onClose,
  focusKey = 0,
}: PhotoDetailsProps) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // Description generated in this panel, tied to its photo so switching
  // photos falls back to that photo's stored description.
  const [generated, setGenerated] = useState<{
    photoId: string;
    text: string;
  } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<{
    photoId: string;
    message: string;
  } | null>(null);
  const commentsRef = useRef<HTMLDivElement>(null);

  const aiDescription =
    generated?.photoId === photo.id ? generated.text : photo.ai_description;
  const aiErrorMessage =
    aiError?.photoId === photo.id ? aiError.message : "";

  async function handleGenerateDescription() {
    const photoId = photo.id;
    setAiLoading(true);
    setAiError(null);
    try {
      const text = await requestAiDescription(photoId);
      setGenerated({ photoId, text });
      // Reload map markers so the popup shows the new description too.
      window.dispatchEvent(new Event(PHOTOS_UPLOADED_EVENT));
    } catch (err) {
      setAiError({
        photoId,
        message: err instanceof Error ? err.message : "AI description failed.",
      });
    } finally {
      setAiLoading(false);
    }
  }
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Comment action: scroll to the comments and focus the textarea. Runs when
  // the panel opens, another photo is chosen, or Comment is clicked again;
  // comment loads/submits are not dependencies, so they never scroll.
  useEffect(() => {
    commentsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    textareaRef.current?.focus({ preventScroll: true });
  }, [photo.id, focusKey]);

  useEffect(() => {
    let cancelled = false;

    async function loadComments() {
      setLoading(true);
      setError("");

      const supabase = createClient();

      const { data, error } = await supabase
        .from("comments")
        .select("id, user_id, content, created_at")
        .eq("photo_id", photo.id)
        .order("created_at", { ascending: true });

      if (cancelled) return;

      if (error) {
        setError(error.message);
      } else {
        setComments((data ?? []) as Comment[]);
      }

      setLoading(false);
    }

    void loadComments();

    return () => {
      cancelled = true;
    };
  }, [photo.id]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const text = content.trim();

    if (!text || submitting) return;

    setSubmitting(true);
    setError("");

    const supabase = createClient();

    const { data, error } = await supabase
      .from("comments")
      .insert({
        photo_id: photo.id,
        user_id: userId,
        content: text,
      })
      .select("id, user_id, content, created_at")
      .single();

    if (error) {
      setError(error.message);
    } else {
      setComments((previous) => [...previous, data as Comment]);
      setContent("");
    }

    setSubmitting(false);
  }

  return (
    <section className="mt-6 overflow-hidden rounded-xl border border-slate-800 bg-slate-900"
    >
      <div className="flex items-center justify-between border-b border-slate-800 p-5">
        <div>
          <h2 className="text-xl font-semibold text-white">
            Photo details
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            {photo.storage_path.split("/").pop()}
          </p>
        </div>

        <button
          onClick={onClose}
          className="rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          Close ✕
        </button>
      </div>

      <div className="grid gap-6 p-5 md:grid-cols-2">
        <div>
          <img
            src={photo.imageUrl}
            alt="Uploaded photograph"
            className="w-full rounded-lg object-cover"
          />

          <p className="mt-3 text-sm text-slate-400">
            Location: {photo.latitude.toFixed(6)},{" "}
            {photo.longitude.toFixed(6)}
          </p>

          <div className="mt-4 rounded-lg border border-slate-700 bg-slate-800 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              AI description
            </h3>

            {aiDescription ? (
              <p className="mt-2 text-sm leading-relaxed text-slate-200">
                {aiDescription}
              </p>
            ) : (
              <div className="mt-2">
                <p className="text-sm text-slate-400">
                  No description has been generated for this photograph yet.
                </p>
                <button
                  type="button"
                  onClick={handleGenerateDescription}
                  disabled={aiLoading}
                  className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {aiLoading
                    ? "Generating AI description..."
                    : aiErrorMessage
                      ? "Retry AI description"
                      : "Generate AI description"}
                </button>
                {aiErrorMessage && (
                  <p className="mt-2 text-sm text-red-400">{aiErrorMessage}</p>
                )}
              </div>
            )}
          </div>
        </div>

        <div ref={commentsRef} className="scroll-mt-4">
          <h3 className="text-lg font-semibold text-white">
            Comments ({comments.length})
          </h3>

          <div className="mt-4 max-h-72 space-y-3 overflow-y-auto">
            {loading ? (
              <p className="text-sm text-slate-400">
                Loading comments...
              </p>
            ) : comments.length === 0 ? (
              <p className="text-sm text-slate-400">
                No comments yet. Be the first to comment.
              </p>
            ) : (
              comments.map((comment) => (
                <div
                  key={comment.id}
                  className="rounded-lg bg-slate-800 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-blue-400">
                      {comment.user_id === userId ? "You" : "User"}
                    </span>

                    <span className="text-xs text-slate-500">
                      {new Date(comment.created_at).toLocaleString()}
                    </span>
                  </div>

                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-200">
                    {comment.content}
                  </p>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-3">
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder="Write a comment..."
              maxLength={2000}
              rows={3}
              className="w-full resize-none rounded-lg border border-slate-700 bg-slate-800 p-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-blue-500"
            />

            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {content.length}/2000
              </span>

              <button
                type="submit"
                disabled={!content.trim() || submitting}
                className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting ? "Posting..." : "Post comment"}
              </button>
            </div>
          </form>

          {error && (
            <p className="mt-3 text-sm text-red-400">{error}</p>
          )}
        </div>
      </div>
    </section>

  );
}
