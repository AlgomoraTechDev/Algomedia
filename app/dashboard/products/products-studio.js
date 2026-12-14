"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DashboardHeader } from "../dashboard-navigation";
import DriveMediaPicker from "../drive-media-picker";
import DrivePicker from "../drive-picker";
import { parseYouTubeTags, YOUTUBE_CATEGORIES } from "../../../lib/youtube-metadata";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function blankDraft() {
  return {
    title: "",
    caption: "",
    description: "",
    tags: [],
    categoryId: "",
    madeForKids: null,
    affiliateLinks: [],
    sourceClips: [],
    outputDriveFileId: "",
    outputDriveFileName: "",
    scheduledPosts: [],
  };
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function monthLabel(month) {
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
}

function shiftMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function dateCells(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const mondayOffset = (firstDay + 6) % 7;
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const cells = [
    ...Array(mondayOffset).fill(null),
    ...Array.from({ length: count }, (_, index) => index + 1),
  ];
  while (cells.length % 7) cells.push(null);
  return cells;
}

function formatLinks(links) {
  return links.map((link, index) => `${index + 1}. ${link}`).join("\n");
}

function postText(value, links) {
  return [value.trim(), links.length ? `Product links:\n${formatLinks(links)}` : ""]
    .filter(Boolean)
    .join("\n\n");
}

function accountKey(account) {
  return `${account.platform}:${account.id}`;
}

export default function ProductsStudio({ email }) {
  const [products, setProducts] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [view, setView] = useState("calendar");
  const [selectedFileId, setSelectedFileId] = useState("");
  const [draft, setDraft] = useState(blankDraft);
  const [sourceFolder, setSourceFolder] = useState(null);
  const [musicFolder, setMusicFolder] = useState(null);
  const [linksFile, setLinksFile] = useState(null);
  const [sourceError, setSourceError] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [accountId, setAccountId] = useState("");
  const [scheduleDate, setScheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scheduleTime, setScheduleTime] = useState("");
  const [youtubeTitle, setYoutubeTitle] = useState("");
  const [youtubeTags, setYoutubeTags] = useState("");
  const [youtubeCategory, setYoutubeCategory] = useState("");
  const [madeForKids, setMadeForKids] = useState("");
  const [playlistId, setPlaylistId] = useState("");
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const handledJobs = useRef(new Set());

  const selectedProduct = useMemo(
    () => products.find((item) => item.id === selectedFileId) || null,
    [products, selectedFileId],
  );
  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === accountId) || null,
    [accounts, accountId],
  );
  const times = useMemo(
    () => (selectedAccount?.schedule_times || []).map((time) => String(time).slice(0, 5)),
    [selectedAccount],
  );
  const eventsByDate = useMemo(() => {
    const events = new Map();
    for (const product of products) {
      for (const scheduled of product.product.scheduledPosts || []) {
        if (!scheduled.date.startsWith(month)) continue;
        const entries = events.get(scheduled.date) || [];
        entries.push({ product, scheduled });
        events.set(scheduled.date, entries);
      }
    }
    return events;
  }, [products, month]);

  const loadWorkspace = useCallback(async () => {
    const productsResponse = await fetch("/api/products", { cache: "no-store" });
    const productResult = await productsResponse.json();
    if (!productsResponse.ok) throw new Error(productResult.error || "Could not load products.");
    setProducts(productResult.products || []);
    setAccounts(productResult.accounts || []);
    setAccountId((current) =>
      (productResult.accounts || []).some((account) => account.id === current)
        ? current
        : productResult.accounts?.[0]?.id || "",
    );

    const jobsResponse = await fetch("/api/products/render", { cache: "no-store" });
    const jobsResult = await jobsResponse.json();
    if (!jobsResponse.ok) throw new Error(jobsResult.error || "Could not load render jobs.");
    setJobs(jobsResult.jobs || []);
  }, []);

  useEffect(() => {
    let active = true;
    loadWorkspace()
      .catch((loadError) => { if (active) setError(loadError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadWorkspace]);

  useEffect(() => {
    if (!times.includes(scheduleTime)) setScheduleTime(times[0] || "");
  }, [accountId, scheduleTime, times]);

  const saveRenderedProduct = useCallback(async (job) => {
    if (
      job.status !== "completed" ||
      !job.output_drive_file_id ||
      handledJobs.current.has(job.id)
    ) return;
    if (products.some((item) => item.product.outputDriveFileId === job.output_drive_file_id)) {
      handledJobs.current.add(job.id);
      return;
    }
    handledJobs.current.add(job.id);
    let createdItem = null;
    const data = job.payload?.draft || {};
    const product = {
      ...data,
      title: job.payload?.title || "Product",
      outputDriveFileId: job.output_drive_file_id,
      outputDriveFileName: job.output_drive_file_name,
      sourceClips: data.sourceClips || [],
      affiliateLinks: data.affiliateLinks || [],
      scheduledPosts: [],
    };
    try {
      const response = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(product),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The rendered video could not be saved as a product.");
      let savedProduct = result.product;
      createdItem = { ...result.file, product: savedProduct };
      setProducts((current) => [createdItem, ...current]);
      let scheduleNotice = "Product video created.";
      const target = job.payload?.scheduleAccount;
      const account = accounts.find((candidate) => candidate.platform === target?.platform && candidate.id === target?.id);
      if (!account) throw new Error("The video was created, but its selected publishing account is no longer connected.");
      const slotResponse = await fetch(`/api/products/next-slot?platform=${encodeURIComponent(account.platform)}&accountId=${encodeURIComponent(account.id)}`, { cache: "no-store" });
      const slotResult = await slotResponse.json();
      if (!slotResponse.ok) throw new Error(`The video was created, but automatic scheduling failed: ${slotResult.error || "Could not find a posting time."}`);
      const caption = postText(account.default_caption || "", savedProduct.affiliateLinks || []);
      const description = postText(account.default_description || "", savedProduct.affiliateLinks || []);
      const postBody = account.platform === "instagram"
        ? { date: slotResult.date, time: slotResult.time, media: [{ driveFileId: savedProduct.outputDriveFileId }], captionOverride: caption }
        : {
            date: slotResult.date,
            time: slotResult.time,
            driveFileId: savedProduct.outputDriveFileId,
            title: (savedProduct.title || "Product video").replace(/[<>]/g, "").slice(0, 100),
            descriptionOverride: description,
            tags: account.default_tags || [],
            categoryId: account.default_category_id || "22",
            madeForKids: account.default_made_for_kids,
          };
      const scheduleResponse = await fetch(`/api/${account.platform}/accounts/${encodeURIComponent(account.id)}/calendar`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(postBody),
      });
      const scheduleResult = await scheduleResponse.json();
      if (!scheduleResponse.ok) throw new Error(`The video was created, but automatic scheduling failed: ${scheduleResult.error || "Could not schedule the post."}`);
      const scheduledPosts = [{
        platform: account.platform,
        accountId: account.id,
        accountName: account.name,
        date: slotResult.date,
        time: slotResult.time,
        scheduledAt: scheduleResult.scheduledAt,
        postId: scheduleResult.id,
      }];
      savedProduct = { ...savedProduct, scheduledPosts };
      const updateResponse = await fetch(`/api/products/${encodeURIComponent(result.file.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(savedProduct),
      });
      const updateResult = await updateResponse.json();
      if (updateResponse.ok) savedProduct = updateResult.product;
      else savedProduct = { ...savedProduct, scheduledPosts };
      scheduleNotice = updateResponse.ok
        ? `Created and scheduled on ${account.name} for ${slotResult.date} at ${slotResult.time}.`
        : `Scheduled on ${account.name} for ${slotResult.date} at ${slotResult.time}; refresh Drive product details to sync the calendar.`;
      const item = { ...result.file, product: savedProduct };
      setProducts((current) => current.map((existing) => existing.id === item.id ? item : existing));
      setSelectedFileId(item.id);
      setDraft(savedProduct);
      setView("calendar");
      setNotice(scheduleNotice);
      setError("");
    } catch (saveError) {
      if (createdItem) {
        setSelectedFileId(createdItem.id);
        setDraft(createdItem.product);
      }
      setError(`${saveError.message} The rendered MP4 remains in Google Drive.`);
    }
  }, [accounts, products]);

  useEffect(() => {
    let active = true;
    async function refreshJobs() {
      let updated = false;
      const next = await Promise.all(jobs.map(async (job) => {
        if (job.status !== "queued" && job.status !== "processing") {
          await saveRenderedProduct(job);
          return job;
        }
        try {
          const response = await fetch(`/api/products/render/${encodeURIComponent(job.id)}`, { cache: "no-store" });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Could not check the render status.");
          if (result.job.status !== job.status) updated = true;
          if (result.job.status === "completed") {
            const completed = { ...job, ...result.job, payload: job.payload || result.job.payload };
            await saveRenderedProduct(completed);
            return completed;
          }
          return { ...job, ...result.job, payload: job.payload };
        } catch (pollError) {
          if (active) setError(pollError.message);
          return job;
        }
      }));
      if (active && updated) setJobs(next);
    }
    if (jobs.length) {
      refreshJobs();
      const timer = setInterval(refreshJobs, 3000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }
    return () => { active = false; };
  }, [jobs, saveRenderedProduct]);

  function startNewProduct() {
    setSelectedFileId("");
    setDraft(blankDraft());
    setSourceFolder(null);
    setMusicFolder(null);
    setLinksFile(null);
    setSourceError("");
    setYoutubeTitle("");
    setYoutubeTags("");
    setYoutubeCategory("");
    setMadeForKids("");
    setPlaylistId("");
    setError("");
    setNotice("");
    setView("editor");
  }

  function openProduct(item) {
    setSelectedFileId(item.id);
    setDraft(item.product);
    setYoutubeTitle(item.product.title.slice(0, 100));
    setYoutubeTags((item.product.tags || []).join(", "));
    setYoutubeCategory(item.product.categoryId || "");
    setMadeForKids(typeof item.product.madeForKids === "boolean" ? String(item.product.madeForKids) : "");
    setError("");
    setNotice("");
    setView("editor");
  }

  async function loadSourceFolder({ folderId, folderName }) {
    setSourceError("");
    setError("");
    setNotice("");
    if (!selectedAccount) throw new Error("Choose the account for the scheduled post first.");
    if (!(selectedAccount.schedule_times || []).length) throw new Error("Add a posting time to the selected account before creating product posts.");
    if (selectedAccount.platform === "youtube" && typeof selectedAccount.default_made_for_kids !== "boolean") {
      throw new Error("Set the YouTube channel’s made-for-kids default before creating product posts.");
    }
    const response = await fetch(`/api/products/drive-folder?folderId=${encodeURIComponent(folderId)}`, {
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not read the selected video folder.");
    if (result.missingNumbers.length) throw new Error(`Missing video number${result.missingNumbers.length === 1 ? "" : "s"} ${result.missingNumbers.join(", ")}.`);
    if (!result.musicCount) throw new Error("Add at least one supported licensed audio track to the selected folder.");
    if ((result.linkFiles || []).length !== 1) throw new Error("Keep exactly one .txt, .csv, or .md file with five affiliate links in the selected folder.");
    const linksResponse = await fetch(`/api/products/links/${encodeURIComponent(result.linkFiles[0].id)}`, { cache: "no-store" });
    const linksResult = await linksResponse.json();
    if (!linksResponse.ok) throw new Error(linksResult.error || "Could not read the five affiliate links.");
    const postCopy = postText(
      selectedAccount.platform === "instagram" ? selectedAccount.default_caption || "" : selectedAccount.default_description || "",
      linksResult.links,
    );
    if (selectedAccount.platform === "instagram" && postCopy.length > 2200) throw new Error("The account caption and five affiliate links exceed Instagram’s 2,200 character limit.");
    if (selectedAccount.platform === "youtube" && postCopy.length > 5000) throw new Error("The account description and five affiliate links exceed YouTube’s 5,000 character limit.");
    const clips = result.clips.map((clip) => ({ driveFileId: clip.driveFileId, name: clip.name }));
    const title = folderName.trim().slice(0, 160) || "Product video";
    setSourceFolder({ id: folderId, name: folderName });
    setDraft({ ...blankDraft(), title, sourceClips: clips, affiliateLinks: linksResult.links });
    setMusicFolder({ id: folderId, name: folderName });
    setLinksFile(result.linkFiles[0]);
    setRendering(true);
    try {
      const renderResponse = await fetch("/api/products/render", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          clipFileIds: clips.map((clip) => clip.driveFileId),
          musicFolderId: folderId,
          scheduleAccount: { platform: selectedAccount.platform, id: selectedAccount.id },
          draft: {
            sourceClips: clips,
            affiliateLinks: linksResult.links,
            caption: selectedAccount.default_caption || "",
            description: selectedAccount.default_description || "",
            tags: selectedAccount.default_tags || [],
            categoryId: selectedAccount.default_category_id || "22",
            madeForKids: selectedAccount.default_made_for_kids ?? null,
          },
        }),
      });
      const renderResult = await renderResponse.json();
      if (!renderResponse.ok) throw new Error(renderResult.error || "Could not queue the product video.");
      setJobs((current) => [renderResult.job, ...current.filter((job) => job.id !== renderResult.job.id)]);
      setNotice(`Rendering started. The finished video will be scheduled on ${selectedAccount.name} at its next open posting time.`);
    } finally {
      setRendering(false);
    }
  }

  async function loadLinksFile(items) {
    const item = items[0];
    if (!item) return;
    setError("");
    try {
      const response = await fetch(`/api/products/links/${encodeURIComponent(item.driveFileId)}`, {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not read affiliate links.");
      setLinksFile({ id: item.driveFileId, name: item.name });
      setDraft((current) => ({ ...current, affiliateLinks: result.links }));
    } catch (loadError) {
      setError(loadError.message);
    }
  }

  async function startRender(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (draft.sourceClips.length !== 5) {
      setError("Choose a folder containing Product (1) through (5), or Products (1) through (5), before rendering.");
      return;
    }
    if (draft.affiliateLinks.length !== 5) {
      setError("Choose a text file containing the five numbered affiliate links.");
      return;
    }
    if (!musicFolder?.id) {
      setError("Choose a Drive folder with music you own or are licensed to use.");
      return;
    }
    setRendering(true);
    try {
      const response = await fetch("/api/products/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          clipFileIds: draft.sourceClips.map((clip) => clip.driveFileId),
          musicFolderId: musicFolder.id,
          draft: {
            sourceClips: draft.sourceClips,
            affiliateLinks: draft.affiliateLinks,
            caption: draft.caption,
            description: draft.description,
            tags: draft.tags,
            categoryId: draft.categoryId,
            madeForKids: draft.madeForKids,
          },
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start the video render.");
      setJobs((current) => [result.job, ...current.filter((job) => job.id !== result.job.id)]);
      setNotice("Render queued. The worker will combine the five clips and add a random music track.");
    } catch (renderError) {
      setError(renderError.message);
    } finally {
      setRendering(false);
    }
  }

  async function saveProduct(event) {
    event.preventDefault();
    if (!selectedProduct) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/products/${encodeURIComponent(selectedProduct.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save product details.");
      const item = { ...result.file, product: result.product };
      setProducts((current) => current.map((existing) => existing.id === item.id ? item : existing));
      setDraft(result.product);
      setNotice("Product details saved to Google Drive.");
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function scheduleProduct(event) {
    event.preventDefault();
    if (!selectedProduct || !selectedAccount) return;
    if (!times.includes(scheduleTime)) {
      setError("Choose one of this account’s configured posting times.");
      return;
    }
    if (selectedAccount.platform === "youtube" && madeForKids === "" &&
        typeof selectedAccount.default_made_for_kids !== "boolean") {
      setError("Choose whether the YouTube video is made for kids.");
      return;
    }
    const caption = postText(draft.caption || selectedAccount.default_caption || "", draft.affiliateLinks);
    const description = postText(draft.description || selectedAccount.default_description || "", draft.affiliateLinks);
    if (selectedAccount.platform === "instagram" && caption.length > 2200) {
      setError("The Instagram caption and affiliate links together exceed 2,200 characters.");
      return;
    }
    if (selectedAccount.platform === "youtube" && description.length > 5000) {
      setError("The YouTube description and affiliate links together exceed 5,000 characters.");
      return;
    }
    const duplicate = (draft.scheduledPosts || []).some((entry) =>
      entry.accountId === selectedAccount.id && entry.platform === selectedAccount.platform,
    );
    if (duplicate) {
      setError("This product has already been scheduled to this account.");
      return;
    }
    setScheduling(true);
    setError("");
    setNotice("");
    try {
      const accountUrl = `/api/${selectedAccount.platform}/accounts/${encodeURIComponent(selectedAccount.id)}/calendar`;
      const postBody = selectedAccount.platform === "instagram"
        ? {
            date: scheduleDate,
            time: scheduleTime,
            media: [{ driveFileId: draft.outputDriveFileId }],
            captionOverride: caption,
          }
        : {
            date: scheduleDate,
            time: scheduleTime,
            driveFileId: draft.outputDriveFileId,
            title: (youtubeTitle.trim() || draft.title).replace(/[<>]/g, "").slice(0, 100),
            descriptionOverride: description,
            tags: youtubeTags.trim()
              ? parseYouTubeTags(youtubeTags)
              : selectedAccount.default_tags || [],
            categoryId: youtubeCategory || selectedAccount.default_category_id || "22",
            madeForKids: madeForKids === ""
              ? selectedAccount.default_made_for_kids
              : madeForKids === "true",
            ...(playlistId.trim() ? { playlistId: playlistId.trim() } : {}),
          };
      const response = await fetch(accountUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(postBody),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not schedule this product.");

      const entry = {
        platform: selectedAccount.platform,
        accountId: selectedAccount.id,
        accountName: selectedAccount.name,
        date: scheduleDate,
        time: scheduleTime,
        scheduledAt: result.scheduledAt,
        postId: result.id,
      };
      const updatedProduct = {
        ...draft,
        tags: selectedAccount.platform === "youtube"
          ? (youtubeTags.trim() ? parseYouTubeTags(youtubeTags) : selectedAccount.default_tags || [])
          : draft.tags,
        categoryId: selectedAccount.platform === "youtube"
          ? youtubeCategory || selectedAccount.default_category_id || "22"
          : draft.categoryId,
        madeForKids: selectedAccount.platform === "youtube"
          ? (madeForKids === "" ? selectedAccount.default_made_for_kids : madeForKids === "true")
          : draft.madeForKids,
        scheduledPosts: [...(draft.scheduledPosts || []), entry],
      };
      setDraft(updatedProduct);
      const saveResponse = await fetch(`/api/products/${encodeURIComponent(selectedProduct.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedProduct),
      });
      const saveResult = await saveResponse.json();
      if (!saveResponse.ok) {
        setError(`The post was queued, but its schedule could not be saved to the product: ${saveResult.error || "Try saving the product again."}`);
        return;
      }
      const item = { ...saveResult.file, product: saveResult.product };
      setProducts((current) => current.map((existing) => existing.id === item.id ? item : existing));
      setDraft(saveResult.product);
      setNotice(`Scheduled on ${selectedAccount.name} for ${scheduleDate} at ${scheduleTime}.`);
    } catch (scheduleError) {
      setError(scheduleError.message);
    } finally {
      setScheduling(false);
    }
  }

  const cells = dateCells(month);
  const futureJobs = jobs.filter((job) => job.status === "queued" || job.status === "processing");
  const rendered = draft.outputDriveFileId;
  const accountAlreadyScheduled = Boolean(selectedAccount &&
    (draft.scheduledPosts || []).some((entry) =>
      entry.accountId === selectedAccount.id && entry.platform === selectedAccount.platform,
    ));

  return (
    <main className="dashboard-page content-studio-page products-studio-page">
      <DashboardHeader email={email} onError={setError} />
      <section className="workspace-heading content-workspace-heading">
        <div>
          <a className="content-back-link" href="/dashboard">← Back to dashboard</a>
          <p className="eyebrow">PRODUCT CONTENT STUDIO</p>
          <h1>Products</h1>
          <p className="intro">Choose a Drive folder to combine five clips and automatically schedule the finished video.</p>
        </div>
        <div className="content-page-actions">
          <button className="secondary-button" type="button" onClick={() => setView("calendar")}>Calendar</button>
        </div>
      </section>

      {error && <p className="error-message dashboard-message" role="alert">{error}</p>}
      {notice && <p className="success-message dashboard-message" role="status">{notice}</p>}
      <p className="products-setup-note">
        Select a folder with five numbered videos, exactly one five-link text file, and licensed audio tracks. The video is scheduled on the selected account’s next open posting time.
        Rendering requires the Supabase migration and worker described in <code>worker/products/README.md</code>.
      </p>
      {loading ? (
        <p className="content-storage-note products-loading">Loading products from Google Drive…</p>
      ) : view === "calendar" ? (
        <section className="content-calendar-panel products-calendar-panel">
          <div className="content-calendar-toolbar">
            <div>
              <h2>Product calendar</h2>
              <p>Scheduled product videos across your connected accounts.</p>
            </div>
            <div className="content-calendar-controls">
              <label className="products-account-picker">
                Account
                <select value={accountId} onChange={(event) => setAccountId(event.target.value)} disabled={!accounts.length}>
                  {!accounts.length && <option value="">Connect an account first</option>}
                  {accounts.map((account) => <option value={account.id} key={accountKey(account)}>{account.platform === "instagram" ? "Instagram" : "YouTube"} · {account.name}</option>)}
                </select>
              </label>
              <DrivePicker
                folderName={sourceFolder?.name}
                onFolderSelected={(folder) => loadSourceFolder(folder).catch((folderError) => setError(folderError.message))}
              />
              <button className="calendar-nav-button" type="button" aria-label="Previous month" onClick={() => setMonth((value) => shiftMonth(value, -1))}>‹</button>
              <strong>{monthLabel(month)}</strong>
              <button className="calendar-nav-button" type="button" aria-label="Next month" onClick={() => setMonth((value) => shiftMonth(value, 1))}>›</button>
            </div>
          </div>
          <div className={`calendar-grid products-calendar-grid week-count-${cells.length / 7}`} role="grid" aria-label={monthLabel(month)}>
            {WEEKDAYS.map((day) => <div className="calendar-weekday" role="columnheader" key={day}>{day}</div>)}
            {cells.map((day, index) => {
              if (!day) return <div className="calendar-empty-cell" role="gridcell" key={`empty-${index}`} />;
              const date = `${month}-${String(day).padStart(2, "0")}`;
              const events = eventsByDate.get(date) || [];
              return (
                <div className="calendar-day products-calendar-day" role="gridcell" key={date}>
                  <span className="calendar-day-number">{day}</span>
                  {events.map(({ product, scheduled }) => (
                    <button className="products-calendar-event" type="button" key={`${product.id}-${scheduled.postId}`} onClick={() => openProduct(product)}>
                      <strong>{product.product.title}</strong>
                      <span>{scheduled.platform} · {scheduled.accountName}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
          {!products.length && <p className="content-list-empty">No product videos yet. Choose a Drive folder above to create and schedule one.</p>}
          {futureJobs.length > 0 && (
            <p className="products-render-status" role="status">
              {futureJobs.length} render job{futureJobs.length === 1 ? "" : "s"} {futureJobs.some((job) => job.status === "processing") ? "processing" : "queued"}.
            </p>
          )}
          {jobs.filter((job) => job.status === "failed").map((job) => (
            <p className="error-message" key={job.id}>
              {job.payload?.title || "Product"} render failed: {job.error_message || "Check the worker logs."}
            </p>
          ))}
        </section>
      ) : (
        <div className="content-studio-layout products-editor-layout">
          <aside className="content-story-list products-list">
            <div className="content-list-heading">
              <div><h2>Saved products</h2><p>{products.length} in Google Drive</p></div>
            </div>
            {products.length ? (
              <div className="content-story-items">
                {products.map((item) => (
                  <button
                    className={`content-story-item${item.id === selectedFileId ? " is-active" : ""}`}
                    type="button"
                    key={item.id}
                    onClick={() => openProduct(item)}
                  >
                    <strong>{item.product.title}</strong>
                    <span>{item.product.scheduledPosts?.length || 0} scheduled post(s)</span>
                    <small>{item.name}</small>
                  </button>
                ))}
              </div>
            ) : <div className="content-list-empty">No products saved yet.</div>}
            {jobs.filter((job) => job.status === "failed").map((job) => (
              <p className="error-message" key={job.id}>Render failed: {job.error_message || "Check the worker logs."}</p>
            ))}
          </aside>

          <div className="content-story-editor products-editor">
            <div className="content-editor-heading">
              <div>
                <p className="eyebrow">{selectedProduct ? "EDIT PRODUCT" : "NEW PRODUCT"}</p>
                <h2>{selectedProduct ? draft.title || "Edit product" : "Create a product video"}</h2>
              </div>
              <div className="content-editor-actions">
                {selectedProduct && (
                  <button className="primary-button content-save-button" type="button" onClick={saveProduct} disabled={saving}>
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                )}
              </div>
            </div>

            {futureJobs.length > 0 && (
              <p className="products-render-status" role="status">
                {futureJobs.map((job) => `${job.payload?.title || "Product"}: ${job.status}`).join(" · ")}
              </p>
            )}

            <label className="content-field">
              Product name
              <input value={draft.title} maxLength={160} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Name this product video" required />
            </label>

            {!selectedProduct && (
              <>
                <section className="products-input-card">
                  <div className="content-scenes-heading">
                    <div><h3>Five source videos</h3><p>Choose a Drive folder containing numbered Product (1) through (5) videos. “Products” also works.</p></div>
                  </div>
                  <DrivePicker
                    folderName={sourceFolder?.name}
                    onFolderSelected={loadSourceFolder}
                  />
                  {sourceError && <p className="error-message" role="alert">{sourceError}</p>}
                  {draft.sourceClips.length > 0 && (
                    <ol className="products-numbered-list">
                      {draft.sourceClips.map((clip, index) => <li key={clip.driveFileId}>Product ({index + 1}) · {clip.name}</li>)}
                    </ol>
                  )}
                  <p className="setup-hint">Five source clips must total 500 MB or less. Their original audio will be muted.</p>
                </section>

                <section className="products-input-card">
                  <div className="content-scenes-heading">
                    <div><h3>Licensed music</h3><p>A random supported audio track will be selected from this folder for each render.</p></div>
                  </div>
                  <DrivePicker
                    folderName={musicFolder?.name}
                    onFolderSelected={(folder) => setMusicFolder({ id: folder.folderId, name: folder.folderName })}
                  />
                  <p className="setup-hint">Use only music you own or are licensed to publish. The worker mixes it into the video.</p>
                </section>

                <section className="products-input-card">
                  <div className="content-scenes-heading">
                    <div><h3>Affiliate links</h3><p>Each line maps to the matching numbered clip.</p></div>
                  </div>
                  <DriveMediaPicker
                    onSelected={loadLinksFile}
                    disabled={rendering}
                    multiple={false}
                    textOnly
                  />
                  {linksFile && <p className="products-file-label">Loaded from {linksFile.name}</p>}
                  {draft.affiliateLinks.length > 0 && (
                    <ol className="products-numbered-list products-links-list">
                      {draft.affiliateLinks.map((link, index) => <li key={`${index}-${link}`}>Product ({index + 1}) · <a href={link} target="_blank" rel="noreferrer">{link}</a></li>)}
                    </ol>
                  )}
                </section>
              </>
            )}

            {selectedProduct && (
              <section className="products-input-card">
                <p className="content-storage-note">Finished video: {draft.outputDriveFileName} · original audio was muted during rendering.</p>
                <h3>Numbered source clips and affiliate links</h3>
                <ol className="products-numbered-list products-links-list">
                  {draft.sourceClips.map((clip, index) => (
                    <li key={clip.driveFileId}>
                      Product ({index + 1}) · {clip.name} · <a href={draft.affiliateLinks[index]} target="_blank" rel="noreferrer">{draft.affiliateLinks[index]}</a>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <label className="content-field">
              Instagram caption
              <textarea rows={4} maxLength={2200} value={draft.caption} onChange={(event) => setDraft((current) => ({ ...current, caption: event.target.value }))} placeholder="Optional caption. The five affiliate URLs are appended when scheduling." />
            </label>
            <label className="content-field">
              YouTube description
              <textarea rows={4} maxLength={5000} value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} placeholder="Optional description. The five affiliate URLs are appended when scheduling." />
            </label>
            {!selectedProduct && (
              <>
                <p className="products-link-note">Instagram caption links are usually not clickable. YouTube description links are clickable.</p>
                <button className="primary-button products-render-button" type="button" onClick={startRender} disabled={rendering || !draft.title.trim()}>
                  {rendering ? "Queueing render…" : "Render five clips"}
                </button>
              </>
            )}

            {selectedProduct && (
              <section className="products-schedule-card">
                <div className="content-scenes-heading">
                  <div><h3>Schedule this video</h3><p>Choose a connected account and one of its configured posting times.</p></div>
                </div>
                {!accounts.length ? <p className="empty-copy">Connect an Instagram or YouTube account before scheduling.</p> : (
                  <form className="products-schedule-form" onSubmit={scheduleProduct}>
                    <label className="content-field">
                      Account
                      <select value={accountId} onChange={(event) => setAccountId(event.target.value)} required>
                        {accounts.map((account) => <option value={account.id} key={accountKey(account)}>{account.platform === "instagram" ? "Instagram" : "YouTube"} · {account.name}</option>)}
                      </select>
                    </label>
                    <div className="products-schedule-row">
                      <label className="content-field">Date<input type="date" value={scheduleDate} onChange={(event) => setScheduleDate(event.target.value)} required /></label>
                      <label className="content-field">
                        Posting time
                        <select value={scheduleTime} onChange={(event) => setScheduleTime(event.target.value)} required>
                          <option value="">Choose time</option>
                          {times.map((time) => <option value={time} key={time}>{time}</option>)}
                        </select>
                      </label>
                    </div>
                    {selectedAccount?.platform === "youtube" && (
                      <>
                        <label className="content-field">YouTube title<input maxLength={100} value={youtubeTitle || draft.title.slice(0, 100)} onChange={(event) => setYoutubeTitle(event.target.value)} required /></label>
                        <label className="content-field">
                          YouTube tags (comma-separated)
                                  <input value={youtubeTags} onChange={(event) => setYoutubeTags(event.target.value)} placeholder={selectedAccount?.default_tags?.join(", ") || "product, review, shopping"} />
                        </label>
                        <label className="content-field">
                          YouTube category
                          <select value={youtubeCategory} onChange={(event) => setYoutubeCategory(event.target.value)}>
                            <option value="">Use channel default ({YOUTUBE_CATEGORIES.find((category) => category.id === selectedAccount?.default_category_id)?.title || "People & Blogs"})</option>
                            {YOUTUBE_CATEGORIES.map((category) => <option value={category.id} key={category.id}>{category.title}</option>)}
                          </select>
                        </label>
                        <label className="content-field">
                          Made for kids
                          <select value={madeForKids || (typeof selectedAccount?.default_made_for_kids === "boolean" ? String(selectedAccount.default_made_for_kids) : "")} onChange={(event) => setMadeForKids(event.target.value)} required>
                            <option value="">Choose audience</option>
                            <option value="false">No, not made for kids</option>
                            <option value="true">Yes, made for kids</option>
                          </select>
                        </label>
                        <label className="content-field">YouTube playlist ID (optional)<input value={playlistId} onChange={(event) => setPlaylistId(event.target.value)} placeholder="Playlist ID" /></label>
                      </>
                    )}
                    <button className="primary-button content-save-button" type="submit" disabled={scheduling || !rendered || accountAlreadyScheduled || !times.length}>
                      {scheduling ? "Scheduling…" : accountAlreadyScheduled ? "Already scheduled to this account" : "Schedule product"}
                    </button>
                  </form>
                )}
                {(draft.scheduledPosts || []).length > 0 && (
                  <div className="products-scheduled-list">
                    <h4>Scheduled accounts</h4>
                    {draft.scheduledPosts.map((entry) => (
                      <p key={`${entry.platform}:${entry.accountId}`}>{entry.platform} · {entry.accountName} · {entry.date} at {entry.time}</p>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
