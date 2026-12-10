"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DashboardHeader } from "./dashboard-navigation";
import DriveMediaPicker from "./drive-media-picker";
import { YOUTUBE_CATEGORIES, parseYouTubeTags } from "../../lib/youtube-metadata";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function blankStory() {
  return { version: 2, title: "", summary: "", targets: [], scenes: [] };
}

function dateKey(value) {
  return value ? String(value).slice(0, 10) : "";
}

function localDateKey(value, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function formatUpdatedAt(value) {
  if (!value) return "Saved in Google Drive";
  return `Updated ${new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value))}`;
}

function formatMonth(month) {
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function shiftMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function toChatGptUrl(story, scene) {
  const prompt = [
    "Help me develop this video story for social media.",
    `Story: ${story.title || "(untitled)"}`,
    `Outline: ${story.summary || "(not written yet)"}`,
    scene ? `Scene: ${scene.title}` : "",
    scene ? `Current scene prompt: ${scene.prompt || "(not written yet)"}` : "",
    "Return a polished, detailed scene prompt and practical visual direction.",
  ].filter(Boolean).join("\n");
  return `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`;
}

function normalizeOpenedStory(value) {
  return {
    version: value.version || 1,
    title: value.title || "",
    summary: value.summary || "",
    targets: value.targets || [],
    scenes: (value.scenes || []).map((scene) => ({
      ...scene,
      id: scene.id || crypto.randomUUID(),
      planningDate: scene.planningDate || "",
      mediaItems: scene.mediaItems || [],
    })),
  };
}

export default function ContentStudio({ email }) {
  const [files, setFiles] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [fileId, setFileId] = useState("");
  const [story, setStory] = useState(blankStory);
  const [savedStory, setSavedStory] = useState(blankStory);
  const [mode, setMode] = useState("calendar");
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [selectedStoryId, setSelectedStoryId] = useState("");
  const [accountFilter, setAccountFilter] = useState(null);
  const [calendarPosts, setCalendarPosts] = useState([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const dirty = useMemo(
    () => JSON.stringify(story) !== JSON.stringify(savedStory),
    [savedStory, story],
  );
  const accountByKey = useMemo(
    () => new Map(accounts.map((account) => [`${account.platform}:${account.id}`, account])),
    [accounts],
  );

  const loadFiles = useCallback(async () => {
    const response = await fetch("/api/content", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load content.");
    setFiles(result.stories || []);
    setAccounts(result.accounts || []);
  }, []);

  const loadCalendar = useCallback(async () => {
    setCalendarLoading(true);
    try {
      const results = await Promise.all(accounts.map(async (account) => {
        const response = await fetch(
          `/api/${account.platform}/accounts/${encodeURIComponent(account.id)}/calendar?month=${month}`,
          { cache: "no-store" },
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Could not load ${account.name}'s calendar.`);
        return (result.posts || []).map((post) => ({
          ...post,
          platform: account.platform,
          accountId: account.id,
          accountName: account.name,
          eventDate: localDateKey(
            post.status === "published" && post.published_at ? post.published_at : post.scheduled_at,
            result.account.timezone,
          ),
          label: post.platform === "youtube" || account.platform === "youtube"
            ? post.title || post.video_name || "YouTube video"
            : post.video_name || "Instagram post",
          kind: "post",
        }));
      }));
      setCalendarPosts(results.flat());
    } catch (calendarError) {
      setError(calendarError.message);
      setCalendarPosts([]);
    } finally {
      setCalendarLoading(false);
    }
  }, [accounts, month]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadFiles()
      .catch((loadError) => { if (active) setError(loadError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadFiles]);

  useEffect(() => {
    if (accounts.length) loadCalendar();
    else setCalendarPosts([]);
  }, [loadCalendar]);

  function confirmDiscard() {
    return !dirty || window.confirm("Discard your unsaved story changes?");
  }

  function startNewStory() {
    if (!confirmDiscard()) return;
    setFileId("");
    setStory(blankStory());
    setSavedStory(blankStory());
    setSelectedStoryId("");
    setError("");
    setNotice("");
    setMode("editor");
  }

  async function openStory(file) {
    if (!confirmDiscard()) return;
    setOpening(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/content/${encodeURIComponent(file.id)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not open this story.");
      const opened = normalizeOpenedStory(result.story);
      const editable = { ...opened, version: 2 };
      setFileId(result.id);
      setStory(editable);
      setSavedStory(opened);
      setSelectedStoryId(result.id);
      setMode("editor");
    } catch (openError) {
      setError(openError.message);
    } finally {
      setOpening(false);
    }
  }

  async function saveStory(event) {
    event.preventDefault();
    if (!story.title.trim()) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        fileId ? `/api/content/${encodeURIComponent(fileId)}` : "/api/content",
        {
          method: fileId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(story),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save this story.");
      const saved = normalizeOpenedStory(result.story);
      setFileId(result.file.id);
      setStory(saved);
      setSavedStory(saved);
      setSelectedStoryId(result.file.id);
      setFiles((current) => [
        {
          ...result.file,
          milestones: saved.scenes.map((scene) => ({
            title: scene.title,
            planningDate: scene.planningDate,
            promptReadyAt: scene.promptReadyAt,
            generatedAt: scene.generatedAt,
          })),
        },
        ...current.filter((file) => file.id !== result.file.id),
      ]);
      setNotice("Story saved to your Google Drive.");
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteStory() {
    if (!fileId || !window.confirm(`Permanently delete "${story.title}" from your Google Drive?`)) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/content/${encodeURIComponent(fileId)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not delete this story.");
      setFiles((current) => current.filter((file) => file.id !== fileId));
      setFileId("");
      setStory(blankStory());
      setSavedStory(blankStory());
      setSelectedStoryId("");
      setMode("calendar");
      setNotice("Story deleted from your Google Drive.");
    } catch (deleteError) {
      setError(deleteError.message);
    } finally {
      setSaving(false);
    }
  }

  function updateScene(index, changes) {
    setStory((current) => ({
      ...current,
      scenes: current.scenes.map((scene, sceneIndex) =>
        sceneIndex === index ? { ...scene, ...changes } : scene,
      ),
    }));
  }

  function addScene() {
    setStory((current) => ({
      ...current,
      scenes: [
        ...current.scenes,
        {
          id: crypto.randomUUID(),
          title: `Scene ${current.scenes.length + 1}`,
          prompt: "",
          planningDate: "",
          mediaItems: [],
          youtubeTitleOverrides: {},
        },
      ],
    }));
  }

  function removeScene(index) {
    setStory((current) => ({
      ...current,
      scenes: current.scenes.filter((_scene, sceneIndex) => sceneIndex !== index),
    }));
  }

  function toggleTarget(account, checked) {
    setStory((current) => {
      const key = `${account.platform}:${account.id}`;
      const existing = current.targets.find((target) => `${target.platform}:${target.accountId}` === key);
      if (!checked) {
        return {
          ...current,
          targets: current.targets.filter((target) => `${target.platform}:${target.accountId}` !== key),
          scenes: account.platform === "youtube"
            ? current.scenes.map((scene) => {
                const overrides = { ...(scene.youtubeTitleOverrides || {}) };
                delete overrides[account.id];
                return { ...scene, youtubeTitleOverrides: overrides };
              })
            : current.scenes,
        };
      }
      if (existing) return current;
      const target = account.platform === "instagram"
        ? { platform: "instagram", accountId: account.id, caption: account.default_caption || "" }
        : {
            platform: "youtube",
            accountId: account.id,
            descriptionOverride: account.default_description || "",
            madeForKids: account.default_made_for_kids ?? null,
            tags: account.default_tags || [],
            categoryId: account.default_category_id || "22",
            playlistId: null,
          };
      return { ...current, targets: [...current.targets, target] };
    });
  }

  function updateTarget(account, changes) {
    const key = `${account.platform}:${account.id}`;
    setStory((current) => ({
      ...current,
      targets: current.targets.map((target) =>
        `${target.platform}:${target.accountId}` === key ? { ...target, ...changes } : target,
      ),
    }));
  }

  async function scheduleScene(account, scene, publishDetails) {
    const { date, time, mediaItems, target } = publishDetails;
    if (!date || !time || !mediaItems.length) {
      setError("Choose a publish date, posting time, and Drive media before scheduling.");
      return;
    }
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const endpoint = `/api/${account.platform}/accounts/${encodeURIComponent(account.id)}/calendar`;
      const body = account.platform === "instagram"
        ? {
            date,
            time,
            media: mediaItems.map(({ driveFileId }) => ({ driveFileId })),
            captionOverride: target.caption,
            contentStoryFileId: fileId,
            contentSceneId: scene.id,
          }
        : {
            date,
            time,
            driveFileId: mediaItems[0].driveFileId,
            title: scene.youtubeTitleOverrides?.[account.id] || "",
            descriptionOverride: target.descriptionOverride || null,
            madeForKids: target.madeForKids,
            tags: target.tags || [],
            categoryId: target.categoryId || "22",
            playlistId: target.playlistId || null,
            contentStoryFileId: fileId,
            contentSceneId: scene.id,
          };
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Could not schedule this ${account.platform} post.`);
      setNotice(`Scene scheduled for ${account.name}.`);
      await loadCalendar();
    } catch (scheduleError) {
      setError(scheduleError.message);
    } finally {
      setSaving(false);
    }
  }

  const events = useMemo(() => {
    const storyFiles = selectedStoryId
      ? files.filter((file) => file.id === selectedStoryId)
      : files;
    const milestones = [];
    for (const file of storyFiles) {
      for (const scene of file.milestones || []) {
        const milestonesForScene = [
          [scene.planningDate, "Planning", "planned"],
          [scene.promptReadyAt, "Prompt ready", "ready"],
          [scene.generatedAt, "Video ready", "generated"],
        ];
        for (const [date, label, stage] of milestonesForScene) {
          const key = dateKey(date);
          if (key.startsWith(month)) {
            milestones.push({
              kind: "milestone",
              eventDate: key,
              label: `${file.name.replace(/\.json$/i, "")} · ${scene.title}`,
              stage,
              detail: label,
              fileId: file.id,
            });
          }
        }
      }
    }
    const filteredPosts = calendarPosts.filter((post) => {
      const matchesAccount = accountFilter === null || accountFilter.includes(`${post.platform}:${post.accountId}`);
      const matchesStory = !selectedStoryId || post.content_story_file_id === selectedStoryId;
      return matchesAccount && matchesStory;
    });
    return [...milestones, ...filteredPosts].reduce((map, event) => {
      (map[event.eventDate] ||= []).push(event);
      return map;
    }, {});
  }, [accountFilter, calendarPosts, files, month, selectedStoryId]);

  const calendarDays = useMemo(() => {
    const first = new Date(`${month}-01T00:00:00Z`);
    const leading = (first.getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    return [
      ...Array.from({ length: leading }, () => null),
      ...Array.from({ length: count }, (_unused, index) => {
        const day = String(index + 1).padStart(2, "0");
        return `${month}-${day}`;
      }),
    ];
  }, [month]);

  function renderAccountSettings(account) {
    const target = story.targets.find((item) =>
      item.platform === account.platform && item.accountId === account.id,
    );
    if (!target) return null;
    return (
      <div className="content-target-settings" key={`${account.platform}:${account.id}`}>
        <strong>{account.platform === "instagram" ? "Instagram" : "YouTube"} · {account.name}</strong>
        {account.platform === "instagram" ? (
          <label className="content-field">
            Caption
            <textarea
              value={target.caption}
              maxLength={2200}
              rows={3}
              onChange={(event) => updateTarget(account, { caption: event.target.value })}
              placeholder="Caption used when scheduling this story to this account"
            />
          </label>
        ) : (
          <YouTubeTargetSettings
            account={account}
            target={target}
            onChange={(changes) => updateTarget(account, changes)}
          />
        )}
      </div>
    );
  }

  return (
    <main className="dashboard-page content-studio-page">
      <DashboardHeader email={email} onError={setError} />
      <section className="workspace-heading content-workspace-heading">
        <div>
          <a className="content-back-link" href="/dashboard">← Back to dashboard</a>
          <p className="eyebrow">YOUR CREATIVE WORKSPACE</p>
          <h1>Content studio</h1>
          <p className="intro">Plan scenes, prompts, and publishing dates in one calendar. Stories are saved in Google Drive.</p>
        </div>
        <div className="content-page-actions">
          {mode === "editor" ? (
            <button
              className="secondary-button"
              type="button"
              onClick={() => { if (confirmDiscard()) setMode("calendar"); }}
            >
              Back to calendar
            </button>
          ) : (
            <button className="primary-button content-new-button" type="button" onClick={startNewStory}>+ Create story</button>
          )}
          <a className="secondary-button content-drive-link" href="/api/drive/connect">Connect / reconnect Drive</a>
        </div>
      </section>

      {error && <p className="error-message dashboard-message" role="alert">{error}</p>}
      {notice && <p className="success-message dashboard-message" role="status">{notice}</p>}

      {mode === "calendar" ? (
        <section className="content-calendar-panel" aria-label="Story and publishing calendar">
          <div className="content-calendar-toolbar">
            <div>
              <h2>Planning calendar</h2>
              <p>Scene planning, prompt-ready and video-ready milestones, plus scheduled posts.</p>
            </div>
            <div className="content-calendar-controls">
              <button className="secondary-button" type="button" aria-label="Previous month" onClick={() => setMonth((value) => shiftMonth(value, -1))}>‹</button>
              <strong>{formatMonth(month)}</strong>
              <button className="secondary-button" type="button" aria-label="Next month" onClick={() => setMonth((value) => shiftMonth(value, 1))}>›</button>
              <select aria-label="Filter by story" value={selectedStoryId} onChange={(event) => setSelectedStoryId(event.target.value)}>
                <option value="">All stories</option>
                {files.map((file) => <option key={file.id} value={file.id}>{file.name.replace(/\.json$/i, "")}</option>)}
              </select>
            </div>
          </div>
          <div className="content-calendar-filters">
            <span>Accounts:</span>
            {accounts.map((account) => {
              const key = `${account.platform}:${account.id}`;
              return (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={accountFilter === null || accountFilter.includes(key)}
                    onChange={(event) => setAccountFilter((current) => {
                      const allKeys = accounts.map((item) => `${item.platform}:${item.id}`);
                      const selected = current === null ? allKeys : current;
                      const next = event.target.checked
                        ? [...new Set([...selected, key])]
                        : selected.filter((item) => item !== key);
                      return next.length === allKeys.length ? null : next;
                    })}
                  />
                  {account.name}
                </label>
              );
            })}
            {!accounts.length && <span>No connected accounts yet.</span>}
          </div>
          <div className="content-calendar-legend" aria-label="Calendar legend">
            <span><i className="planned" /> Scene planning</span>
            <span><i className="ready" /> Prompt ready</span>
            <span><i className="generated" /> Video ready</span>
            <span><i className="post" /> Scheduled post</span>
          </div>
          {calendarLoading && <p className="empty-copy">Loading calendar events…</p>}
          <div className="content-calendar-grid">
            {WEEKDAYS.map((day) => <div className="content-calendar-weekday" key={day}>{day}</div>)}
            {calendarDays.map((day, index) => (
              <div className={`content-calendar-day${day ? "" : " is-empty"}`} key={day || `blank-${index}`}>
                {day && (
                  <>
                    <span className="content-calendar-date">{Number(day.slice(-2))}</span>
                    <div className="content-calendar-events">
                      {(events[day] || []).slice(0, 4).map((event, eventIndex) => (
                        <button
                          className={`content-calendar-event ${event.kind === "post" ? "post" : event.stage}`}
                          key={`${event.kind}-${event.id || eventIndex}`}
                          type="button"
                          title={`${event.detail || event.accountName}: ${event.label}`}
                          onClick={() => {
                            if (event.kind === "milestone") {
                              const file = files.find((item) => item.id === event.fileId);
                              if (file) openStory(file);
                            }
                          }}
                        >
                          <span>{event.kind === "post" ? event.accountName : event.detail}</span>
                          <strong>{event.label}</strong>
                        </button>
                      ))}
                      {(events[day] || []).length > 4 && <small>+{events[day].length - 4} more</small>}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="content-calendar-story-list">
            <h3>Your stories</h3>
            {loading ? <p className="empty-copy">Loading Drive files…</p> : files.length === 0 ? (
              <p className="empty-copy">No stories yet. Create one to add scene milestones to the calendar.</p>
            ) : (
              <div className="content-story-items">
                {files.map((file) => (
                  <button className="content-story-item" key={file.id} type="button" onClick={() => openStory(file)} disabled={opening || saving}>
                    <strong>{file.name.replace(/\.json$/i, "")}</strong>
                    <span>{file.summary || "No description yet"}</span>
                    <small>{formatUpdatedAt(file.modifiedTime)}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        <form className="content-story-editor" onSubmit={saveStory}>
          <div className="content-editor-heading">
            <div>
              <p className="eyebrow">{fileId ? "DRIVE DOCUMENT" : "NEW DOCUMENT"}</p>
              <h2>{fileId ? `Edit ${story.title || "story"}` : "Create a story"}</h2>
            </div>
            <div className="content-editor-actions">
              {fileId && <button className="text-button remove-post-button" type="button" onClick={deleteStory} disabled={saving}>Delete</button>}
              <button className="primary-button content-save-button" type="submit" disabled={saving || !story.title.trim() || !dirty}>
                {saving ? "Saving…" : "Save to Drive"}
              </button>
            </div>
          </div>
          <label className="content-field">
            Story name
            <input value={story.title} maxLength={160} onChange={(event) => setStory((current) => ({ ...current, title: event.target.value }))} placeholder="Give your story a name" required />
          </label>
          <label className="content-field">
            Story outline
            <textarea value={story.summary} maxLength={10000} rows={4} onChange={(event) => setStory((current) => ({ ...current, summary: event.target.value }))} placeholder="What happens in this story? Add the key idea, setting, or narrative." />
          </label>
          <div className="content-chatgpt-actions">
            <a className="secondary-button" href={toChatGptUrl(story)} target="_blank" rel="noreferrer">Open ChatGPT with story prompt ↗</a>
            <span>Opens a new tab with your story outline prefilled.</span>
          </div>

          <section className="content-targets-section">
            <div className="content-scenes-heading">
              <div><h3>Target accounts</h3><p>Selecting an account does not schedule anything. Scheduling is a separate action on each scene.</p></div>
            </div>
            {!accounts.length ? <p className="empty-copy">Connect an Instagram account or YouTube channel to set targets.</p> : (
              <div className="content-target-account-list">
                {accounts.map((account) => {
                  const key = `${account.platform}:${account.id}`;
                  const checked = story.targets.some((target) => `${target.platform}:${target.accountId}` === key);
                  return (
                    <label className="content-target-account" key={key}>
                      <input type="checkbox" checked={checked} onChange={(event) => toggleTarget(account, event.target.checked)} />
                      <span>{account.platform === "instagram" ? "Instagram" : "YouTube"}</span>
                      <strong>{account.name}</strong>
                    </label>
                  );
                })}
              </div>
            )}
            {story.targets
              .filter((target) => !accountByKey.has(`${target.platform}:${target.accountId}`))
              .map((target) => (
                <p className="content-schedule-hint" key={`${target.platform}:${target.accountId}`}>
                  Disconnected {target.platform} account · {target.accountId}
                  <button className="text-button" type="button" onClick={() => toggleTarget(target, false)}>Remove target</button>
                </p>
              ))}
            {accounts.map(renderAccountSettings)}
          </section>

          <div className="content-scenes-heading">
            <div><h3>Scenes and prompts</h3><p>Scene planning dates are milestones, not publishing dates. A saved non-empty prompt is marked ready automatically.</p></div>
            <button className="secondary-button content-add-scene" type="button" onClick={addScene} disabled={story.scenes.length >= 40}>+ Add scene</button>
          </div>
          {story.scenes.length === 0 ? (
            <div className="content-no-scenes">No scenes yet. Add one to start outlining the story.</div>
          ) : (
            <div className="content-scene-list">
              {story.scenes.map((scene, index) => (
                <section className="content-scene-card" key={scene.id}>
                  <div className="content-scene-card-heading">
                    <span>SCENE {String(index + 1).padStart(2, "0")} · {scene.prompt.trim() ? "PROMPT READY" : "PROMPT NEEDED"}</span>
                    <button className="text-button remove-post-button" type="button" onClick={() => removeScene(index)} disabled={saving}>Remove</button>
                  </div>
                  <label className="content-field">
                    Scene name
                    <input value={scene.title} maxLength={160} onChange={(event) => updateScene(index, { title: event.target.value })} required />
                  </label>
                  <label className="content-field">
                    Scene planning date
                    <input type="date" value={scene.planningDate || ""} onChange={(event) => updateScene(index, { planningDate: event.target.value })} />
                  </label>
                  <label className="content-field">
                    Prompt and notes
                    <textarea value={scene.prompt} maxLength={10000} rows={5} onChange={(event) => updateScene(index, { prompt: event.target.value })} placeholder="Write the scene prompt, visual details, dialogue, or instructions." />
                  </label>
                  <div className="content-chatgpt-actions">
                    <a className="secondary-button" href={toChatGptUrl(story, scene)} target="_blank" rel="noreferrer">Open ChatGPT for this scene ↗</a>
                    <span>{scene.mediaItems?.length || 0} attached Drive file(s){scene.generatedAt ? " · video generated" : ""}</span>
                  </div>
                  <DriveMediaPicker
                    onSelected={(items) => {
                      if (items.length > 10) {
                        setError("A scene can have up to 10 Drive media files.");
                        return;
                      }
                      updateScene(index, { mediaItems: items });
                    }}
                    disabled={saving}
                    multiple
                  />
                  {!!scene.mediaItems?.length && (
                    <ul className="content-attached-media">
                      {scene.mediaItems.map((media) => <li key={media.driveFileId}>{media.name} <span>({media.mimeType.startsWith("video/") ? "video" : "image"})</span></li>)}
                    </ul>
                  )}
                  {story.targets.filter((target) => target.platform === "youtube").map((target) => {
                    const account = accountByKey.get(`youtube:${target.accountId}`);
                    if (!account) return null;
                    return (
                      <label className="content-field" key={target.accountId}>
                        YouTube title override for {account.name} (optional)
                        <input
                          value={scene.youtubeTitleOverrides?.[account.id] || ""}
                          maxLength={100}
                          onChange={(event) => updateScene(index, {
                            youtubeTitleOverrides: {
                              ...(scene.youtubeTitleOverrides || {}),
                              [account.id]: event.target.value,
                            },
                          })}
                          placeholder={account.default_video_title_prefix
                            ? `${account.default_video_title_prefix} ${account.next_video_title_number || 1}`
                            : "Automatic title from the channel or video filename"}
                        />
                      </label>
                    );
                  })}
                  {fileId && !dirty && story.targets.length > 0 && (
                    <div className="content-scene-scheduling">
                      <h4>Schedule this scene</h4>
                      {story.targets.map((target) => {
                        const account = accountByKey.get(`${target.platform}:${target.accountId}`);
                        return account ? (
                          <SceneScheduleControl
                            key={`${account.platform}:${account.id}`}
                            account={account}
                            scene={scene}
                            saving={saving}
                            onSchedule={(details) => scheduleScene(account, scene, { ...details, target })}
                          />
                        ) : null;
                      })}
                    </div>
                  )}
                  {(!fileId || dirty) && story.targets.length > 0 && <p className="content-schedule-hint">Save your story changes before scheduling this scene.</p>}
                </section>
              ))}
            </div>
          )}
          <p className="content-storage-note">Stored as a JSON text file in the “Algomedia Content” folder in Google Drive. Scheduling creates a separate post and does not change the scene planning date.</p>
        </form>
      )}
    </main>
  );
}

function SceneScheduleControl({ account, scene, saving, onSchedule }) {
  const [publishDate, setPublishDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [publishTime, setPublishTime] = useState((account.schedule_times || [])[0]?.slice(0, 5) || "");
  const sceneMediaItems = scene.mediaItems || [];
  const videoItems = sceneMediaItems.filter((item) => item.mimeType.startsWith("video/"));
  const [selectedVideoId, setSelectedVideoId] = useState(videoItems[0]?.driveFileId || "");
  const activeVideoId = videoItems.some((item) => item.driveFileId === selectedVideoId)
    ? selectedVideoId
    : videoItems[0]?.driveFileId || "";
  const mediaItems = account.platform === "youtube"
    ? videoItems.filter((item) => item.driveFileId === activeVideoId)
    : sceneMediaItems;
  const timeOptions = (account.schedule_times || []).map((time) => time.slice(0, 5));

  return (
    <details className="content-schedule-account">
      <summary>{account.platform === "instagram" ? "Instagram" : "YouTube"} · {account.name}</summary>
      <div className="content-schedule-form">
        <label className="content-field">
          Publish date
          <input type="date" value={publishDate} onChange={(event) => setPublishDate(event.target.value)} />
        </label>
        <label className="content-field">
          Posting time ({account.timezone})
          <select value={publishTime} onChange={(event) => setPublishTime(event.target.value)} required>
            <option value="">Choose a configured time</option>
            {timeOptions.map((time) => <option key={time} value={time}>{time}</option>)}
          </select>
        </label>
        {account.platform === "youtube" && videoItems.length > 1 && (
          <label className="content-field">
            Video
            <select value={activeVideoId} onChange={(event) => setSelectedVideoId(event.target.value)}>
              {videoItems.map((item) => <option key={item.driveFileId} value={item.driveFileId}>{item.name}</option>)}
            </select>
          </label>
        )}
        {mediaItems.length > 0
          ? <p className="content-schedule-hint">Attached: {mediaItems.map((item) => item.name).join(", ")}</p>
          : <p className="content-schedule-hint">Attach media to this scene before scheduling it on {account.platform}.</p>}
        <button
          className="primary-button content-save-button"
          type="button"
          disabled={saving || !timeOptions.length || !mediaItems.length}
          onClick={() => onSchedule({ date: publishDate, time: publishTime, mediaItems })}
        >
          {saving ? "Scheduling…" : `Schedule on ${account.platform === "instagram" ? "Instagram" : "YouTube"}`}
        </button>
      </div>
    </details>
  );
}

function YouTubeTargetSettings({ account, target, onChange }) {
  const [playlists, setPlaylists] = useState([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(true);
  const [playlistError, setPlaylistError] = useState("");
  const [tagsText, setTagsText] = useState((target.tags || []).join(", "));

  useEffect(() => {
    let active = true;
    fetch(`/api/youtube/accounts/${encodeURIComponent(account.id)}/playlists`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load playlists.");
        if (active) setPlaylists(result.playlists || []);
      })
      .catch((error) => { if (active) setPlaylistError(error.message); })
      .finally(() => { if (active) setPlaylistsLoading(false); });
    return () => { active = false; };
  }, [account.id]);

  useEffect(() => {
    setTagsText((target.tags || []).join(", "));
  }, [target.tags]);

  return (
    <>
      <label className="content-field">
        Description
        <textarea
          value={target.descriptionOverride || ""}
          maxLength={5000}
          rows={3}
          onChange={(event) => onChange({ descriptionOverride: event.target.value })}
          placeholder="YouTube description"
        />
      </label>
      <div className="content-target-fields">
        <label className="content-field">
          Audience
          <select
            value={typeof target.madeForKids === "boolean" ? String(target.madeForKids) : ""}
            onChange={(event) => onChange({
              madeForKids: event.target.value === "" ? null : event.target.value === "true",
            })}
          >
            <option value="">Choose audience</option>
            <option value="false">Not made for kids</option>
            <option value="true">Made for kids</option>
          </select>
        </label>
        <label className="content-field">
          Category
          <select value={target.categoryId || "22"} onChange={(event) => onChange({ categoryId: event.target.value })}>
            {YOUTUBE_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.title}</option>)}
          </select>
        </label>
      </div>
      <label className="content-field">
        Tags (comma-separated)
        <input
          value={tagsText}
          onChange={(event) => setTagsText(event.target.value)}
          onBlur={() => onChange({ tags: parseYouTubeTags(tagsText) })}
          placeholder="Optional YouTube tags"
        />
      </label>
      <label className="content-field">
        Add to playlist (optional)
        <select
          value={target.playlistId || ""}
          onChange={(event) => onChange({ playlistId: event.target.value || null })}
          disabled={playlistsLoading}
        >
          <option value="">{playlistsLoading ? "Loading playlists…" : "No playlist"}</option>
          {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.title}</option>)}
        </select>
      </label>
      {playlistError && <p className="content-schedule-hint" role="status">{playlistError}</p>}
    </>
  );
}
