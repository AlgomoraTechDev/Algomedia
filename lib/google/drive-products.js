import "server-only";
import { randomUUID } from "node:crypto";
import { getDriveFileMetadata } from "./drive";
import { validateProduct } from "../products";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const PRODUCT_FOLDER_PROPERTY = "folder";
const PRODUCT_FILE_PROPERTY = "product";
const GOOGLE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

export async function listProducts(accessToken) {
  const folderId = await getProductsFolderId(accessToken);
  const url = new URL(`${DRIVE_API}/files`);
  url.search = new URLSearchParams({
    q: `'${folderId}' in parents and appProperties has { key='algomediaProduct' and value='${PRODUCT_FILE_PROPERTY}' } and trashed = false`,
    fields: "files(id,name,modifiedTime,appProperties)",
    pageSize: "1000",
    orderBy: "modifiedTime desc",
  }).toString();
  const result = await driveRequest(url, accessToken);
  const products = [];
  const files = result.files || [];
  for (let index = 0; index < files.length; index += 5) {
    const batch = await Promise.all(files.slice(index, index + 5).map(async (file) => {
      const product = await readProduct(accessToken, file.id);
      const validationError = validateProduct(product);
      if (validationError) {
        throw new Error(`The Drive product "${file.name}" has invalid saved data: ${validationError}`);
      }
      return {
        id: file.id,
        name: file.name,
        modifiedTime: file.modifiedTime || null,
        product,
      };
    }));
    products.push(...batch);
  }
  return products;
}

export async function getProduct(accessToken, fileId) {
  await getOwnedProductMetadata(accessToken, fileId);
  return readProduct(accessToken, fileId);
}

export async function verifyProductVideo(accessToken, fileId) {
  const file = await getDriveFileMetadata(accessToken, fileId);
  if (file.trashed || file.mimeType !== "video/mp4") {
    const error = new Error("The rendered product video is missing or is not an MP4.");
    error.status = 400;
    throw error;
  }
  if (Number(file.size || 0) > 500 * 1024 * 1024) {
    const error = new Error("The rendered product video exceeds the 500 MB upload limit.");
    error.status = 400;
    throw error;
  }
  return file;
}

export async function createProduct(accessToken, product) {
  const folderId = await getProductsFolderId(accessToken);
  const metadata = {
    name: `${safeFileName(product.title)}.json`,
    mimeType: "application/json",
    parents: [folderId],
    appProperties: { algomediaProduct: PRODUCT_FILE_PROPERTY },
  };
  const file = await uploadJson(accessToken, metadata, product);
  return { id: file.id, name: file.name, modifiedTime: file.modifiedTime || null };
}

export async function updateProduct(accessToken, fileId, product) {
  await getOwnedProductMetadata(accessToken, fileId);
  const file = await uploadJson(
    accessToken,
    {
      name: `${safeFileName(product.title)}.json`,
      appProperties: { algomediaProduct: PRODUCT_FILE_PROPERTY },
    },
    product,
    `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}`,
    "PATCH",
  );
  return { id: file.id, name: file.name, modifiedTime: file.modifiedTime || null };
}

async function readProduct(accessToken, fileId) {
  const url = new URL(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set("alt", "media");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) throw driveError(text, response.status, "Could not read the product file.");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("A Drive product file is not valid JSON.");
  }
}

async function getProductsFolderId(accessToken) {
  const url = new URL(`${DRIVE_API}/files`);
  url.search = new URLSearchParams({
    q: `mimeType = '${GOOGLE_FOLDER_MIME_TYPE}' and appProperties has { key='algomediaProduct' and value='${PRODUCT_FOLDER_PROPERTY}' } and trashed = false`,
    fields: "files(id)",
    pageSize: "1",
  }).toString();
  const result = await driveRequest(url, accessToken);
  if (result.files?.[0]?.id) return result.files[0].id;

  const response = await fetch(`${DRIVE_API}/files?fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Algomedia Products",
      mimeType: GOOGLE_FOLDER_MIME_TYPE,
      appProperties: { algomediaProduct: PRODUCT_FOLDER_PROPERTY },
    }),
    cache: "no-store",
  });
  const folder = await readDriveJson(response, "Could not create the Algomedia Products folder.");
  if (!folder.id) throw new Error("Google Drive did not return the Products folder ID.");
  return folder.id;
}

async function getOwnedProductMetadata(accessToken, fileId) {
  const url = new URL(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`);
  url.search = new URLSearchParams({ fields: "id,name,mimeType,appProperties,trashed" }).toString();
  const file = await driveRequest(url, accessToken);
  if (
    file.trashed ||
    file.mimeType !== "application/json" ||
    file.appProperties?.algomediaProduct !== PRODUCT_FILE_PROPERTY
  ) {
    const error = new Error("This file is not an Algomedia product document.");
    error.status = 404;
    throw error;
  }
  return file;
}

async function uploadJson(
  accessToken,
  metadata,
  product,
  endpoint = `${DRIVE_UPLOAD_API}/files`,
  method = "POST",
) {
  const boundary = `algomedia_${randomUUID().replace(/-/g, "")}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(product),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    uploadType: "multipart",
    fields: "id,name,modifiedTime",
  }).toString();
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
    cache: "no-store",
  });
  return readDriveJson(response, "Could not save this product to Google Drive.");
}

async function driveRequest(url, accessToken) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  return readDriveJson(response, "Google Drive request failed.");
}

async function readDriveJson(response, fallbackMessage) {
  const text = await response.text();
  let result = {};
  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error("Google Drive returned an invalid response.");
    }
  }
  if (!response.ok) throw driveError(text, response.status, fallbackMessage, result);
  return result;
}

function driveError(text, status, fallbackMessage, parsed = null) {
  let result = parsed;
  if (!result && text) {
    try {
      result = JSON.parse(text);
    } catch {}
  }
  const error = new Error(result?.error?.message || fallbackMessage);
  error.status = status;
  return error;
}

function safeFileName(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim().slice(0, 120) || "Product";
}
