"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../lib/supabase/client";
import { clearCalendarDataCache } from "./calendar-data-cache";

export function DashboardHeader({ email, onError }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    onError("");
    try {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
      clearCalendarDataCache();
      router.replace("/");
      router.refresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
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
  );
}

export function AccountSidebar({
  accounts,
  selectedId,
  loading,
  onSelectAccount,
}) {
  return (
    <aside className="account-list" aria-label="Connected social accounts">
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
          aria-current={account.id === selectedId ? "page" : undefined}
          onClick={() => onSelectAccount(account.id)}
        >
          <span className="account-avatar" aria-hidden="true">
            {(account.username || account.title || "A").slice(0, 1).toUpperCase()}
          </span>
          <span className="account-list-copy">
              <strong>
                {account.platform === "youtube" ? account.title : `@${account.username}`}
              </strong>
            <span>
              {account.counts?.queued || 0} queued · {account.counts?.published || 0} posted
            </span>
          </span>
        </button>
      ))}
    </aside>
  );
}
