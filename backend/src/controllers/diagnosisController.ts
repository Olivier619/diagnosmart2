import { Request, Response } from 'express';
import { SymptomDetail, PatientProfile, EMERGENCY_SYMPTOMS } from '../types';
import { parseMedicalDocuments, ParsedDocuments } from '../services/documentParserService';
import { runAiDiagnosis, getProviderStatus } from '../services/aiDiagnosisService';

// Stockage mémoire (conservé pour compatibilité avec /init, /add-symptom, /remove-symptom)
const sessionSymptoms = new Map<string, SymptomDetail[]>();

const DISCLAIMER_TEXT =
  "⚠️ AVIS IMPORTANT: Cet outil est uniquement informatif et ne remplace PAS un diagnostic médical professionnel. Consultez toujours un médecin. En cas d'urgence, appelez le 144 (Suisse), le 15 (SAMU) ou le 112.";

function parseJsonField<T>(value: unknown, fallback: T): T {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function normalizeSymptoms(rawSymptoms: unknown, sessionId?: string): SymptomDetail[] {
  const fromBody = parseJsonField<unknown[]>(rawSymptoms, []);
  if (Array.isArray(fromBody) && fromBody.length > 0) {
    return fromBody
      .map(item => {
        if (typeof item === 'string') {
          return { name: item.trim() };
        }
        if (item && typeof item === 'object' && 'name' in item) {
          const obj = item as Record<string, unknown>;
          return {
            name: String(obj.name || '').trim(),
            duration: obj.duration ? Number(obj.duration) : undefined,
            intensity: obj.intensity ? Number(obj.intensity) : undefined
          };
        }
        return null;
      })
      .filter((s): s is SymptomDetail => Boolean(s && s.name));
  }

  if (sessionId) {
    return sessionSymptoms.get(sessionId) || [];
  }

  return [];
}

function detectSymptomEmergency(symptoms: SymptomDetail[]): { isEmergency: boolean; emergencyReason?: string } {
  for (const symptom of symptoms) {
    const symptomLower = symptom.name.toLowerCase();

    if (EMERGENCY_SYMPTOMS.some(emergency => symptomLower.includes(emergency))) {
      return {
        isEmergency: true,
        emergencyReason: `Symptôme critique détecté: ${symptom.name}`
      };
    }

    if (symptom.intensity && symptom.intensity >= 9) {
      return {
        isEmergency: true,
        emergencyReason: `Intensité critique (${symptom.intensity}/10) pour: ${symptom.name}`
      };
    }
  }

  return { isEmergency: false };
}

export const diagnosisController = {
  // 0. STATUS
  getStatus: async (req: Request, res: Response) => {
    const headerKey = req.header('x-openrouter-key');
    const headerModel = req.header('x-openrouter-model');
    res.json(getProviderStatus(headerKey, headerModel));
  },

  // 1. INIT
  initSession: async (req: Request, res: Response) => {
    const sessionId = 'session-' + Math.random().toString(36).substring(2, 9);
    sessionSymptoms.set(sessionId, []);
    console.log(`🟢 Nouvelle session: ${sessionId}`);
    res.json({ sessionId, status: 'created' });
  },

  // 2. ADD
  addSymptom: async (req: Request, res: Response) => {
    const { sessionId, symptom, duration, intensity } = req.body;
    const current = sessionSymptoms.get(sessionId) || [];

    const symptomDetail: SymptomDetail = {
      name: symptom,
      duration: duration || undefined,
      intensity: intensity || undefined
    };

    if (symptom && !current.find(s => s.name === symptom)) {
      current.push(symptomDetail);
      sessionSymptoms.set(sessionId, current);
    }

    console.log(`📝 Symptôme ajouté: ${symptom} (durée: ${duration}j, intensité: ${intensity}/10)`);
    res.json({ success: true });
  },

  // 3. REMOVE
  removeSymptom: async (req: Request, res: Response) => {
    const { sessionId, symptom } = req.body;
    const current = sessionSymptoms.get(sessionId) || [];
    const updated = current.filter(s => s.name !== symptom);
    sessionSymptoms.set(sessionId, updated);

    console.log(`🗑️ Symptôme retiré: ${symptom}`);
    res.json({ success: true });
  },

  // 4. ANALYZE (Symptômes + profil patient + rapports médicaux)
  analyzeDiagnosis: async (req: Request, res: Response) => {
    const body = req.body || {};
    const sessionId = body.sessionId || `stateless-${Date.now()}`;
    const symptoms = normalizeSymptoms(body.symptoms, body.sessionId);

    const parsedProfile = parseJsonField<PatientProfile>(body.profile, {});
    const profile: PatientProfile = {
      age: parsedProfile.age ?? (body.age ? Number(body.age) : undefined),
      gender: parsedProfile.gender ?? (body.gender || undefined),
      weight: parsedProfile.weight ?? (body.weight ? Number(body.weight) : undefined),
      height: parsedProfile.height ?? (body.height ? Number(body.height) : undefined),
      bmi: parsedProfile.bmi ?? (body.bmi ? Number(body.bmi) : undefined),
      medicalHistory: parsedProfile.medicalHistory ?? parseJsonField<string[] | undefined>(body.medicalHistory, undefined),
      allergies: parsedProfile.allergies ?? parseJsonField<string[] | undefined>(body.allergies, undefined)
    };

    const reportNotes = typeof body.reportNotes === 'string' ? body.reportNotes.trim() : '';
    const uploadedFiles = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];

    if (symptoms.length === 0 && uploadedFiles.length === 0 && !reportNotes) {
      return res.status(400).json({
        error: 'Veuillez saisir au moins un symptôme ou joindre un rapport médical.'
      });
    }

    let parsedDocs: ParsedDocuments | undefined;
    if (uploadedFiles.length > 0) {
      try {
        parsedDocs = await parseMedicalDocuments(uploadedFiles);
      } catch (docError: any) {
        return res.status(400).json({
          error: docError?.message || 'Impossible de lire le document médical.'
        });
      }
    }

    const symptomEmergency = detectSymptomEmergency(symptoms);

    console.log(
      `🧠 Analyse IA | symptômes: [${symptoms.map(s => s.name).join(', ')}] | fichiers: [${parsedDocs?.fileNames.join(', ') || 'aucun'}]`
    );

    try {
      const openRouterApiKeyOverride =
        (typeof body.openRouterApiKey === 'string' && body.openRouterApiKey.trim()) ||
        req.header('x-openrouter-key') ||
        undefined;
      const openRouterModelOverride =
        (typeof body.openRouterModel === 'string' && body.openRouterModel.trim()) ||
        req.header('x-openrouter-model') ||
        undefined;

      const aiResult = await runAiDiagnosis({
        symptoms,
        profile,
        reportNotes,
        documents: parsedDocs,
        openRouterApiKeyOverride,
        openRouterModelOverride
      });

      const isEmergency = symptomEmergency.isEmergency || aiResult.isEmergency;
      const emergencyReason =
        symptomEmergency.emergencyReason ||
        aiResult.emergencyReason ||
        undefined;

      if (isEmergency) {
        console.log(`🚨 URGENCE DÉTECTÉE: ${emergencyReason}`);
      }

      console.log(`✅ Analyse réussie via ${aiResult.providerUsed} (${aiResult.modelUsed}) !`);

      res.json({
        sessionId,
        diseases: [],
        enrichedDiseases: aiResult.enrichedDiseases,
        reportAnalysis: aiResult.reportAnalysis,
        warnings: parsedDocs?.warnings,
        suggestedTests: [],
        isEmergency,
        emergencyReason,
        providerUsed: aiResult.providerUsed,
        modelUsed: aiResult.modelUsed,
        disclaimer: DISCLAIMER_TEXT
      });
    } catch (error: any) {
      console.error('❌ Erreur analyse IA:', error?.message || error);
      const message = error?.message || 'Erreur lors de l’analyse IA';
      const statusCode = message.includes('clé API') || message.includes('multimodal') ? 400 : 500;
      res.status(statusCode).json({ error: message });
    }
  },

  getSuggestedFeatures: async (req: Request, res: Response) => {
    res.json({ features: [] });
  },

  getSuggestedTests: async (req: Request, res: Response) => {
    res.json({ tests: [] });
  }
};
