"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import { invalidateCalendarData } from "./calendar-data-cache";
import {
  DEFAULT_YOUTUBE_CATEGORY_ID,
  parseYouTubeTags,
  YOUTUBE_CATEGORIES,
} from "../../lib/youtube-metadata";
import Calendar from "./calendar";
import DayDetail from "./day-detail";
import YouTubeDayModal from "./youtube-day-modal";
import { AccountSidebar, DashboardHeader } from "./dashboard-navigation";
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
  "youtube-config": "Set the Google OAuth client ID and secret before connecting YouTube.",
  "youtube-state": "YouTube authorization expired. Please connect the channel again.",
  "youtube-oauth": "YouTube authorization was cancelled or failed.",
  "youtube-token": "Google could not issue YouTube access.",
  "youtube-channel": "Google did not return a YouTube channel. Confirm the YouTube Data API is enabled and try again.",
  "youtube-refresh-token": "Google did not provide offline access. Reconnect YouTube and approve access.",
};

export default function Dashboard({ email, initialAccountId = "" }) {
  const [accounts, setAccounts] = useState([]);
  const [selectedId, setSelectedId] = useState(initialAccountId);
  const [driveStatus, setDriveStatus] = useState({ connected: false });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [calendarRefresh, setCalendarRefresh] = useState(0);
  const [selectedDate, setSelectedDate] = useState("");
  const [showAddAccount, setShowAddAccount] = useState(false);

  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === selectedId) || null,
    [accounts, selectedId],
  );

  const loadAccounts = useCallback(async () => {
    const supabase = createClient();
    const [
      { data: instagramData, error: instagramError },
      { data: instagramPostData, error: instagramPostError },
      { data: youtubeData, error: youtubeError },
      { data: youtubePostData, error: youtubePostError },
    ] = await Promise.all([
        supabase
          .from("instagram_accounts")
          .select("*")
          .order("username", { ascending: true }),
        supabase.from("scheduled_posts").select("account_id,status"),
        supabase
          .from("youtube_accounts")
          .select("*")
          .order("title", { ascending: true }),
        supabase.from("scheduled_youtube_posts").select("account_id,status"),
      ]);

    if (instagramError) throw instagramError;
    if (instagramPostError) throw instagramPostError;
    if (youtubeError) throw youtubeError;
    if (youtubePostError) throw youtubePostError;

    function withCounts(accountData, postData, platform) {
      const counts = new Map();
      for (const post of postData || []) {
      const current = counts.get(post.account_id) || { queued: 0, published: 0, failed: 0 };
      if (post.status === "queued" || post.status === "processing") current.queued += 1;
      if (post.status === "published") current.published += 1;
      if (post.status === "failed") current.failed += 1;
      counts.set(post.account_id, current);
      }

      return (accountData || []).map((account) => ({
        ...account,
        platform,
        counts: counts.get(account.id) || { queued: 0, published: 0, failed: 0 },
      }));
    }

    const connectedAccounts = [
      ...withCounts(instagramData, instagramPostData, "instagram"),
      ...withCounts(youtubeData, youtubePostData, "youtube"),
    ].sort((left, right) =>
      (left.username || left.title).localeCompare(right.username || right.title),
    );
    setAccounts(connectedAccounts);
    setSelectedId((current) => {
      if (connectedAccounts.some((account) => account.id === current)) return current;
      if (connectedAccounts.some((account) => account.id === initialAccountId)) {
        return initialAccountId;
      }
      return connectedAccounts[0]?.id || "";
    });
  }, [initialAccountId]);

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

  async function refreshDashboard(accountId) {
    invalidateCalendarData(accountId);
    await loadAccounts();
    setCalendarRefresh((current) => current + 1);
  }

  async function removeAccount(account) {
    if (
      !window.confirm(
        `Disconnect ${account.platform === "youtube" ? account.title : `@${account.username}`}? This permanently removes its scheduled queue and published history from Algomedia. It will not delete published content or files in Google Drive.`,
      )
    ) {
      return;
    }

    setError("");
    setBusy(true);
    try {
      const response = await fetch(
        `/api/${account.platform}/accounts/${encodeURIComponent(account.id)}`,
        { method: "DELETE" },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not disconnect account.");
      invalidateCalendarData(account.id);
      await loadAccounts();
      setSelectedDate("");
      setNotice(`${account.platform === "youtube" ? account.title : `@${account.username}`} was disconnected.`);
    } catch (removeError) {
      setError(removeError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="dashboard-page">
      <DashboardHeader email={email} onError={setError} />

      <section className="workspace-heading">
        <div>
          <p className="eyebrow">PUBLISHING WORKSPACE</p>
          <h1>Content calendar</h1>
          <p className="intro">
            Plan posts by account and keep every publishing date in view.
          </p>
        </div>
        <div className="workspace-actions">
          <a className="secondary-button content-dashboard-button" href="/dashboard/content">
            Content studio
          </a>
          <a className="secondary-button" href="/dashboard/products">
            Products
          </a>
          <a className="secondary-button" href="/api/drive/connect">
            {driveStatus.connected ? "Reconnect Google Drive" : "Connect Google Drive"}
          </a>
          <button
            className="primary-button connect-instagram"
            type="button"
            onClick={() => setShowAddAccount(true)}
          >
            + Add account
          </button>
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
        <AccountSidebar
          accounts={accounts}
          selectedId={selectedId}
          loading={loading}
          onSelectAccount={(accountId) => {
            setSelectedId(accountId);
            setSelectedDate("");
            setError("");
            setNotice("");
          }}
        />

        <section className="account-detail" aria-live="polite">
          {!selectedAccount ? (
            <div className="empty-workspace">
              <div className="empty-icon" aria-hidden="true">◎</div>
              <h2>Your account workspace</h2>
              <p>Add an Instagram or YouTube account to set up its Drive folder and publishing schedule.</p>
            </div>
          ) : (
            <>
              <div className="account-detail-heading">
                <div>
                  <p className="eyebrow">
                    {selectedAccount.platform === "youtube" ? "YOUTUBE CHANNEL" : "INSTAGRAM ACCOUNT"}
                  </p>
                  <h2>
                    {selectedAccount.platform === "youtube"
                      ? selectedAccount.title
                      : `@${selectedAccount.username}`}
                  </h2>
                  <p className="muted-copy">
                    {selectedAccount.counts.queued} queued · {selectedAccount.counts.published} published · {selectedAccount.counts.failed} failed
                  </p>
                </div>
                <div className="account-heading-actions">
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      invalidateCalendarData(selectedAccount.id);
                      setCalendarRefresh((current) => current + 1);
                    }}
                  >
                    Refresh calendar
                  </button>
                  <button
                    className="text-button disconnect-button"
                    type="button"
                    onClick={() => removeAccount(selectedAccount)}
                    disabled={busy}
                  >
                    Disconnect
                  </button>
                </div>
              </div>

              {selectedAccount.platform === "instagram" ? (
              <div className="account-settings-grid">
                <details
                  className="settings-panel settings-disclosure"
                  name="account-settings"
                >
                  <summary>
                    <span>Drive folder</span>
                    <span className="settings-summary-value">
                      {selectedAccount.drive_folder_name || "Not set"}
                    </span>
                  </summary>
                  <div className="settings-disclosure-body">
                    <p className="panel-description">
                      Choose a folder for automatic video scheduling.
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
                  </div>
                </details>

                <ScheduleSettings
                  account={selectedAccount}
                  onSaved={async () => {
                    await refreshDashboard();
                    setNotice("Daily posting times updated. Manual calendar posts keep their scheduled times.");
                  }}
                  onError={setError}
                />
                <DefaultCaptionSettings
                  account={selectedAccount}
                  onSaved={async () => {
                    invalidateCalendarData(selectedAccount.id);
                    await loadAccounts();
                    setCalendarRefresh((current) => current + 1);
                    setNotice("Account default caption saved.");
                  }}
                  onError={setError}
                />
              </div>
              ) : (
                <div className="account-settings-grid">
                  <details className="settings-panel settings-disclosure" name="account-settings">
                    <summary>
                      <span>Drive folder</span>
                      <span className="settings-summary-value">
                        {selectedAccount.drive_folder_name || "Not set"}
                      </span>
                    </summary>
                    <div className="settings-disclosure-body">
                      <p className="panel-description">Videos in this folder join the automatic queue.</p>
                      {driveStatus.connected ? (
                        <DrivePicker
                          accountId={selectedAccount.id}
                          folderName={selectedAccount.drive_folder_name}
                          folderEndpoint={`/api/youtube/accounts/${encodeURIComponent(selectedAccount.id)}/folder`}
                          onFolderSaved={async (result) => {
                            setNotice(`${result.queuedCount} new video${result.queuedCount === 1 ? "" : "s"} queued from ${result.folderName}.`);
                            await refreshDashboard(selectedAccount.id);
                          }}
                        />
                      ) : (
                        <p className="setup-hint">Connect Google Drive to choose this channel’s folder.</p>
                      )}
                    </div>
                  </details>
                  <ScheduleSettings
                    account={selectedAccount}
                    platform="youtube"
                    onSaved={async () => {
                      await refreshDashboard(selectedAccount.id);
                      setNotice("Daily YouTube posting times updated.");
                    }}
                    onError={setError}
                  />
                  <YouTubeUploadDefaultsSettings
                    account={selectedAccount}
                    onSaved={async () => {
                      invalidateCalendarData(selectedAccount.id);
                      await loadAccounts();
                      setCalendarRefresh((current) => current + 1);
                      setNotice("YouTube upload defaults saved.");
                    }}
                    onError={setError}
                  />
                </div>
              )}

              <Calendar
                key={selectedAccount.id}
                account={{
                  ...selectedAccount,
                  username: selectedAccount.username || selectedAccount.title,
                }}
                platform={selectedAccount.platform}
                refreshKey={calendarRefresh}
                onSelectDate={setSelectedDate}
              />
            </>
          )}
        </section>
      </div>

      {selectedDate && selectedAccount && (
        selectedAccount.platform === "instagram" ? (
          <DayDetail
            key={`${selectedAccount.id}:${selectedDate}`}
            email={email}
            accountId={selectedAccount.id}
            date={selectedDate}
            modal
            driveConnected={driveStatus.connected}
            onClose={() => setSelectedDate("")}
            onDataChanged={() => setCalendarRefresh((current) => current + 1)}
          />
        ) : (
          <YouTubeDayModal
            key={`${selectedAccount.id}:${selectedDate}`}
            account={selectedAccount}
            date={selectedDate}
            driveConnected={driveStatus.connected}
            onClose={() => setSelectedDate("")}
            onDataChanged={() => setCalendarRefresh((current) => current + 1)}
          />
        )
      )}
      {showAddAccount && <AddAccountModal onClose={() => setShowAddAccount(false)} />}
    </main>
  );
}

function AddAccountModal({ onClose }) {
  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div
      className="platform-picker-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="platform-picker-modal" role="dialog" aria-modal="true" aria-labelledby="platform-picker-title">
        <div className="platform-picker-heading">
          <div>
            <p className="eyebrow">NEW ACCOUNT</p>
            <h2 id="platform-picker-title">Choose a platform</h2>
            <p className="panel-description">Connect a channel to manage its publishing calendar.</p>
          </div>
          <button className="modal-dismiss" type="button" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="platform-picker-options">
          <a className="platform-option" href="/api/meta/connect">
            <span className="platform-option-mark instagram-mark" aria-hidden="true">◎</span>
            <span><strong>Instagram</strong><small>Photos, Reels, and carousels</small></span>
            <span className="platform-option-arrow" aria-hidden="true">→</span>
          </a>
          <a className="platform-option" href="/api/youtube/connect">
            <span className="platform-option-mark youtube-mark" aria-hidden="true">▶</span>
            <span><strong>YouTube</strong><small>Videos with scheduled publishing</small></span>
            <span className="platform-option-arrow" aria-hidden="true">→</span>
          </a>
        </div>
      </section>
    </div>
  );
}

function ScheduleSettings({ account, onSaved, onError, platform = "instagram" }) {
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
        `/api/${platform}/accounts/${encodeURIComponent(account.id)}/schedule`,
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
    <section className="settings-panel schedule-settings">
      <h3>Daily schedule</h3>
      <p className="panel-description">
        Automatic video queue posting times.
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

function DefaultCaptionSettings({ account, onSaved, onError }) {
  const [caption, setCaption] = useState(account.default_caption || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCaption(account.default_caption || "");
  }, [account.id, account.default_caption]);

  async function saveDefaultCaption() {
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        `/api/instagram/accounts/${encodeURIComponent(account.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ defaultCaption: caption }),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not save the default caption.");
      }
      await onSaved();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <details
      className="settings-panel settings-disclosure"
      name="account-settings"
    >
      <summary>
        <span>Default caption</span>
        <span className="settings-summary-value">
          {caption.trim() ? "Configured" : "Not set"}
        </span>
      </summary>
      <div className="settings-disclosure-body">
        <p className="panel-description">
          Used unless a post has its own caption.
        </p>
        <textarea
          className="default-caption-input"
          aria-label={`Default caption for @${account.username}`}
          value={caption}
          maxLength={2200}
          onChange={(event) => setCaption(event.target.value)}
          placeholder="Write the default caption for this account"
          rows={3}
        />
        {caption !== (account.default_caption || "") && (
          <button
            className="secondary-button save-schedule"
            type="button"
            onClick={saveDefaultCaption}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save default caption"}
          </button>
        )}
      </div>
    </details>
  );
}

function YouTubeUploadDefaultsSettings({ account, onSaved, onError }) {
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
  const [videoTitlePrefix, setVideoTitlePrefix] = useState(
    account.default_video_title_prefix || "",
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDescription(account.default_description || "");
    setMadeForKids(
      typeof account.default_made_for_kids === "boolean"
        ? String(account.default_made_for_kids)
        : "",
    );
    setTagsText((account.default_tags || []).join(", "));
    setCategoryId(account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID);
    setVideoTitlePrefix(account.default_video_title_prefix || "");
  }, [
    account.id,
    account.default_description,
    account.default_made_for_kids,
    account.default_tags,
    account.default_category_id,
    account.default_video_title_prefix,
  ]);

  const defaultAudience = madeForKids === "" ? null : madeForKids === "true";
  const defaultTags = parseYouTubeTags(tagsText);
  const savedAudience = typeof account.default_made_for_kids === "boolean"
    ? account.default_made_for_kids
    : null;
  const hasChanges =
    description !== (account.default_description || "") ||
    defaultAudience !== savedAudience ||
    tagsText !== (account.default_tags || []).join(", ") ||
    categoryId !== (account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID) ||
    videoTitlePrefix !== (account.default_video_title_prefix || "");
  const hasDefaults =
    Boolean(description.trim()) ||
    defaultAudience !== null ||
    defaultTags.length > 0 ||
    categoryId !== DEFAULT_YOUTUBE_CATEGORY_ID ||
    Boolean(videoTitlePrefix.trim());

  async function saveDefaults() {
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        `/api/youtube/accounts/${encodeURIComponent(account.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            defaultDescription: description,
            defaultMadeForKids: defaultAudience,
            defaultTags,
            defaultCategoryId: categoryId,
            defaultVideoTitlePrefix: videoTitlePrefix,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save YouTube upload defaults.");
      await onSaved();
    } catch (saveError) {
      onError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="settings-panel settings-disclosure" name="account-settings">
      <summary>
        <span>YouTube upload defaults</span>
        <span className="settings-summary-value">{hasChanges ? "Unsaved changes" : hasDefaults ? "Configured" : "Not set"}</span>
      </summary>
      <div className="settings-disclosure-body">
        <p className="panel-description">Applied to new videos. You can edit these values for each video before upload.</p>
        <label className="youtube-default-field">
          Default audience
          <select
            className="default-caption-input"
            value={madeForKids}
            onChange={(event) => setMadeForKids(event.target.value)}
          >
            <option value="">Choose for each video</option>
            <option value="true">Made for kids</option>
            <option value="false">Not made for kids</option>
          </select>
          {!madeForKids && <small>Choose an audience for each video until you set a channel default.</small>}
        </label>
        <label className="youtube-default-field">
          Default tags (comma-separated)
          <input
            className="default-caption-input"
            value={tagsText}
            maxLength={500}
            onChange={(event) => setTagsText(event.target.value)}
            placeholder="tutorial, product review, how-to"
          />
        </label>
        <label className="youtube-default-field">
          Default category
          <select
            className="default-caption-input"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            {YOUTUBE_CATEGORIES.map((category) => (
              <option key={category.id} value={category.id}>{category.title}</option>
            ))}
          </select>
        </label>
        <label className="youtube-default-field">
          Common video title (numbered automatically)
          <input
            className="default-caption-input"
            value={videoTitlePrefix}
            maxLength={90}
            onChange={(event) => setVideoTitlePrefix(event.target.value)}
            placeholder="Brand video"
          />
          <small>New scheduled videos get the next number. You can override each title before upload.</small>
        </label>
        <label className="youtube-default-field">
          Default description
        <textarea
          className="default-caption-input"
          aria-label={`Default YouTube description for ${account.title}`}
          value={description}
          maxLength={5000}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Write the default video description"
          rows={4}
        />
        </label>
        {hasChanges && (
          <button
            className="secondary-button save-schedule"
            type="button"
            onClick={saveDefaults}
            disabled={saving}
          >
            {saving ? "Saving..." : "Save upload defaults"}
          </button>
        )}
      </div>
    </details>
  );
}
