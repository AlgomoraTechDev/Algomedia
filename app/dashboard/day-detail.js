"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../lib/supabase/client";
import { localDateTimeToDate } from "../../lib/scheduling/daily-slots";
import { getCalendarData } from "./calendar-data-cache";
import { AccountSidebar, DashboardHeader } from "./dashboard-navigation";
import DriveMediaPicker from "./drive-media-picker";

function dateInTimeZone(value, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(value))
      .map(({ type, value: part }) => [type, part]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function timeInTimeZone(value, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(value))
      .map(({ type, value: part }) => [type, part]),
  );
  return `${parts.hour}:${parts.minute}`;
}

function formatDay(date) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

export default function DayDetail({
  email,
  accountId,
  date,
  modal = false,
  driveConnected: initialDriveConnected = false,
  onClose,
  onDataChanged,
}) {
  const router = useRouter();
  const modalRef = useRef(null);
  const closeButtonRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [accounts, setAccounts] = useState([]);
  const [account, setAccount] = useState(null);
  const [posts, setPosts] = useState([]);
  const [selectedMedia, setSelectedMedia] = useState([]);
  const [caption, setCaption] = useState("");
  const [selectedTime, setSelectedTime] = useState("");
  const [driveConnected, setDriveConnected] = useState(initialDriveConnected);
  const [showComposer, setShowComposer] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCalendar = useCallback(async (force = false) => {
    const result = await getCalendarData(accountId, date.slice(0, 7), { force });
    setAccount(result.account);
    setCaption(result.account.default_caption || "");
    setPosts(
      (result.posts || []).filter(
        (post) => dateInTimeZone(post.scheduled_at, result.account.timezone) === date,
      ),
    );
  }, [accountId, date]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      if (modal) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const supabase = createClient();
        const [
          { data: accountData, error: accountError },
          { data: postData, error: postError },
          statusResponse,
        ] = await Promise.all([
          supabase
            .from("instagram_accounts")
            .select("id,username")
            .order("username", { ascending: true }),
          supabase.from("scheduled_posts").select("account_id,status"),
          fetch("/api/drive/status", { cache: "no-store" }),
        ]);
        if (accountError) throw accountError;
        if (postError) throw postError;
        if (!statusResponse.ok) throw new Error("Could not check Google Drive connection.");
        const status = await statusResponse.json();
        if (!active) return;
        const counts = new Map();
        for (const post of postData || []) {
          const current = counts.get(post.account_id) || { queued: 0, published: 0, failed: 0 };
          if (post.status === "queued" || post.status === "processing") current.queued += 1;
          if (post.status === "published") current.published += 1;
          if (post.status === "failed") current.failed += 1;
          counts.set(post.account_id, current);
        }
        setAccounts(
          (accountData || []).map((item) => ({
            ...item,
            counts: counts.get(item.id) || { queued: 0, published: 0, failed: 0 },
          })),
        );
        setDriveConnected(status.connected);
      } catch (loadError) {
        if (active) setError(loadError.message);
      } finally {
        if (active) setLoading(false);
      }
    }
    initialize();
    return () => {
      active = false;
    };
  }, [modal]);

  useEffect(() => {
    setDriveConnected(initialDriveConnected);
  }, [initialDriveConnected]);

  useEffect(() => {
    if (!modal) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === "Escape") onCloseRef.current?.();
      if (event.key === "Tab") {
        const focusable = modalRef.current?.querySelectorAll(
          'button:not([disabled]), a[href]:not([tabindex="-1"]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [modal]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    loadCalendar()
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadCalendar]);

  const availableSlots = useMemo(() => {
    if (!account) return [];
    const occupied = new Set(
      posts
        .filter((post) => post.status !== "failed")
        .map((post) => timeInTimeZone(post.scheduled_at, account.timezone)),
    );
    const nowDate = dateInTimeZone(new Date(), account.timezone);
    const nowTime = timeInTimeZone(new Date(), account.timezone);
    return (account.schedule_times || [])
      .map((time) => time.slice(0, 5))
      .filter(
        (time) =>
          !occupied.has(time) && (date !== nowDate || time > nowTime),
      )
      .sort();
  }, [account, date, posts]);

  useEffect(() => {
    if (!availableSlots.includes(selectedTime)) {
      setSelectedTime(availableSlots[0] || "");
    }
  }, [availableSlots, selectedTime]);

  function chooseAnotherAccount(nextAccountId) {
    router.push(
      `/dashboard/accounts/${encodeURIComponent(nextAccountId)}/calendar/${date}`,
    );
  }

  function updateSelectedMedia(media) {
    if (media.length > 10) {
      setError("Choose no more than 10 files for one Instagram post.");
      return;
    }
    setError("");
    setSelectedMedia(media);
  }

  function moveMedia(index, direction) {
    setSelectedMedia((current) => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function createPost(event) {
    event.preventDefault();
    if (!account || selectedMedia.length === 0 || !selectedTime) return;

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/instagram/accounts/${encodeURIComponent(account.id)}/calendar`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date,
            time: selectedTime,
            media: selectedMedia.map((item) => ({ driveFileId: item.driveFileId })),
            captionOverride: caption === (account.default_caption || "") ? null : caption,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not schedule this post.");
      setSelectedMedia([]);
      setShowComposer(false);
      setNotice("Post added to this account’s calendar.");
      await loadCalendar(true);
      onDataChanged?.();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function refreshPosts(message) {
    await loadCalendar(true);
    onDataChanged?.();
    if (message) setNotice(message);
  }

  const PageElement = modal ? "div" : "main";
  const page = (
    <PageElement className={`dashboard-page day-dashboard-page${modal ? " calendar-modal-content" : ""}`}>
      {!modal && <DashboardHeader email={email} onError={setError} />}
      {error && <p className="error-message dashboard-message" role="alert">{error}</p>}
      {notice && <p className="success-message dashboard-message" role="status">{notice}</p>}

      <div className="account-workspace day-workspace">
        {!modal && (
          <AccountSidebar
            accounts={accounts}
            selectedId={accountId}
            loading={loading && accounts.length === 0}
            onSelectAccount={chooseAnotherAccount}
          />
        )}
        <section className="account-detail day-detail" aria-live="polite">
          <div className="day-navigation">
            <a className="text-button back-calendar-link" tabIndex={modal ? -1 : undefined} href={`/dashboard?account=${encodeURIComponent(accountId)}`}>
              ← Back to calendar
            </a>
            {modal && (
              <button
                ref={closeButtonRef}
                className="text-button modal-close-button"
                type="button"
                onClick={onClose}
              >
                Close
              </button>
            )}
            {account && (
              <span className="day-account-label">
                @{account.username} · {account.timezone}
              </span>
            )}
          </div>
          <div className="day-detail-heading">
            <div>
              <p className="eyebrow">ACCOUNT SCHEDULE</p>
              <h1>{formatDay(date)}</h1>
              {account && (
                <p className="panel-description">
                  {posts.length} {posts.length === 1 ? "post" : "posts"} scheduled · times shown in {account.timezone}
                </p>
              )}
            </div>
            <button
              className="primary-button add-post-button"
              type="button"
              onClick={() => {
                setError("");
                setNotice("");
                setSelectedMedia([]);
                setCaption(account?.default_caption || "");
                setShowComposer((current) => !current);
              }}
              disabled={!account || !driveConnected}
            >
              + Add post
            </button>
          </div>

          {!driveConnected && (
            <p className="setup-hint">
              Connect Google Drive from the account calendar before selecting media.
            </p>
          )}

          {showComposer && account && (
            <form className="post-composer" onSubmit={createPost}>
              <div className="composer-heading">
                <div>
                  <h2>New Instagram post</h2>
                  <p className="panel-description">
                    Choose one photo or video, or select multiple files for a carousel.
                  </p>
                </div>
                <button
                  className="text-button"
                  type="button"
                  onClick={() => setShowComposer(false)}
                  disabled={saving}
                >
                  Close
                </button>
              </div>

              <DriveMediaPicker
                onSelected={updateSelectedMedia}
                disabled={saving}
              />
              {selectedMedia.length > 0 && (
                <ol className="selected-media-list" aria-label="Selected media order">
                  {selectedMedia.map((item, index) => (
                    <li key={`${item.driveFileId}-${index}`}>
                      <span className="selected-media-position">{index + 1}</span>
                      <span className="selected-media-name">
                        <strong>{item.name}</strong>
                        <small>{item.mimeType || "Drive media"}</small>
                      </span>
                      <div className="selected-media-actions">
                        <button
                          className="text-button"
                          type="button"
                          aria-label={`Move ${item.name} up`}
                          onClick={() => moveMedia(index, -1)}
                          disabled={index === 0 || saving}
                        >
                          ↑
                        </button>
                        <button
                          className="text-button"
                          type="button"
                          aria-label={`Move ${item.name} down`}
                          onClick={() => moveMedia(index, 1)}
                          disabled={index === selectedMedia.length - 1 || saving}
                        >
                          ↓
                        </button>
                        <button
                          className="text-button remove-media-button"
                          type="button"
                          onClick={() =>
                            setSelectedMedia((current) =>
                              current.filter((_, mediaIndex) => mediaIndex !== index),
                            )
                          }
                          disabled={saving}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              <div className="composer-fields">
                <label>
                  Posting time ({account.timezone})
                  <select
                    value={selectedTime}
                    onChange={(event) => setSelectedTime(event.target.value)}
                    disabled={availableSlots.length === 0}
                    required
                  >
                    {availableSlots.map((time) => (
                      <option key={time} value={time}>{time}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Caption
                  <textarea
                    value={caption}
                    maxLength={2200}
                    onChange={(event) => setCaption(event.target.value)}
                    rows={4}
                    placeholder="Uses this account’s default caption unless you edit it"
                  />
                </label>
              </div>
              {availableSlots.length === 0 && (
                <p className="setup-hint">
                  All configured posting times are taken for this date. Add another time in the account schedule settings.
                </p>
              )}
              <div className="composer-footer">
                <span className="muted-copy">
                  {selectedMedia.length === 1 ? "Single media post" : selectedMedia.length > 1 ? `Carousel · ${selectedMedia.length} items` : "Select media to continue"}
                </span>
                <button
                  className="primary-button composer-submit"
                  type="submit"
                  disabled={
                    saving ||
                    selectedMedia.length === 0 ||
                    !selectedTime ||
                    availableSlots.length === 0
                  }
                >
                  {saving ? "Scheduling…" : "Schedule post"}
                </button>
              </div>
            </form>
          )}

          <section className="day-post-list" aria-label="Posts for selected date">
            <div className="day-post-list-heading">
              <h2>Posts for this date</h2>
              <button
                className="text-button"
                type="button"
                onClick={() => refreshPosts()}
                disabled={loading}
              >
                {loading ? "Loading…" : "Refresh"}
              </button>
            </div>
            {loading ? (
              <p className="empty-copy">Loading scheduled posts…</p>
            ) : posts.length === 0 ? (
              <div className="day-empty-state">
                <div className="empty-icon" aria-hidden="true">＋</div>
                <h2>No posts scheduled</h2>
                <p>Add content for this date. Published history and scheduled items appear here.</p>
              </div>
            ) : (
              <div className="day-post-list-items">
                {posts.map((post) => (
                  <DayPost
                    key={post.id}
                    post={post}
                    account={account}
                    onError={setError}
                    onChanged={refreshPosts}
                  />
                ))}
              </div>
            )}
          </section>
        </section>
      </div>
    </PageElement>
  );

  if (!modal) return page;

  return (
    <div
      ref={modalRef}
      className="calendar-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Posts for ${formatDay(date)}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      {page}
    </div>
  );
}

function DayPost({ post, account, onError, onChanged }) {
  const [caption, setCaption] = useState(post.caption ?? account.default_caption ?? "");
  const [saving, setSaving] = useState(false);
  const media = post.media_items?.length
    ? [...post.media_items].sort((left, right) => left.position - right.position)
    : [{
        drive_file_id: post.drive_file_id,
        media_name: post.video_name,
        mime_type: "video/mp4",
      }];
  const scheduledAt = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: account.timezone,
  }).format(new Date(post.scheduled_at));
  const editable = post.status === "queued" || post.status === "failed";
  const hasCustomCaption = post.caption !== null && post.caption !== undefined;
  const currentCaption = post.caption ?? account.default_caption ?? "";
  const formatLabel =
    media.length > 1
      ? `Carousel · ${media.length} items`
      : media[0]?.mime_type === "image/jpeg"
        ? "Photo"
        : "Reel";

  useEffect(() => {
    setCaption(post.caption ?? account.default_caption ?? "");
  }, [post.caption, account.default_caption]);

  async function updatePost(changes, successMessage) {
    setSaving(true);
    onError("");
    try {
      const response = await fetch(`/api/instagram/posts/${encodeURIComponent(post.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update this post.");
      await onChanged(successMessage);
    } catch (updateError) {
      onError(updateError.message);
    } finally {
      setSaving(false);
    }
  }

  async function deletePost() {
    if (
      !window.confirm(
        `Remove "${media[0]?.media_name || post.video_name}" from this schedule? This only removes it from Algomedia; the source file stays in Google Drive. Published posts are retained.`,
      )
    ) {
      return;
    }
    setSaving(true);
    onError("");
    try {
      const response = await fetch(`/api/instagram/posts/${encodeURIComponent(post.id)}`, {
        method: "DELETE",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not remove this post.");
      await onChanged("Scheduled post removed. The Google Drive source file was not deleted.");
      if (result.cleanupWarning) onError(result.cleanupWarning);
    } catch (deleteError) {
      onError(deleteError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="day-post-card">
      <div className="day-post-summary">
        <div className="day-post-media-icon" aria-hidden="true">
          {formatLabel.startsWith("Carousel") ? "▤" : formatLabel === "Photo" ? "▧" : "▶"}
        </div>
        <div className="day-post-summary-main">
          <div className="day-post-title-row">
            <strong>{formatLabel}</strong>
            <span className={`status-pill status-${post.status}`}>{post.status}</span>
          </div>
          <p className="day-post-time">{scheduledAt}</p>
          <ul className="day-post-media-names">
            {media.map((item) => (
              <li key={item.id || item.drive_file_id || item.media_name}>
                {item.drive_file_id ? (
                  <a
                    href={`https://drive.google.com/open?id=${encodeURIComponent(item.drive_file_id)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {item.media_name}
                  </a>
                ) : (
                  item.media_name
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <label className="post-caption-editor">
        Caption{hasCustomCaption ? " · custom" : " · account default"}
        <textarea
          value={caption}
          maxLength={2200}
          onChange={(event) => setCaption(event.target.value)}
          rows={4}
          readOnly={!editable}
          aria-label={`Caption for ${post.video_name}`}
        />
      </label>
      {post.error_message && (
        <p className="post-error-detail" role="alert">{post.error_message}</p>
      )}
      {post.status === "processing" && (
        <p className="muted-copy">Instagram is processing this post. Editing and removal are temporarily disabled.</p>
      )}
      {post.status === "published" && (
        <p className="muted-copy">Published posts remain in history and cannot be removed here.</p>
      )}
      <div className="day-post-actions">
        {editable && caption !== currentCaption && (
          <button
            className="secondary-button"
            type="button"
            onClick={() => updatePost({ caption }, "Post caption saved.")}
            disabled={saving}
          >
            {saving ? "Saving…" : "Save caption"}
          </button>
        )}
        {editable && hasCustomCaption && (
          <button
            className="text-button"
            type="button"
            onClick={() => {
              setCaption(account.default_caption || "");
              updatePost({ caption: account.default_caption || "" }, "Using the account default caption.");
            }}
            disabled={saving}
          >
            Use account default
          </button>
        )}
        {post.status === "failed" && (
          <button
            className="text-button"
            type="button"
            onClick={() => updatePost({ status: "queued" }, "Post queued for the next available posting time.")}
            disabled={saving}
          >
            Retry
          </button>
        )}
        {(post.status === "queued" || post.status === "failed") && (
          <button
            className="text-button remove-post-button"
            type="button"
            onClick={deletePost}
            disabled={saving}
          >
            Remove from schedule
          </button>
        )}
      </div>
    </article>
  );
}
