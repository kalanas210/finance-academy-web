import { NextResponse } from "next/server";
import { open } from "@/lib/storage";

/**
 * Serving a teacher's profile photo.
 *
 * These are public, so there is no auth check, but they still go through a
 * route rather than living in web/public/. Two reasons: uploads and source
 * control should not share a directory, and when the storage adapter becomes
 * an object store this route changes to a redirect while every page that
 * references a photo stays exactly as it is.
 *
 * The key is validated inside the storage layer, which refuses anything that
 * is not `<prefix>/<uuid><ext>`, so a crafted path cannot walk the disk.
 */

const TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export async function GET(_request: Request, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;

  /* The route carries one segment, so the "profiles/" prefix is re-added here
     rather than being spelled out in every href. */
  const file = await open("public", `profiles/${key}`);
  if (!file) return new NextResponse(null, { status: 404 });

  const extension = key.split(".").pop()?.toLowerCase() ?? "";

  return new NextResponse(file.body, {
    headers: {
      "Content-Type": TYPES[extension] ?? "application/octet-stream",
      "Content-Length": String(file.size),
      /* The filename is a uuid that changes whenever the photo does, so this
         can be cached hard and forever. */
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
