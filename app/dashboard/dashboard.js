"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../lib/supabase/client";
import DrivePicker from "./drive-picker";

const OAUTH_ERRORS = {
  "meta-config": "Add the Meta App ID, App Secret, and Instagram Login Configuration ID to the server environment.",
  "meta-state": "Instagram authorization expired. Please connect the account again.",
  "meta-oauth": "Instagram authorization was cancelled or failed.",
  "meta-token": "Meta could not issue an access token. Check the Unified Login app settings.",
  "meta-storage-config": "Instagram token storage is not configured. Add a valid TOKEN_ENCRYPTION_KEY to the server environment and reconnect.",
  "meta-business-lookup": "Meta authorized the login, but Algomedia could not read its business details. Check Vercel function logs and the app's permissions.",
  "meta-business": "Meta did not return the business portfolio. Reconnect and select a business portfolio.",
  "meta-account-lookup": "Meta authorized the login, but Algomedia could not retrieve assigned Instagram accounts. Check Vercel function logs and the app's permissions.",
  "meta-no-instagram": "No Instagram professional account was shared. Select an Instagram account in Meta's login flow.",
  "meta-storage": "Instagram was authorized, but Algomedia could not save the account. Check Vercel function logs and Supabase configuration.",
  "meta-profile": "Could not read the Instagram professional account profile.",
  "google-config": "Set NEXT_PUBLIC_GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel Project Settings > Environment Variables, then redeploy.",
  "google-state": "Google Drive authorization expired. Please connect Drive again.",
  "google-oauth": "Google Drive authorization was cancelled or failed.",
  "google-token": "Google could not issue a Drive access token.",
  "google-refresh-token": "Google did not provide offline access. Reconnect Drive and approve access.",
};

export default function Dashboard({ email }) {
  const router = useRouter();
  const [accounts, setAccounts] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [posts, setPosts] = useState([]);
  const [driveStatus, setDriveStatus] = useState({ connected: false });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === selectedId) || null,
    [accounts, selectedId],
  );

  const loadAccounts = useCallback(async () => {
    const supabase = createClient();
    const [{ data: accountData, error: accountError }, { data: postData, error: postError }] =
      await Promise.all([
        supabase
          .from("instagram_accounts")
          .select("*")
          .order("username", { ascending: true }),
        supabase.from("scheduled_posts").select("account_id,status"),
      ]);

    if (accountError) throw accountError;
    if (postError) throw postError;

    const counts = new Map();
    for (const post of postData || []) {
      const current = counts.get(post.account_id) || { queued: 0, published: 0, failed: 0 };
      if (post.status === "queued" || post.status === "processing") current.queued += 1;
      if (post.status === "published") current.published += 1;
      if (post.status === "failed") current.failed += 1;
      counts.set(post.account_id, current);
    }

    const withCounts = (accountData || []).map((account) => ({
      ...account,
      counts: counts.get(account.id) || { queued: 0, published: 0, failed: 0 },
    }));
    setAccounts(withCounts);
    setSelectedId((current) =>
      withCounts.some((account) => account.id === current)
        ? current
        : withCounts[0]?.id || "",
    );
  }, []);

  const loadPosts = useCallback(async (accountId) => {
    if (!accountId) {
      setPosts([]);
      return;
    }
    const { data, error: postsError } = await createClient()
      .from("scheduled_posts")
      .select("id,video_name,caption,scheduled_at,status,error_message,published_at,created_at")
      .eq("account_id", accountId)
      .order("scheduled_at", { ascending: true });
    if (postsError) throw postsError;
    setPosts(data || []);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const queryError = new URLSearchParams(window.location.search).get("error");
        if (queryError && OAUTH_ERRORS[queryError]) setError(OAUTH_ERRORS[queryError]);

        const [statusResponse] = await Promise.all([
          fetch("/api/drive/status", { cache: "no-store" }),
          loadAccounts(),
        ]);
        if (!statusResponse.ok) {
          throw new Error("Could not check Google Drive connection status.");
        }
        const status = await statusResponse.json();
        if (active) setDriveStatus(status);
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
  }, [loadAccounts]);

  useEffect(() => {
    let active = true;
    loadPosts(selectedId).catch((loadError) => {
      if (active) setError(loadError.message);
    });
    return () => {
      active = false;
    };
  }, [selectedId, loadPosts]);

  async function handleSignOut() {
    setError("");
    setBusy(true);
    try {
      const { error: signOutError } = await createClient().auth.signOut();
      if (signOutError) throw signOutError;
      router.replace("/");
      router.refresh();
    } catch (signOutError) {
      setError(signOutError.message);
    } finally {
      setBusy(false);
    }
  }

  async function refreshDashboard(accountId) {
    await Promise.all([loadAccounts(), loadPosts(accountId)]);
  }

  async function removeAccount(account) {
    if (!window.confirm(`Disconnect @${account.username} and remove its queue/history?`)) {
      return;
    }

    setError("");
    setBusy(true);
    try {
      const response = await fetch(
        `/api/instagram/accounts/${encodeURIComponent(account.id)}`,
        { method: "DELETE" },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not disconnect account.");
      await loadAccounts();
      setNotice(`@${account.username} was disconnected.`);
    } catch (removeError) {
      setError(removeError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <a className="dashboard-brand" href="/dashboard">
          <span className="brand-mark" aria-hidden="true">A</span>
          <span>ALGOMEDIA</span>
        </a>
        <div className="account-controls">
          <span className="account-email">{email}</span>
          <button
            className="sign-out-button"
            type="button"
            onClick={handleSignOut}
            disabled={busy}
          >
            {busy ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </header>

      <section className="workspace-heading">
        <div>
          <p className="eyebrow">PUBLISHING WORKSPACE</p>
          <h1>Instagram accounts</h1>
          <p className="intro">
            Connect accounts, assign each its own Drive folder, and track its posting queue.
          </p>
        </div>
        <div className="workspace-actions">
          <a className="secondary-button" href="/api/drive/connect">
            {driveStatus.connected ? "Reconnect Google Drive" : "Connect Google Drive"}
          </a>
          <a className="primary-button connect-instagram" href="/api/meta/connect">
            + Connect Instagram
          </a>
        </div>
      </section>

      {error && <p className="error-message dashboard-message" role="alert">{error}</p>}
      {notice && <p className="success-message dashboard-message" role="status">{notice}</p>}
      {driveStatus.connected && (
        <p className="connection-status" role="status">
          Google Drive connected{driveStatus.email ? ` as ${driveStatus.email}` : ""}.
        </p>
      )}

      <div className="account-workspace">
        <aside className="account-list" aria-label="Connected Instagram accounts">
          <div className="account-list-heading">
            <h2>Accounts</h2>
            <span>{accounts.length}</span>
          </div>
          {loading && <p className="empty-copy">Loading accounts...</p>}
          {!loading && accounts.length === 0 && (
            <p className="empty-copy">
              No accounts connected yet. Connect a professional Instagram account to start.
            </p>
          )}
          {accounts.map((account) => (
            <button
              className={`account-list-item${account.id === selectedId ? " is-active" : ""}`}
              key={account.id}
              type="button"
              onClick={() => {
                setSelectedId(account.id);
                setError("");
                setNotice("");
              }}
            >
              <span className="account-avatar" aria-hidden="true">
                {account.username.slice(0, 1).toUpperCase()}
              </span>
              <span className="account-list-copy">
                <strong>@{account.username}</strong>
                <span>
                  {account.counts.queued} queued · {account.counts.published} posted
                </span>
              </span>
            </button>
          ))}
        </aside>

        <section className="account-detail" aria-live="polite">
          {!selectedAccount ? (
            <div className="empty-workspace">
              <div className="empty-icon" aria-hidden="true">◎</div>
              <h2>Your account workspace</h2>
              <p>Connect an Instagram professional account to set up its Drive folder and queue.</p>
            </div>
          ) : (
            <>
              <div className="account-detail-heading">
                <div>
                  <p className="eyebrow">ACCOUNT QUEUE</p>
                  <h2>@{selectedAccount.username}</h2>
                  <p className="muted-copy">
                    {selectedAccount.counts.queued} queued · {selectedAccount.counts.published} published · {selectedAccount.counts.failed} failed
                  </p>
                </div>
                <button
                  className="text-button disconnect-button"
                  type="button"
                  onClick={() => removeAccount(selectedAccount)}
                  disabled={busy}
                >
                  Disconnect
                </button>
              </div>

              <div className="account-settings-grid">
                <section className="settings-panel">
                  <h3>Drive folder</h3>
                  <p className="panel-description">
                    Videos are queued by filename A–Z. New files are added when you select or re-sync this folder.
                  </p>
                  {driveStatus.connected ? (
                    <DrivePicker
                      accountId={selectedAccount.id}
                      folderName={selectedAccount.drive_folder_name}
                      onFolderSaved={async (result) => {
                        setNotice(
                          `${result.queuedCount} new video${result.queuedCount === 1 ? "" : "s"} queued from ${result.folderName}.`,
                        );
                        await refreshDashboard(selectedAccount.id);
                      }}
                    />
                  ) : (
                    <p className="setup-hint">
                      Connect Google Drive to choose this account’s folder.
                    </p>
                  )}
                </section>

                <ScheduleSettings
                  account={selectedAccount}
                  onSaved={async () => {
                    await refreshDashboard(selectedAccount.id);
                    setNotice("Daily posting times updated and queued posts rescheduled.");
                  }}
                  onError={setError}
                />
              </div>

              <section className="queue-panel">
                <div className="queue-heading">
                  <div>
                    <h3>Queue &amp; history</h3>
                    <p className="panel-description">
                      Published items stay here as history. Failed items can be retried.
                    </p>
                  </div>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => refreshDashboard(selectedAccount.id)}
                  >
                    Refresh
                  </button>
                </div>
                {posts.length === 0 ? (
                  <p className="empty-copy">Choose a Drive folder to add videos to this account’s queue.</p>
                ) : (
                  <div className="queue-list">
                    {posts.map((post) => (
                      <QueueItem
                        key={post.id}
                        post={post}
                        timezone={selectedAccount.timezone}
                        onChange={() => refreshDashboard(selectedAccount.id)}
                        onError={setError}
                      />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

function ScheduleSettings({ account, onSaved, onError }) {
  const [times, setTimes] = useState(
    account.schedule_times.map((time) => time.slice(0, 5)),
  );
  const [timezone, setTimezone] = useState(account.timezone);
  const [newTime, setNewTime] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTimes(account.schedule_times.map((time) => time.slice(0, 5)));
    setTimezone(account.timezone);
  }, [account.id, account.schedule_times, account.timezone]);

  async function saveSchedule() {
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        `/api/instagram/accounts/${encodeURIComponent(account.id)}/schedule`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ times, timezone }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save schedule.");
      await onSaved();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-panel">
      <h3>Daily schedule</h3>
      <p className="panel-description">
        The next queued video publishes at each slot, in order.
      </p>
      <div className="schedule-slots">
        {times.map((time, index) => (
          <div className="schedule-slot" key={`${time}-${index}`}>
            <input
              aria-label={`Posting time ${index + 1}`}
              type="time"
              value={time}
              onChange={(event) =>
                setTimes((current) =>
                  current.map((slot, slotIndex) =>
                    slotIndex === index ? event.target.value : slot,
                  ),
                )
              }
            />
            <button
              className="text-button"
              type="button"
              aria-label={`Remove posting time ${time}`}
              onClick={() => setTimes((current) => current.filter((_, i) => i !== index))}
              disabled={times.length === 1}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <div className="add-slot-row">
        <input
          aria-label="New posting time"
          type="time"
          value={newTime}
          onChange={(event) => setNewTime(event.target.value)}
        />
        <button
          className="text-button"
          type="button"
          disabled={!newTime || times.includes(newTime)}
          onClick={() => {
            setTimes((current) => [...current, newTime].sort());
            setNewTime("");
          }}
        >
          Add time
        </button>
      </div>
      <label className="timezone-field">
        Time zone
        <input
          type="text"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
          placeholder="Asia/Kolkata"
        />
      </label>
      <button
        className="secondary-button save-schedule"
        type="button"
        onClick={saveSchedule}
        disabled={saving}
      >
        {saving ? "Saving..." : "Save schedule"}
      </button>
    </section>
  );
}

function QueueItem({ post, timezone, onChange, onError }) {
  const [caption, setCaption] = useState(post.caption);
  const [saving, setSaving] = useState(false);
  const scheduledAt = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(post.scheduled_at));

  useEffect(() => {
    setCaption(post.caption);
  }, [post.caption]);

  async function updatePost(changes) {
    setSaving(true);
    onError("");
    try {
      const response = await fetch(`/api/instagram/posts/${encodeURIComponent(post.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update post.");
      await onChange();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="queue-item">
      <div className="queue-video-icon" aria-hidden="true">▶</div>
      <div className="queue-item-main">
        <div className="queue-item-title">
          <strong>{post.video_name}</strong>
          <span className={`status-pill status-${post.status}`}>{post.status}</span>
        </div>
        <p className="queue-date">
          {post.status === "published" && post.published_at
            ? `Published ${new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: timezone,
              }).format(new Date(post.published_at))}`
            : `Scheduled ${scheduledAt}`}
        </p>
        {post.status !== "published" && (
          <textarea
            aria-label={`Caption for ${post.video_name}`}
            value={caption}
            maxLength={2200}
            onChange={(event) => setCaption(event.target.value)}
            placeholder="Write an Instagram caption"
            rows={2}
          />
        )}
        {post.error_message && (
          <p className="queue-error">{post.error_message}</p>
        )}
      </div>
      <div className="queue-item-actions">
        {post.status !== "published" && caption !== post.caption && (
          <button
            className="text-button"
            type="button"
            onClick={() => updatePost({ caption })}
            disabled={saving}
          >
            Save caption
          </button>
        )}
        {post.status === "failed" && (
          <button
            className="text-button"
            type="button"
            onClick={() => updatePost({ status: "queued" })}
            disabled={saving}
          >
            Retry
          </button>
        )}
      </div>
    </article>
  );
}
