"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCalendarData } from "./calendar-data-cache";
import DriveMediaPicker from "./drive-media-picker";
import {
  DEFAULT_YOUTUBE_CATEGORY_ID,
  parseYouTubeTags,
  titleFromDriveFileName,
  YOUTUBE_CATEGORIES,
} from "../../lib/youtube-metadata";

function dateInZone(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(date)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function timeInZone(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(date)).map(({ type, value }) => [type, value]));
  return `${parts.hour}:${parts.minute}`;
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`));
}

export default function YouTubeDayModal({ account, date, driveConnected, onClose, onDataChanged }) {
  const modalRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [posts, setPosts] = useState([]);
  const [video, setVideo] = useState(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState(account.default_description || "");
  const [madeForKids, setMadeForKids] = useState(
    typeof account.default_made_for_kids === "boolean"
      ? String(account.default_made_for_kids)
      : "",
  );
  const [tagsText, setTagsText] = useState((account.default_tags || []).join(", "));
  const [categoryId, setCategoryId] = useState(
    account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID,
  );
  const [playlistId, setPlaylistId] = useState("");
  const [playlists, setPlaylists] = useState([]);
  const [playlistError, setPlaylistError] = useState("");
  const [playlistsLoading, setPlaylistsLoading] = useState(true);
  const [selectedTime, setSelectedTime] = useState("");
  const [showComposer, setShowComposer] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCalendar = useCallback(async (force = false) => {
    const result = await getCalendarData(account.id, date.slice(0, 7), { force, platform: "youtube" });
    setPosts((result.posts || []).filter((post) => dateInZone(post.scheduled_at, result.account.timezone) === date));
  }, [account.id, date]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    loadCalendar().catch((loadError) => {
      if (active) setError(loadError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loadCalendar]);

  useEffect(() => {
    let active = true;
    setPlaylists([]);
    setPlaylistsLoading(true);
    setPlaylistError("");
    fetch(`/api/youtube/accounts/${encodeURIComponent(account.id)}/playlists`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load playlists.");
        if (active) setPlaylists(result.playlists || []);
      })
      .catch((loadError) => {
        if (active) setPlaylistError(loadError.message);
      })
      .finally(() => {
        if (active) setPlaylistsLoading(false);
      });
    return () => { active = false; };
  }, [account.id]);

  useEffect(() => {
    const oldOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function onKeyDown(event) {
      if (event.key === "Escape") onCloseRef.current?.();
      if (event.key === "Tab") {
        const focusable = modalRef.current?.querySelectorAll(
          'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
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
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = oldOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  const availableSlots = useMemo(() => {
    const occupied = new Set(posts.filter((post) => post.status !== "failed")
      .map((post) => timeInZone(post.scheduled_at, account.timezone)));
    const today = dateInZone(new Date(), account.timezone);
    const now = timeInZone(new Date(), account.timezone);
    return (account.schedule_times || []).map((time) => time.slice(0, 5)).sort()
      .filter((time) => !occupied.has(time) && (date !== today || time > now));
  }, [account.schedule_times, account.timezone, date, posts]);

  useEffect(() => {
    if (!availableSlots.includes(selectedTime)) setSelectedTime(availableSlots[0] || "");
  }, [availableSlots, selectedTime]);

  function selectVideo(items) {
    const selected = items[0] || null;
    setVideo(selected);
    if (selected) {
      setTitle("");
      setDescription(account.default_description || "");
      setMadeForKids(
        typeof account.default_made_for_kids === "boolean"
          ? String(account.default_made_for_kids)
          : "",
      );
      setTagsText((account.default_tags || []).join(", "));
      setCategoryId(account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID);
      setPlaylistId("");
    }
  }

  async function refreshAfterChange(message) {
    await loadCalendar(true);
    onDataChanged?.();
    if (message) setNotice(message);
  }

  async function createPost(event) {
    event.preventDefault();
    if (!video || !selectedTime) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/youtube/accounts/${encodeURIComponent(account.id)}/calendar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          time: selectedTime,
          driveFileId: video.driveFileId,
          title,
          descriptionOverride: description === (account.default_description || "") ? null : description,
          madeForKids: madeForKids === "" ? null : madeForKids === "true",
          tags: parseYouTubeTags(tagsText),
          categoryId,
          playlistId: playlistId || null,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not schedule this YouTube video.");
      setVideo(null);
      setMadeForKids(
        typeof account.default_made_for_kids === "boolean"
          ? String(account.default_made_for_kids)
          : "",
      );
      setTagsText((account.default_tags || []).join(", "));
      setCategoryId(account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID);
      setPlaylistId("");
      setShowComposer(false);
      await refreshAfterChange("Video added to the YouTube schedule.");
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      ref={modalRef}
      className="calendar-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`YouTube posts for ${formatDate(date)}`}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
    >
      <div className="dashboard-page day-dashboard-page calendar-modal-content youtube-modal-content">
        <section className="account-detail day-detail">
          <div className="day-navigation">
            <button ref={closeRef} className="text-button modal-close-button" type="button" onClick={onClose}>Close</button>
            <span className="day-account-label">{account.title} · {account.timezone}</span>
          </div>
          <div className="day-detail-heading">
            <div>
              <p className="eyebrow">YOUTUBE SCHEDULE</p>
              <h1>{formatDate(date)}</h1>
              <p className="panel-description">{posts.length} {posts.length === 1 ? "video" : "videos"} scheduled · times shown in {account.timezone}</p>
            </div>
            <button
              className="primary-button add-post-button"
              type="button"
              onClick={() => {
                setError("");
                setNotice("");
                setVideo(null);
                setTitle("");
                setDescription(account.default_description || "");
                setMadeForKids(
                  typeof account.default_made_for_kids === "boolean"
                    ? String(account.default_made_for_kids)
                    : "",
                );
                setTagsText((account.default_tags || []).join(", "));
                setCategoryId(account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID);
                setPlaylistId("");
                setShowComposer((current) => !current);
              }}
              disabled={!driveConnected}
            >
              + Add video
            </button>
          </div>

          {error && <p className="error-message" role="alert">{error}</p>}
          {notice && <p className="success-message" role="status">{notice}</p>}
          {!driveConnected && <p className="setup-hint">Connect Google Drive from the dashboard before selecting videos.</p>}

          {showComposer && (
            <form className="post-composer" onSubmit={createPost}>
              <div className="composer-heading">
                <div><h2>Schedule a YouTube video</h2><p className="panel-description">The video uploads privately and YouTube publishes it at the selected time.</p></div>
                <button className="text-button" type="button" onClick={() => setShowComposer(false)} disabled={saving}>Close</button>
              </div>
              <DriveMediaPicker onSelected={selectVideo} disabled={saving} multiple={false} videoOnly />
              {video && (
                <div className="youtube-selected-video">
                  <strong>{video.name}</strong>
                  <label>
                    Video title override (optional)
                    <input
                      value={title}
                      maxLength={100}
                      onChange={(event) => setTitle(event.target.value)}
                      placeholder={
                        account.default_video_title_prefix
                          ? `${account.default_video_title_prefix} ${account.next_video_title_number || 1}`
                          : titleFromDriveFileName(video.name)
                      }
                    />
                  </label>
                </div>
              )}
              <div className="composer-fields">
                <label>
                  Posting time ({account.timezone})
                  <select value={selectedTime} onChange={(event) => setSelectedTime(event.target.value)} disabled={!availableSlots.length} required>
                    {availableSlots.map((time) => <option key={time} value={time}>{time}</option>)}
                  </select>
                </label>
                <label>
                  Description
                  <textarea value={description} maxLength={5000} onChange={(event) => setDescription(event.target.value)} rows={4} placeholder="Uses the channel default description unless edited" />
                </label>
                <label>
                  Audience declaration
                  <select value={madeForKids} onChange={(event) => setMadeForKids(event.target.value)} required>
                    <option value="">Choose audience…</option>
                    <option value="true">Made for kids</option>
                    <option value="false">Not made for kids</option>
                  </select>
                </label>
                <label>
                  Tags (comma-separated)
                  <input
                    className="default-caption-input"
                    value={tagsText}
                    maxLength={500}
                    onChange={(event) => setTagsText(event.target.value)}
                    placeholder="Uses channel defaults"
                  />
                </label>
                <label>
                  Category
                  <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                    {YOUTUBE_CATEGORIES.map((category) => (
                      <option key={category.id} value={category.id}>{category.title}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Add to playlist (optional)
                  <select value={playlistId} onChange={(event) => setPlaylistId(event.target.value)} disabled={playlistsLoading}>
                    <option value="">{playlistsLoading ? "Loading playlists…" : "No playlist"}</option>
                    {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.title}</option>)}
                  </select>
                </label>
              </div>
              <p className="muted-copy">Choose the audience accurately. Channel defaults are prefilled and can be changed for this video. Leave the title blank to use the channel’s next numbered title, or the Drive filename if no common name is configured. Playlists are optional.</p>
              {playlistError && <p className="setup-hint" role="status">{playlistError} <a href="/api/youtube/connect">Reconnect YouTube</a></p>}
              {!availableSlots.length && <p className="setup-hint">All configured posting times are taken for this date. Add another time in channel settings.</p>}
              <div className="composer-footer">
                <span className="muted-copy">{video?.name || "Select a video to continue"}</span>
                <button className="primary-button composer-submit" type="submit" disabled={saving || !video || !selectedTime || madeForKids === ""}>
                  {saving ? "Scheduling…" : "Schedule video"}
                </button>
              </div>
            </form>
          )}

          <section className="day-post-list" aria-label="YouTube videos for selected date">
            <div className="day-post-list-heading">
              <h2>Videos for this date</h2>
              <button className="text-button" type="button" onClick={() => refreshAfterChange()} disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
            </div>
            {loading ? <p className="empty-copy">Loading scheduled videos…</p> : posts.length === 0 ? (
              <div className="day-empty-state"><div className="empty-icon" aria-hidden="true">▶</div><h2>No videos scheduled</h2><p>Add a Drive video for this date. Published history appears here.</p></div>
            ) : (
              <div className="day-post-list-items">
                {posts.map((post) => <YouTubePostCard key={post.id} post={post} account={account} playlists={playlists} playlistError={playlistError} onError={setError} onChanged={refreshAfterChange} />)}
              </div>
            )}
          </section>
        </section>
      </div>
    </div>
  );
}

function YouTubePostCard({ post, account, playlists, playlistError, onError, onChanged }) {
  const [title, setTitle] = useState(post.title);
  const [description, setDescription] = useState(post.description ?? account.default_description ?? "");
  const [madeForKids, setMadeForKids] = useState(
    typeof post.made_for_kids === "boolean" ? String(post.made_for_kids) : "",
  );
  const [tagsText, setTagsText] = useState((post.tags || []).join(", "));
  const [categoryId, setCategoryId] = useState(
    post.category_id || DEFAULT_YOUTUBE_CATEGORY_ID,
  );
  const [playlistId, setPlaylistId] = useState(post.playlist_id || "");
  const [saving, setSaving] = useState(false);
  const scheduledAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: account.timezone }).format(new Date(post.scheduled_at));
  const editable = post.status === "queued" || post.status === "failed";
  const currentDescription = post.description ?? account.default_description ?? "";

  useEffect(() => {
    setTitle(post.title);
    setDescription(post.description ?? account.default_description ?? "");
    setMadeForKids(typeof post.made_for_kids === "boolean" ? String(post.made_for_kids) : "");
    setTagsText((post.tags || []).join(", "));
    setCategoryId(post.category_id || DEFAULT_YOUTUBE_CATEGORY_ID);
    setPlaylistId(post.playlist_id || "");
  }, [
    account.default_description,
    post.description,
    post.title,
    post.made_for_kids,
    post.tags,
    post.category_id,
    post.playlist_id,
  ]);

  async function update(changes, message) {
    setSaving(true);
    onError("");
    try {
      const response = await fetch(`/api/youtube/posts/${encodeURIComponent(post.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(changes),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update this video.");
      await onChanged(message);
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Remove “${post.title}” from this YouTube schedule? The source file in Drive will remain untouched.`)) return;
    setSaving(true);
    onError("");
    try {
      const response = await fetch(`/api/youtube/posts/${encodeURIComponent(post.id)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not remove this video.");
      await onChanged("Video removed from the schedule.");
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="day-post-card youtube-post-card">
      <div className="youtube-post-summary">
        <div className="day-post-media-icon" aria-hidden="true">▶</div>
        <div><div className="day-post-title-row"><strong>{post.title}</strong><span className={`status-pill status-${post.status}`}>{post.status}</span></div><p className="day-post-time">{scheduledAt}</p><p className="muted-copy">{post.video_name}</p></div>
      </div>
      {editable ? (
        <>
          {!post.youtube_video_id && (
            <>
              <label className="youtube-post-field">Title<input value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} /></label>
              <label className="youtube-post-field">Description<textarea value={description} maxLength={5000} rows={3} onChange={(event) => setDescription(event.target.value)} /></label>
              <label className="youtube-post-field">
                Audience declaration
                <select value={madeForKids} onChange={(event) => setMadeForKids(event.target.value)}>
                  <option value="">Choose audience before upload…</option>
                  <option value="true">Made for kids</option>
                  <option value="false">Not made for kids</option>
                </select>
              </label>
              <label className="youtube-post-field">
                Tags (comma-separated)
                <input value={tagsText} maxLength={500} onChange={(event) => setTagsText(event.target.value)} />
              </label>
              <label className="youtube-post-field">
                Category
                <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                  {YOUTUBE_CATEGORIES.map((category) => (
                    <option key={category.id} value={category.id}>{category.title}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {!post.youtube_video_id && (
            <label className="youtube-post-field">
              Add to playlist (optional)
              <select value={playlistId} onChange={(event) => setPlaylistId(event.target.value)}>
                <option value="">No playlist</option>
                {post.playlist_id && !playlists.some((playlist) => playlist.id === post.playlist_id) && (
                  <option value={post.playlist_id}>{post.playlist_title || "Current playlist"}</option>
                )}
                {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.title}</option>)}
              </select>
            </label>
          )}
          {playlistError && <p className="setup-hint" role="status">{playlistError} <a href="/api/youtube/connect">Reconnect YouTube</a></p>}
          {post.error_message && <p className="post-error-detail" role="alert">{post.error_message}</p>}
          {post.youtube_video_id && <p className="post-error-detail">YouTube has received this video. Manage or cancel its scheduled release in YouTube Studio; removing it here cannot stop publication.</p>}
          <div className="day-post-actions">
            {!post.youtube_video_id && (title !== post.title ||
              description !== currentDescription ||
              madeForKids !== (typeof post.made_for_kids === "boolean" ? String(post.made_for_kids) : "") ||
              tagsText !== (post.tags || []).join(", ") ||
              categoryId !== (post.category_id || DEFAULT_YOUTUBE_CATEGORY_ID) ||
              playlistId !== (post.playlist_id || "")) && (
              <button
                className="secondary-button"
                type="button"
                onClick={() => {
                  const changes = {
                    title,
                    description: description === (account.default_description || "") ? null : description,
                    tags: parseYouTubeTags(tagsText),
                    categoryId,
                    playlistId: playlistId || null,
                  };
                  if (madeForKids !== "") changes.madeForKids = madeForKids === "true";
                  update(changes, "Video details saved.");
                }}
                disabled={saving}
              >
                Save details
              </button>
            )}
            {post.status === "failed" && <button className="text-button" type="button" onClick={() => update({ status: "queued" }, "Video queued for publishing.")} disabled={saving || typeof post.made_for_kids !== "boolean"}>Retry</button>}
            {!post.youtube_video_id && <button className="text-button remove-post-button" type="button" onClick={remove} disabled={saving}>Remove from schedule</button>}
          </div>
        </>
      ) : (
        <p className="muted-copy">{post.status === "published" ? "Published on YouTube." : "YouTube is uploading or processing this video."}</p>
      )}
    </article>
  );
}
