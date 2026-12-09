import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { File } from '../modules/files/file.model.js';

// All file handling goes through these functions. Files remain private under UPLOAD_DIR.
function absolutePath(storageKey) {
  return path.join(env.UPLOAD_DIR, storageKey);
}

// Save an uploaded file and its scoped database record.
// If the database write fails, remove the bytes so an orphaned upload is not left behind.
// Returns the File document; store its _id on your record (e.g. student.photo = file._id).
export async function save(req, uploaded, session, instituteIdOverride = null, metadata = {}) {
  const { tenantId, instituteId: scopedInstituteId } = req.scope;
  const instituteId = instituteIdOverride || scopedInstituteId;

  if (!instituteId) {
    throw new Error('Institute ID is required to save a file');
  }

  const storageKey = `${tenantId}/${instituteId}/${crypto.randomUUID()}`;
  const filePath = absolutePath(storageKey);

  await fsp.mkdir(path.dirname(filePath), { recursive: true });

  try {
    await fsp.writeFile(filePath, uploaded.buffer);
    const [file] = await File.create(
      [
        {
          tenantId,
          instituteId,
          storageKey,
          originalName: uploaded.originalname || '',
          mimeType: uploaded.mimetype,
          size: uploaded.size,
          ...(metadata.purpose ? { purpose: metadata.purpose } : {}),
          ...(metadata.studentId ? { studentId: metadata.studentId } : {}),
          createdBy: req.user.id,
        },
      ],
      session ? { session } : undefined,
    );

    return file;
  } catch (error) {
    await fsp.rm(filePath, { force: true }).catch(() => {});
    throw error;
  }
}

// Open a saved file for reading. The caller must look up the File using scoped(req).
export function getStream(file) {
  return fs.createReadStream(absolutePath(file.storageKey));
}

// Delete the bytes and the scoped database record.
export async function remove(file) {
  await fsp.rm(absolutePath(file.storageKey), { force: true });
  await File.deleteOne({ tenantId: file.tenantId, instituteId: file.instituteId, _id: file._id });
}
