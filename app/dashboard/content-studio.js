"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DashboardHeader } from "./dashboard-navigation";

function blankStory() {
  return { title: "", summary: "", scenes: [] };
}

function formatUpdatedAt(value) {
  if (!value) return "Saved in Google Drive";
  return `Updated ${new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value))}`;
}

export default function ContentStudio({ email }) {
  const [files, setFiles] = useState([]);
  const [fileId, setFileId] = useState("");
  const [story, setStory] = useState(blankStory);
  const [savedStory, setSavedStory] = useState(blankStory);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const dirty = useMemo(
    () => JSON.stringify(story) !== JSON.stringify(savedStory),
    [savedStory, story],
  );

  const loadFiles = useCallback(async () => {
    const response = await fetch("/api/content", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load content.");
    setFiles(result.stories || []);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadFiles()
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [loadFiles]);

  function confirmDiscard() {
    return !dirty || window.confirm("Discard your unsaved story changes?");
  }

  function startNewStory() {
    if (!confirmDiscard()) return;
    setFileId("");
    setStory(blankStory());
    setSavedStory(blankStory());
    setError("");
    setNotice("");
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
      const opened = {
        title: result.story.title,
        summary: result.story.summary,
        scenes: result.story.scenes,
      };
      setFileId(result.id);
      setStory(opened);
      setSavedStory(opened);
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
      const saved = {
        title: result.story.title,
        summary: result.story.summary,
        scenes: result.story.scenes,
      };
      setFileId(result.file.id);
      setStory(saved);
      setSavedStory(saved);
      setFiles((current) => [
        result.file,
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
    if (!fileId || !window.confirm(`Permanently delete “${story.title}” from your Google Drive?`)) return;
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
        { title: `Scene ${current.scenes.length + 1}`, prompt: "" },
      ],
    }));
  }

  function removeScene(index) {
    setStory((current) => ({
      ...current,
      scenes: current.scenes.filter((_scene, sceneIndex) => sceneIndex !== index),
    }));
  }

  return (
    <main className="dashboard-page content-studio-page">
      <DashboardHeader email={email} onError={setError} />
      <section className="workspace-heading content-workspace-heading">
        <div>
          <a className="content-back-link" href="/dashboard">← Back to dashboard</a>
          <p className="eyebrow">YOUR CREATIVE WORKSPACE</p>
          <h1>Content studio</h1>
          <p className="intro">Organize stories, scenes, and prompts. Your documents are saved in your Google Drive.</p>
        </div>
        <a className="secondary-button content-drive-link" href="/api/drive/connect">
          Connect / reconnect Drive
        </a>
      </section>

      {error && <p className="error-message dashboard-message" role="alert">{error}</p>}
      {notice && <p className="success-message dashboard-message" role="status">{notice}</p>}

      <section className="content-studio-layout" aria-label="Content studio">
        <aside className="content-story-list">
          <div className="content-list-heading">
            <div>
              <h2>Stories</h2>
              <p>{files.length} saved in Drive</p>
            </div>
            <button className="primary-button content-new-button" type="button" onClick={startNewStory}>
              + New
            </button>
          </div>
          {loading ? <p className="empty-copy">Loading your Drive files…</p> : files.length === 0 ? (
            <div className="content-list-empty">
              <span aria-hidden="true">✦</span>
              <p>Your stories will appear here.</p>
            </div>
          ) : (
            <div className="content-story-items">
              {files.map((file) => (
                <button
                  className={`content-story-item${file.id === fileId ? " is-active" : ""}`}
                  key={file.id}
                  type="button"
                  onClick={() => openStory(file)}
                  disabled={opening || saving}
                >
                  <strong>{file.name.replace(/\.json$/i, "")}</strong>
                  <span>{file.summary || "No description yet"}</span>
                  <small>{formatUpdatedAt(file.modifiedTime)}</small>
                </button>
              ))}
            </div>
          )}
        </aside>

        <form className="content-story-editor" onSubmit={saveStory}>
          <div className="content-editor-heading">
            <div>
              <p className="eyebrow">{fileId ? "DRIVE DOCUMENT" : "NEW DOCUMENT"}</p>
              <h2>{fileId ? "Edit story" : "Create a story"}</h2>
            </div>
            <div className="content-editor-actions">
              {fileId && (
                <button className="text-button remove-post-button" type="button" onClick={deleteStory} disabled={saving}>
                  Delete
                </button>
              )}
              <button className="primary-button content-save-button" type="submit" disabled={saving || !story.title.trim() || !dirty}>
                {saving ? "Saving…" : "Save to Drive"}
              </button>
            </div>
          </div>

          <label className="content-field">
            Story name
            <input
              value={story.title}
              maxLength={160}
              onChange={(event) => setStory((current) => ({ ...current, title: event.target.value }))}
              placeholder="Give your story a name"
              required
            />
          </label>
          <label className="content-field">
            Story outline
            <textarea
              value={story.summary}
              maxLength={10000}
              rows={4}
              onChange={(event) => setStory((current) => ({ ...current, summary: event.target.value }))}
              placeholder="What happens in this story? Add the key idea, setting, or narrative."
            />
          </label>

          <div className="content-scenes-heading">
            <div>
              <h3>Scenes and prompts</h3>
              <p>Add a scene and write its prompt or production notes.</p>
            </div>
            <button className="secondary-button content-add-scene" type="button" onClick={addScene} disabled={story.scenes.length >= 40}>
              + Add scene
            </button>
          </div>
          {story.scenes.length === 0 ? (
            <div className="content-no-scenes">No scenes yet. Add one to start outlining the story.</div>
          ) : (
            <div className="content-scene-list">
              {story.scenes.map((scene, index) => (
                <section className="content-scene-card" key={index}>
                  <div className="content-scene-card-heading">
                    <span>SCENE {String(index + 1).padStart(2, "0")}</span>
                    <button className="text-button remove-post-button" type="button" onClick={() => removeScene(index)} disabled={saving}>
                      Remove
                    </button>
                  </div>
                  <label className="content-field">
                    Scene name
                    <input
                      value={scene.title}
                      maxLength={160}
                      onChange={(event) => updateScene(index, { title: event.target.value })}
                      required
                    />
                  </label>
                  <label className="content-field">
                    Prompt and notes
                    <textarea
                      value={scene.prompt}
                      maxLength={10000}
                      rows={5}
                      onChange={(event) => updateScene(index, { prompt: event.target.value })}
                      placeholder="Write the scene prompt, visual details, dialogue, or instructions."
                    />
                  </label>
                </section>
              ))}
            </div>
          )}
          <p className="content-storage-note">Stored as a readable JSON text file in the “Algomedia Content” folder in your Google Drive. Stories are not stored in the app database.</p>
        </form>
      </section>
    </main>
  );
}
