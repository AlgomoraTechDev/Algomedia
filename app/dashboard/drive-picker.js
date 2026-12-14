"use client";

import { useEffect, useState } from "react";

const GOOGLE_API_SCRIPT = "https://apis.google.com/js/api.js";

export function loadPickerScript() {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById("google-picker-api");
    if (existing) {
      if (existing.dataset.loaded === "true") {
        resolve();
      } else {
        existing.addEventListener("load", resolve, { once: true });
        existing.addEventListener(
          "error",
          () => reject(new Error("Unable to load Google Picker.")),
          { once: true },
        );
      }
      return;
    }

    const script = document.createElement("script");
    script.id = "google-picker-api";
    script.src = GOOGLE_API_SCRIPT;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error("Unable to load Google Picker."));
    document.head.appendChild(script);
  });
}

export default function DrivePicker({
  accountId,
  folderName,
  folderEndpoint,
  onFolderSaved,
  onFolderSelected,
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

  async function handleChooseFolder() {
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

      const folderView = new window.google.picker.DocsView(
        window.google.picker.ViewId.FOLDERS,
      );
      folderView.setSelectFolderEnabled(true);
      folderView.setIncludeFolders(true);

      const picker = new window.google.picker.PickerBuilder()
        .setDeveloperKey(apiKey)
        .setAppId(appId)
        .setOAuthToken(tokenResult.accessToken)
        .setOrigin(window.location.origin)
        .addView(folderView)
        .setCallback(async (data) => {
          if (data.action !== window.google.picker.Action.PICKED) return;
          const [folder] = data.docs || [];
          if (!folder) return;

          setLoading(true);
          try {
            if (onFolderSelected) {
              await onFolderSelected({
                folderId: folder.id,
                folderName: folder.name || folder.title || "Google Drive folder",
              });
              return;
            }
            const response = await fetch(
              folderEndpoint || `/api/instagram/accounts/${encodeURIComponent(accountId)}/folder`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  folderId: folder.id,
                  folderName: folder.name || folder.title || "Google Drive folder",
                }),
              },
            );
            const result = await response.json();
            if (!response.ok) {
              throw new Error(result.error || "Could not queue folder videos.");
            }
            await onFolderSaved(result);
          } catch (saveError) {
            setError(saveError.message);
          } finally {
            setLoading(false);
          }
        })
        .build();

      picker.setVisible(true);
      setLoading(false);
    } catch (pickerError) {
      setError(pickerError.message);
      setLoading(false);
    }
  }

  return (
    <div className="folder-control">
      {folderName ? (
        <p className="folder-current">
          <strong>Current selection</strong>
          <span>{folderName}</span>
        </p>
      ) : (
        <p className="folder-current">No Drive folder assigned yet.</p>
      )}
      {!isConfigured && (
        <p className="setup-hint">
          Add the Google Picker values from <code>.env.example</code>.
        </p>
      )}
      {error && (
        <p className="error-message" role="alert">
          {error}
        </p>
      )}
      <button
        className="secondary-button"
        type="button"
        onClick={handleChooseFolder}
        disabled={!isConfigured || !pickerReady || loading}
      >
        {loading
          ? "Loading folder picker..."
          : folderName
            ? onFolderSelected ? "Change folder" : "Change Drive folder"
            : onFolderSelected ? "Choose folder" : "Choose Drive folder"}
      </button>
    </div>
  );
}
