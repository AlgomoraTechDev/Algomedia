import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import { getDriveAccessToken } from "../../../../lib/google/drive";
import {
  getProduct,
  updateProduct,
  verifyProductVideo,
} from "../../../../lib/google/drive-products";
import { normalizeProduct, validateProduct } from "../../../../lib/products";

export async function PATCH(request, context) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { fileId } = await context.params;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const validationError = validateProduct(body);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

  try {
    const token = await getDriveAccessToken(user.id);
    const existing = await getProduct(token, fileId);
    const output = await verifyProductVideo(token, body.outputDriveFileId.trim());
    if (existing.outputDriveFileId !== body.outputDriveFileId.trim()) {
      return NextResponse.json({ error: "The rendered video cannot be changed after this product is saved." }, { status: 409 });
    }
    const product = normalizeProduct({
      ...body,
      outputDriveFileName: output.name,
      createdAt: existing.createdAt,
    });
    const file = await updateProduct(token, fileId, product);
    return NextResponse.json({ file, product });
  } catch (error) {
    console.error("Could not update an Algomedia product.", error);
    if (error.status === 404) {
      return NextResponse.json({ error: "This product was not found in your Google Drive." }, { status: 404 });
    }
    return NextResponse.json(
      { error: error.message || "Could not update this product in Google Drive." },
      { status: error.status === 401 ? 401 : 502 },
    );
  }
}
