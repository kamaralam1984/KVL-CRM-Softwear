// What a team member may attach to a WhatsApp reply — shared by the upload API (authoritative check) and the
// chat composer (early feedback + the file picker's accept list). Client-safe: no server imports.

/** mime → file extension. The extension decides how the provider sends it
 *  (lib/messaging/whatsappProviders.ts mediaKind: jpg/png/webp image, mp4/3gp video, anything else a document). */
export const UPLOAD_TYPES: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/3gpp": "3gp",
  "application/pdf": "pdf",
  "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt", "text/csv": "csv",
};

/** Same cap as stored inbound media (lib/whatsapp/media.ts MAX_MEDIA_BYTES). */
export const UPLOAD_MAX_BYTES = 16 * 1024 * 1024;

export const UPLOAD_ACCEPT = Object.keys(UPLOAD_TYPES).join(",");
