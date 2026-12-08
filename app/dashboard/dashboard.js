"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import { invalidateCalendarData } from "./calendar-data-cache";
import Calendar from "./calendar";
import DayDetail from "./day-detail";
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
    setSelectedId((current) => {
      if (withCounts.some((account) => account.id === current)) return current;
      if (withCounts.some((account) => account.id === initialAccountId)) {
        return initialAccountId;
      }
      return withCounts[0]?.id || "";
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
        `Disconnect @${account.username}? This permanently removes its scheduled queue and published history from Algomedia. It will not delete posts already published on Instagram or files in Google Drive.`,
      )
    ) {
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
      invalidateCalendarData(account.id);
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
              <p>Connect an Instagram professional account to set up its Drive folder and queue.</p>
            </div>
          ) : (
            <>
              <div className="account-detail-heading">
                <div>
                  <p className="eyebrow">INSTAGRAM ACCOUNT</p>
                  <h2>@{selectedAccount.username}</h2>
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

              <Calendar
                key={selectedAccount.id}
                account={selectedAccount}
                refreshKey={calendarRefresh}
                onSelectDate={setSelectedDate}
              />
            </>
          )}
        </section>
      </div>

      {selectedDate && selectedAccount && (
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
      )}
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
