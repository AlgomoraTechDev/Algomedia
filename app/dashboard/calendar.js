"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getMonthInTimeZone(timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    })
      .formatToParts(new Date())
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}`;
}

function getDateInTimeZone(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(date))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftMonth(month, offset) {
  const [year, monthNumber] = month.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

export default function Calendar({ account, refreshKey }) {
  const router = useRouter();
  const [month, setMonth] = useState(() => getMonthInTimeZone(account.timezone));
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function loadMonth() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(
          `/api/instagram/accounts/${encodeURIComponent(account.id)}/calendar?month=${month}`,
          { cache: "no-store", signal: controller.signal },
        );
        const responseText = await response.text();
        let result = {};
        if (responseText) {
          try {
            result = JSON.parse(responseText);
          } catch {
            if (response.ok) {
              throw new Error("The calendar endpoint returned an invalid response.");
            }
          }
        }
        if (!response.ok) {
          throw new Error(
            result.error || `Could not load this month (HTTP ${response.status}).`,
          );
        }
        if (!responseText) {
          throw new Error(
            `The calendar endpoint returned an empty response (HTTP ${response.status}). Check the deployment logs and apply the required Supabase migration.`,
          );
        }
        setPosts(result.posts || []);
      } catch (loadError) {
        if (!controller.signal.aborted) setError(loadError.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadMonth();
    return () => controller.abort();
  }, [account.id, month, refreshKey]);

  const postsByDate = useMemo(() => {
    const grouped = new Map();
    for (const post of posts) {
      const date = getDateInTimeZone(post.scheduled_at, account.timezone);
      const current = grouped.get(date) || [];
      current.push(post);
      grouped.set(date, current);
    }
    return grouped;
  }, [posts, account.timezone]);

  const [year, monthNumber] = month.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const cells = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const today = getDateInTimeZone(new Date(), account.timezone);
  const currentMonth = getMonthInTimeZone(account.timezone);

  return (
    <section className="calendar-panel" aria-label={`Posting calendar for @${account.username}`}>
      <div className="calendar-heading">
        <div>
          <p className="eyebrow">POSTING CALENDAR</p>
          <h3>@{account.username}</h3>
          <p className="panel-description">
            Select a date to review, edit, or add posts. Times use {account.timezone}.
          </p>
        </div>
        <div className="calendar-controls" aria-label="Calendar month controls">
          <button
            className="calendar-nav-button"
            type="button"
            aria-label="Previous month"
            onClick={() => setMonth((current) => shiftMonth(current, -1))}
          >
            ‹
          </button>
          <strong aria-live="polite">{monthLabel(month)}</strong>
          <button
            className="calendar-nav-button"
            type="button"
            aria-label="Next month"
            onClick={() => setMonth((current) => shiftMonth(current, 1))}
          >
            ›
          </button>
          <button
            className="text-button calendar-today"
            type="button"
            onClick={() => setMonth(currentMonth)}
          >
            Today
          </button>
        </div>
      </div>

      <div className="calendar-error-slot">
        {error && <p className="error-message" role="alert">{error}</p>}
      </div>

      <div
        className={`calendar-grid week-count-${cells.length / 7}${loading ? " is-loading" : ""}`}
        role="grid"
        aria-label={monthLabel(month)}
      >
        {WEEKDAYS.map((day) => (
          <div className="calendar-weekday" role="columnheader" key={day}>{day}</div>
        ))}
        {cells.map((day, index) => {
          if (!day) {
            return <div className="calendar-empty-cell" role="gridcell" key={`empty-${index}`} />;
          }
          const date = `${month}-${String(day).padStart(2, "0")}`;
          const dayPosts = postsByDate.get(date) || [];
          const statusCounts = dayPosts.reduce((counts, post) => {
            counts[post.status] = (counts[post.status] || 0) + 1;
            return counts;
          }, {});
          return (
            <button
              className={`calendar-day${date === today ? " is-today" : ""}`}
              type="button"
              role="gridcell"
              key={date}
              aria-label={`${date}, ${dayPosts.length} scheduled ${dayPosts.length === 1 ? "post" : "posts"}`}
              onClick={() =>
                router.push(
                  `/dashboard/accounts/${encodeURIComponent(account.id)}/calendar/${date}`,
                )
              }
            >
              <span className="calendar-day-number">{day}</span>
              {dayPosts.length > 0 ? (
                <>
                  <span className="calendar-day-count">
                    {dayPosts.length}
                  </span>
                  <span className="calendar-day-statuses">
                    {Object.entries(statusCounts).map(([status, count]) => (
                      <span
                        className={`calendar-status-chip status-${status}`}
                        key={status}
                        title={`${count} ${status}`}
                      >
                        {status} {count}
                      </span>
                    ))}
                  </span>
                </>
              ) : (
                <span className="calendar-day-empty">Add post</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="calendar-legend" aria-label="Post status legend">
        <span><i className="status-queued" />Queued</span>
        <span><i className="status-processing" />Processing</span>
        <span><i className="status-published" />Published</span>
        <span><i className="status-failed" />Failed</span>
        {loading && <span className="calendar-loading-copy">Updating calendar…</span>}
      </div>
    </section>
  );
}
