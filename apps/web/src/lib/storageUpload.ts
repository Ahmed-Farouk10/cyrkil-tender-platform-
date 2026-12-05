import {
  BffHttpError,
  getUploadCapability,
  requestUploadUrl,
  type StoredUploadRequest,
  type UploadTicket,
  uploadDocumentVersion,
  uploadFromStorage,
  uploadTenderDocument,
  uploadVersionFromStorage,
} from "@/lib/bffClient";
import { sha256Hex } from "@/lib/sha256";
import type { DocumentUploadResult, DocumentVersionItem } from "@/lib/types";

export type ProgressHandler = (fraction: number) => void;

/** PUTs the file to its signed URL and reports progress from 0 to 1. The Content-Type must be the one signed. */
export function putToStorage(ticket: UploadTicket, file: File, onProgress: ProgressHandler): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", ticket.upload_url);
    xhr.setRequestHeader("Content-Type", ticket.content_type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`The file was not accepted by storage (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("The file could not be sent. Check the connection and try again."));
    xhr.send(file);
  });
}

/** Puts the file in storage and returns what core-api needs to read it back. Used by both document paths. */
async function stageInStorage(
  tenderId: string,
  file: File,
  maxBytes: number,
  onProgress: ProgressHandler
): Promise<StoredUploadRequest> {
  if (file.size > maxBytes) {
    throw new BffHttpError(413, { code: "DOCUMENT_TOO_LARGE", message: "The file is too large." }, null);
  }
  const [sha256, ticket] = await Promise.all([
    sha256Hex(file),
    requestUploadUrl(tenderId, file.name, file.size, crypto.randomUUID()),
  ]);
  onProgress(0);
  await putToStorage(ticket, file, onProgress);
  return { key: ticket.key, filename: file.name, sha256 };
}

/**
 * Sends a new tender document. With R2 configured the file goes straight to storage, whatever its size;
 * without it the file takes the direct route, which is limited to 4 MB.
 */
export async function uploadTenderFile(
  tenderId: string,
  file: File,
  onProgress: ProgressHandler = () => {}
): Promise<DocumentUploadResult> {
  const capability = await getUploadCapability(tenderId);
  if (capability.storage_max_bytes === null) return uploadTenderDocument(tenderId, file);
  const stored = await stageInStorage(tenderId, file, capability.storage_max_bytes, onProgress);
  return uploadFromStorage(tenderId, stored, crypto.randomUUID());
}

/** Records a file as the next version of a document, through storage when R2 is configured. */
export async function uploadVersionFile(
  tenderId: string,
  documentId: string,
  file: File,
  changeNote: string,
  onProgress: ProgressHandler = () => {}
): Promise<DocumentVersionItem> {
  const capability = await getUploadCapability(tenderId);
  if (capability.storage_max_bytes === null) {
    return uploadDocumentVersion(tenderId, documentId, file, changeNote, crypto.randomUUID());
  }
  const stored = await stageInStorage(tenderId, file, capability.storage_max_bytes, onProgress);
  return uploadVersionFromStorage(tenderId, documentId, { ...stored, change_note: changeNote }, crypto.randomUUID());
}
