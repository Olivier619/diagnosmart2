import type {
  EnrichedDisease,
  PatientProfile,
  ReportAnalysis,
  SymptomDetail
} from '../types';

export interface SerializedFile {
  name: string;
  type: string;
  lastModified: number;
  size: number;
  buffer: ArrayBuffer;
}

export interface DossierStateSnapshot {
  profile: PatientProfile;
  symptoms: SymptomDetail[];
  files: File[];
  reportNotes: string;
  results: EnrichedDisease[] | null;
  reportAnalysis: ReportAnalysis | null;
  analysisWarnings: string[];
  usedModelInfo: { provider?: string; model?: string } | null;
  disclaimer: string;
  isEmergency?: boolean;
  emergencyReason?: string;
}

export interface StoredDossierRecord {
  id: string;
  name: string;
  savedAt: string;
  profile: PatientProfile;
  symptoms: SymptomDetail[];
  files: SerializedFile[];
  reportNotes: string;
  results: EnrichedDisease[] | null;
  reportAnalysis: ReportAnalysis | null;
  analysisWarnings: string[];
  usedModelInfo: { provider?: string; model?: string } | null;
  disclaimer: string;
  isEmergency?: boolean;
  emergencyReason?: string;
}

export interface DossierSummary {
  id: string;
  name: string;
  savedAt: string;
  symptomCount: number;
  fileNames: string[];
  hasResults: boolean;
}

const DB_NAME = 'diagnosmart_dossiers_db';
const DB_VERSION = 1;
const STORE_NAME = 'dossiers';
const AUTOSAVE_ID = 'autosave';
const FALLBACK_STORAGE_KEY = 'diagnosmart_dossiers_fallback_v1';

async function serializeFiles(files: File[]): Promise<SerializedFile[]> {
  return Promise.all(
    files.map(async file => ({
      name: file.name,
      type: file.type,
      lastModified: file.lastModified || Date.now(),
      size: file.size,
      buffer: await file.arrayBuffer()
    }))
  );
}

export function deserializeFiles(serialized: SerializedFile[]): File[] {
  return (serialized || []).map(
    item =>
      new File([item.buffer], item.name, {
        type: item.type || 'application/octet-stream',
        lastModified: item.lastModified || Date.now()
      })
  );
}

function openDossierDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Impossible d’ouvrir IndexedDB'));
  });
}

function readFallbackMap(): Record<string, Omit<StoredDossierRecord, 'files'> & { files: [] }> {
  try {
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeFallbackMap(map: Record<string, Omit<StoredDossierRecord, 'files'> & { files: [] }>) {
  try {
    localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

async function putRecord(record: StoredDossierRecord): Promise<void> {
  try {
    const db = await openDossierDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Erreur sauvegarde IndexedDB'));
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    map[record.id] = { ...record, files: [] };
    writeFallbackMap(map);
  }
}

async function getRecord(id: string): Promise<StoredDossierRecord | null> {
  try {
    const db = await openDossierDb();
    const record = await new Promise<StoredDossierRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredDossierRecord) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record) return record;
  } catch {
    // Fallback below
  }

  const map = readFallbackMap();
  return (map[id] as StoredDossierRecord) || null;
}

async function getAllRecords(): Promise<StoredDossierRecord[]> {
  try {
    const db = await openDossierDb();
    const records = await new Promise<StoredDossierRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredDossierRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return records;
  } catch {
    const map = readFallbackMap();
    return Object.values(map) as StoredDossierRecord[];
  }
}

async function deleteRecordById(id: string): Promise<void> {
  try {
    const db = await openDossierDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }

  const map = readFallbackMap();
  if (id in map) {
    delete map[id];
    writeFallbackMap(map);
  }
}

function buildRecord(id: string, name: string, snapshot: DossierStateSnapshot, serializedFiles: SerializedFile[]): StoredDossierRecord {
  return {
    id,
    name,
    savedAt: new Date().toISOString(),
    profile: snapshot.profile,
    symptoms: snapshot.symptoms,
    files: serializedFiles,
    reportNotes: snapshot.reportNotes,
    results: snapshot.results,
    reportAnalysis: snapshot.reportAnalysis,
    analysisWarnings: snapshot.analysisWarnings,
    usedModelInfo: snapshot.usedModelInfo,
    disclaimer: snapshot.disclaimer,
    isEmergency: snapshot.isEmergency,
    emergencyReason: snapshot.emergencyReason
  };
}

export async function saveAutosaveDossier(snapshot: DossierStateSnapshot): Promise<void> {
  const serializedFiles = await serializeFiles(snapshot.files);
  const record = buildRecord(AUTOSAVE_ID, 'Session en cours', snapshot, serializedFiles);
  await putRecord(record);
}

export async function loadAutosaveDossier(): Promise<StoredDossierRecord | null> {
  return getRecord(AUTOSAVE_ID);
}

export async function clearAutosaveDossier(): Promise<void> {
  await deleteRecordById(AUTOSAVE_ID);
}

export async function saveNamedDossier(name: string, snapshot: DossierStateSnapshot): Promise<DossierSummary> {
  const id = `dossier-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const serializedFiles = await serializeFiles(snapshot.files);
  const trimmedName = name.trim() || `Dossier du ${new Date().toLocaleString('fr-FR')}`;
  const record = buildRecord(id, trimmedName, snapshot, serializedFiles);
  await putRecord(record);

  return {
    id: record.id,
    name: record.name,
    savedAt: record.savedAt,
    symptomCount: record.symptoms.length,
    fileNames: record.files.map(f => f.name),
    hasResults: Boolean(record.results && record.results.length > 0)
  };
}

export async function listSavedDossiers(): Promise<DossierSummary[]> {
  const records = await getAllRecords();
  return records
    .filter(r => r.id !== AUTOSAVE_ID)
    .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime())
    .map(r => ({
      id: r.id,
      name: r.name,
      savedAt: r.savedAt,
      symptomCount: r.symptoms?.length || 0,
      fileNames: (r.files || []).map(f => f.name),
      hasResults: Boolean(r.results && r.results.length > 0)
    }));
}

export async function loadSavedDossier(id: string): Promise<StoredDossierRecord | null> {
  return getRecord(id);
}

export async function deleteSavedDossier(id: string): Promise<void> {
  await deleteRecordById(id);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

interface ExportedJsonDossier {
  format: 'diagnosmart-dossier-v1';
  name: string;
  savedAt: string;
  profile: PatientProfile;
  symptoms: SymptomDetail[];
  files: Array<{
    name: string;
    type: string;
    lastModified: number;
    size: number;
    base64: string;
  }>;
  reportNotes: string;
  results: EnrichedDisease[] | null;
  reportAnalysis: ReportAnalysis | null;
  analysisWarnings: string[];
  usedModelInfo: { provider?: string; model?: string } | null;
  disclaimer: string;
  isEmergency?: boolean;
  emergencyReason?: string;
}

export async function exportDossierToJsonFile(name: string, snapshot: DossierStateSnapshot): Promise<void> {
  const serializedFiles = await serializeFiles(snapshot.files);
  const payload: ExportedJsonDossier = {
    format: 'diagnosmart-dossier-v1',
    name: name.trim() || 'Dossier DiagnoSmart',
    savedAt: new Date().toISOString(),
    profile: snapshot.profile,
    symptoms: snapshot.symptoms,
    files: serializedFiles.map(f => ({
      name: f.name,
      type: f.type,
      lastModified: f.lastModified,
      size: f.size,
      base64: arrayBufferToBase64(f.buffer)
    })),
    reportNotes: snapshot.reportNotes,
    results: snapshot.results,
    reportAnalysis: snapshot.reportAnalysis,
    analysisWarnings: snapshot.analysisWarnings,
    usedModelInfo: snapshot.usedModelInfo,
    disclaimer: snapshot.disclaimer,
    isEmergency: snapshot.isEmergency,
    emergencyReason: snapshot.emergencyReason
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateTag = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `diagnosmart-dossier-${dateTag}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importDossierFromJsonFile(file: File): Promise<StoredDossierRecord> {
  const text = await file.text();
  let parsed: ExportedJsonDossier;
  try {
    parsed = JSON.parse(text) as ExportedJsonDossier;
  } catch {
    throw new Error('Fichier JSON invalide.');
  }

  if (!parsed || parsed.format !== 'diagnosmart-dossier-v1') {
    throw new Error('Ce fichier ne correspond pas à une sauvegarde DiagnoSmart.');
  }

  const files: SerializedFile[] = (parsed.files || []).map(f => ({
    name: f.name || 'document',
    type: f.type || 'application/octet-stream',
    lastModified: f.lastModified || Date.now(),
    size: f.size || 0,
    buffer: base64ToArrayBuffer(f.base64)
  }));

  return {
    id: `imported-${Date.now()}`,
    name: parsed.name || file.name.replace(/\.json$/i, ''),
    savedAt: parsed.savedAt || new Date().toISOString(),
    profile: parsed.profile || {},
    symptoms: Array.isArray(parsed.symptoms) ? parsed.symptoms : [],
    files,
    reportNotes: parsed.reportNotes || '',
    results: Array.isArray(parsed.results) ? parsed.results : null,
    reportAnalysis: parsed.reportAnalysis || null,
    analysisWarnings: Array.isArray(parsed.analysisWarnings) ? parsed.analysisWarnings : [],
    usedModelInfo: parsed.usedModelInfo || null,
    disclaimer: parsed.disclaimer || '',
    isEmergency: Boolean(parsed.isEmergency),
    emergencyReason: parsed.emergencyReason
  };
}
