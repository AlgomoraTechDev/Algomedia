"use client";

import { useEffect, useState } from "react";
import { loadPickerScript } from "./drive-picker";

const DEFAULT_PICKER_MIME_TYPES = "image/jpeg,video/mp4,video/quicktime";
const VIDEO_PICKER_MIME_TYPES = "video/mp4,video/quicktime";
const IMAGE_PICKER_MIME_TYPES = "image/jpeg,image/png,image/webp";
const TEXT_PICKER_MIME_TYPES = "text/plain,text/csv,text/markdown";

export default function DriveMediaPicker({
  onSelected,
  disabled,
  multiple = true,
  videoOnly = false,
  imageOnly = false,
  textOnly = false,
}) {
  const [pickerReady, setPickerReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY;
  const appId = process.env.NEXT_PUBLIC_GOOGLE_APP_ID;
  const isConfigured = Boolean(clientId && apiKey && appId);

  useEffect(() => {
    if (!isConfigured) return undefined;
    let active = true;
    loadPickerScript()
      .then(
        () =>
          new Promise((resolve, reject) => {
            window.gapi.load("picker", {
              callback: resolve,
              onerror: () => reject(new Error("Unable to initialize Google Picker.")),
            });
          }),
      )
      .then(() => {
        if (active) setPickerReady(true);
      })
      .catch((pickerError) => {
        if (active) setError(pickerError.message);
      });

    return () => {
      active = false;
    };
  }, [isConfigured]);

  async function chooseMedia() {
    setError("");
    setLoading(true);
    try {
      const tokenResponse = await fetch("/api/drive/access-token", {
        cache: "no-store",
      });
      const tokenResult = await tokenResponse.json();
      if (!tokenResponse.ok) {
        throw new Error(tokenResult.error || "Connect Google Drive first.");
      }
      if (!pickerReady) throw new Error("Google Picker is still loading.");

      const mediaView = new window.google.picker.DocsView(
        window.google.picker.ViewId.DOCS,
      );
      mediaView
        .setIncludeFolders(false)
        .setMimeTypes(
          videoOnly
            ? VIDEO_PICKER_MIME_TYPES
            : imageOnly
              ? IMAGE_PICKER_MIME_TYPES
                : textOnly
                  ? TEXT_PICKER_MIME_TYPES
                  : DEFAULT_PICKER_MIME_TYPES,
        );

      const pickerBuilder = new window.google.picker.PickerBuilder()
        .setDeveloperKey(apiKey)
        .setAppId(appId)
        .setOAuthToken(tokenResult.accessToken)
        .setOrigin(window.location.origin)
        .addView(mediaView)
        .setCallback((data) => {
          if (data.action !== window.google.picker.Action.PICKED) return;
          const selected = (data.docs || []).map((file) => ({
            driveFileId: file.id,
            name: file.name || file.title || "Drive media",
            mimeType: file.mimeType || "",
          }));
          onSelected(selected);
          setLoading(false);
        });
      if (multiple) pickerBuilder.enableFeature(window.google.picker.Feature.MULTISELECT_ENABLED);
      const picker = pickerBuilder.build();

      picker.setVisible(true);
      setLoading(false);
    } catch (pickerError) {
      setError(pickerError.message);
      setLoading(false);
    }
  }

  return (
    <div className="media-picker-control">
      {!isConfigured && (
        <p className="setup-hint">
          Add the Google Picker values from <code>.env.example</code>.
        </p>
      )}
      {error && <p className="error-message" role="alert">{error}</p>}
      <button
        className="secondary-button"
        type="button"
        onClick={chooseMedia}
        disabled={!isConfigured || !pickerReady || loading || disabled}
      >
        {loading ? "Opening Google Drive…" : "Choose from Google Drive"}
      </button>
      <p className="setup-hint">
        {videoOnly
          ? "Choose one MP4 or MOV video for this YouTube post."
          : imageOnly
            ? "Choose one JPEG, PNG, or WebP character reference image."
            : textOnly
              ? "Choose one plain-text, CSV, or Markdown file containing five HTTPS links, one per line."
              : "JPEG photos and MP4/MOV videos; select up to 10 for a carousel."}
      </p>
    </div>
  );
}
