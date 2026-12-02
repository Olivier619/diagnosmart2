export const ACCEPTED_FILE_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.heic',
  '.heif',
  '.docx',
  '.txt',
  '.md',
  '.csv',
  '.json'
];

export const DESKTOP_ACCEPT_ATTR =
  'application/pdf,image/*,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv,application/json,.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.docx,.txt,.md,.csv,.json';

export const MAX_FILES = 3;
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const VERCEL_SAFE_TOTAL_BYTES = 4.2 * 1024 * 1024;

const TARGET_IMAGE_MAX_DIMENSION = 1800;
const TARGET_IMAGE_MAX_BYTES = 950 * 1024;

const ACCEPTED_MIME_PREFIXES = ['image/', 'text/'];
const ACCEPTED_MIME_EXACT = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/json',
  'application/csv',
  'application/x-csv'
]);

const MIME_TO_EXTENSION: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/csv': '.csv',
  'application/json': '.json'
};

async function sniffMimeFromMagicBytes(file: File): Promise<string | null> {
  try {
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (header.length >= 5 && header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46 && header[4] === 0x2d) {
      return 'application/pdf';
    }
    if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
      return 'image/jpeg';
    }
    if (header.length >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
      return 'image/png';
    }
    if (
      header.length >= 12 &&
      header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46 &&
      header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (header.length >= 4 && header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04) {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
  } catch {
    // Ignore read errors
  }
  return null;
}

export function isSupportedFile(file: File): boolean {
  const lowerName = (file.name || '').toLowerCase();
  if (ACCEPTED_FILE_EXTENSIONS.some(ext => lowerName.endsWith(ext))) {
    return true;
  }

  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (!mime) return false;
  if (ACCEPTED_MIME_EXACT.has(mime)) return true;
  return ACCEPTED_MIME_PREFIXES.some(prefix => mime.startsWith(prefix));
}

function isImageFile(file: File): boolean {
  const lowerName = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'].some(ext => lowerName.endsWith(ext));
}

function ensureFileNameHasExtension(file: File, forcedExt?: string): string {
  const rawName = (file.name || 'rapport-medical').trim() || 'rapport-medical';
  const dotIdx = rawName.lastIndexOf('.');
  const hasExt = dotIdx > 0 && dotIdx < rawName.length - 1;

  if (forcedExt) {
    const base = hasExt ? rawName.slice(0, dotIdx) : rawName;
    return `${base}${forcedExt}`;
  }

  if (hasExt) return rawName;

  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const inferredExt = MIME_TO_EXTENSION[mime] || '';
  return `${rawName}${inferredExt}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise(resolve => {
    canvas.toBlob(blob => resolve(blob), mimeType, quality);
  });
}

async function decodeImageForCanvas(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close()
      };
    } catch {
      // Fallback via HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl)
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Compresses/resizes smartphone photos so they stay well under serverless body limits (e.g. 4.5 MB on Vercel)
 * while keeping medical text and lab numbers legible. Also converts HEIC/HEIF when browser-decodable.
 */
export async function prepareFileForUpload(file: File): Promise<File> {
  let workingFile = file;
  if (!isSupportedFile(workingFile)) {
    const sniffedMime = await sniffMimeFromMagicBytes(workingFile);
    if (sniffedMime) {
      const ext = MIME_TO_EXTENSION[sniffedMime] || '';
      const fixedName = ensureFileNameHasExtension(workingFile, ext || undefined);
      workingFile = new File([workingFile], fixedName, {
        type: sniffedMime,
        lastModified: workingFile.lastModified
      });
    } else {
      throw new Error(
        `Format non supporté pour "${workingFile.name || 'fichier'}". Formats acceptés : PDF, PNG, JPG, WEBP, DOCX, TXT, CSV.`
      );
    }
  }

  const normalizedName = ensureFileNameHasExtension(workingFile);
  const lowerName = normalizedName.toLowerCase();
  const mime = (workingFile.type || '').toLowerCase();
  const isHeic = mime.includes('heic') || mime.includes('heif') || lowerName.endsWith('.heic') || lowerName.endsWith('.heif');

  if (!isImageFile(workingFile)) {
    if (workingFile.size > MAX_FILE_SIZE_BYTES) {
      throw new Error(`Le fichier "${normalizedName}" dépasse la limite de 10 Mo.`);
    }
    if (normalizedName !== workingFile.name) {
      return new File([workingFile], normalizedName, { type: workingFile.type, lastModified: workingFile.lastModified });
    }
    return workingFile;
  }

  // Already a reasonably sized standard image (not HEIC)
  if (!isHeic && workingFile.size <= TARGET_IMAGE_MAX_BYTES) {
    if (normalizedName !== workingFile.name) {
      return new File([workingFile], normalizedName, { type: workingFile.type, lastModified: workingFile.lastModified });
    }
    return workingFile;
  }

  let decoded: Awaited<ReturnType<typeof decodeImageForCanvas>>;
  try {
    decoded = await decodeImageForCanvas(workingFile);
  } catch {
    if (isHeic) {
      throw new Error(
        `Le format HEIC/HEIF de "${normalizedName}" n'est pas lisible sur ce navigateur. Prenez la photo en JPG ou utilisez le bouton "Prendre une photo".`
      );
    }
    if (workingFile.size > MAX_FILE_SIZE_BYTES) {
      throw new Error(`L'image "${normalizedName}" dépasse la limite de 10 Mo.`);
    }
    return workingFile;
  }

  try {
    let maxDim = TARGET_IMAGE_MAX_DIMENSION;
    let quality = 0.85;
    let bestBlob: Blob | null = null;

    for (let attempt = 0; attempt < 4; attempt++) {
      const longestSide = Math.max(decoded.width, decoded.height);
      const scale = longestSide > maxDim ? maxDim / longestSide : 1;
      const targetWidth = Math.max(1, Math.round(decoded.width * scale));
      const targetHeight = Math.max(1, Math.round(decoded.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const ctx = canvas.getContext('2d');
      if (!ctx) break;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      decoded.draw(ctx, targetWidth, targetHeight);

      const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      if (!blob) break;
      bestBlob = blob;

      if (blob.size <= TARGET_IMAGE_MAX_BYTES) {
        break;
      }
      quality = Math.max(0.65, quality - 0.08);
      maxDim = Math.round(maxDim * 0.85);
    }

    if (bestBlob && (isHeic || bestBlob.size < workingFile.size)) {
      const jpgName = ensureFileNameHasExtension(workingFile, '.jpg');
      return new File([bestBlob], jpgName, {
        type: 'image/jpeg',
        lastModified: workingFile.lastModified || Date.now()
      });
    }

    if (workingFile.size > MAX_FILE_SIZE_BYTES) {
      throw new Error(`Le fichier "${normalizedName}" dépasse la limite de 10 Mo.`);
    }
    if (normalizedName !== workingFile.name) {
      return new File([workingFile], normalizedName, { type: workingFile.type, lastModified: workingFile.lastModified });
    }
    return workingFile;
  } finally {
    decoded.cleanup();
  }
}
