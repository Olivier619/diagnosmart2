import path from 'path';
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

export interface ParsedDocuments {
  fileNames: string[];
  textSections: string[];
  imageAttachments: Array<{ filename: string; dataUrl: string }>;
  pdfAttachments: Array<{ filename: string; dataUrl: string }>;
  warnings: string[];
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const UNSUPPORTED_RAW_IMAGE_EXTENSIONS = new Set(['.heic', '.heif']);
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json']);
const MAX_TEXT_PER_FILE = 25000;

function sniffMimeFromBuffer(buffer: Buffer): string | null {
  if (!buffer || buffer.length < 4) return null;
  if (buffer.slice(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return null;
}

function getMimeFromExt(ext: string, fallbackMime: string): string {
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.pdf':
      return 'application/pdf';
    default:
      return fallbackMime || 'application/octet-stream';
  }
}

export async function parseMedicalDocuments(files: Express.Multer.File[]): Promise<ParsedDocuments> {
  const result: ParsedDocuments = {
    fileNames: [],
    textSections: [],
    imageAttachments: [],
    pdfAttachments: [],
    warnings: []
  };

  for (const file of files) {
    const originalName = file.originalname || 'document';
    const ext = path.extname(originalName).toLowerCase();
    let mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (!mime || mime === 'application/octet-stream') {
      mime = sniffMimeFromBuffer(file.buffer) || mime;
    }
    result.fileNames.push(originalName);

    if (
      UNSUPPORTED_RAW_IMAGE_EXTENSIONS.has(ext) ||
      mime === 'image/heic' ||
      mime === 'image/heif'
    ) {
      throw new Error(
        `Le format HEIC/HEIF ("${originalName}") doit être converti en JPG ou PNG avant envoi.`
      );
    }

    // 1. Images (scans, photos d'ordonnance ou de bilan)
    if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
      const resolvedMime = getMimeFromExt(ext, mime);
      const base64 = file.buffer.toString('base64');
      result.imageAttachments.push({
        filename: originalName,
        dataUrl: `data:${resolvedMime};base64,${base64}`
      });
      continue;
    }

    // 2. PDF (comptes-rendus, bilans sanguins, courriers médicaux)
    if (ext === '.pdf' || mime === 'application/pdf') {
      let extractedText = '';
      try {
        const parsed = await pdfParse(file.buffer);
        extractedText = (parsed.text || '').trim();
      } catch (err) {
        console.warn(`PDF text extraction fallback for ${originalName}:`, err);
      }

      if (extractedText.replace(/\s+/g, '').length >= 40) {
        const truncated = extractedText.length > MAX_TEXT_PER_FILE
          ? `${extractedText.slice(0, MAX_TEXT_PER_FILE)}\n[... contenu tronqué ...]`
          : extractedText;
        result.textSections.push(`--- Document PDF: ${originalName} ---\n${truncated}`);
      } else {
        // PDF scanné (image) : on le transmet au modèle multimodal via OpenRouter
        const base64 = file.buffer.toString('base64');
        result.pdfAttachments.push({
          filename: originalName,
          dataUrl: `data:application/pdf;base64,${base64}`
        });
        result.warnings.push(
          `Le fichier "${originalName}" semble être un PDF scanné; il sera analysé en mode multimodal.`
        );
      }
      continue;
    }

    // 3. Word (.docx)
    if (
      ext === '.docx' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      const { value } = await mammoth.extractRawText({ buffer: file.buffer });
      const text = (value || '').trim();
      if (text) {
        const truncated = text.length > MAX_TEXT_PER_FILE
          ? `${text.slice(0, MAX_TEXT_PER_FILE)}\n[... contenu tronqué ...]`
          : text;
        result.textSections.push(`--- Document Word: ${originalName} ---\n${truncated}`);
      } else {
        result.warnings.push(`Aucun texte exploitable trouvé dans "${originalName}".`);
      }
      continue;
    }

    // 4. Fichiers texte (.txt, .md, .csv, .json)
    if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/')) {
      const text = file.buffer.toString('utf-8').trim();
      if (text) {
        const truncated = text.length > MAX_TEXT_PER_FILE
          ? `${text.slice(0, MAX_TEXT_PER_FILE)}\n[... contenu tronqué ...]`
          : text;
        result.textSections.push(`--- Document texte: ${originalName} ---\n${truncated}`);
      } else {
        result.warnings.push(`Le fichier "${originalName}" est vide.`);
      }
      continue;
    }

    throw new Error(
      `Format non supporté pour "${originalName}". Formats acceptés : PDF, PNG, JPG, WEBP, DOCX, TXT, CSV.`
    );
  }

  return result;
}
