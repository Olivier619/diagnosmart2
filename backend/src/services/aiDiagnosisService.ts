import axios from 'axios';
import { EnrichedDisease, PatientProfile, ReportAnalysis, SymptomDetail } from '../types';
import { ParsedDocuments } from './documentParserService';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const PERPLEXITY_API_URL = 'https://api.perplexity.ai/chat/completions';
export const DEFAULT_OPENROUTER_MODEL = 'openrouter/free';

export interface AiDiagnosisInput {
  symptoms: SymptomDetail[];
  profile: PatientProfile;
  reportNotes?: string;
  documents?: ParsedDocuments;
  openRouterApiKeyOverride?: string;
  openRouterModelOverride?: string;
}

export interface AiDiagnosisOutput {
  enrichedDiseases: EnrichedDisease[];
  reportAnalysis?: ReportAnalysis;
  isEmergency: boolean;
  emergencyReason?: string;
  providerUsed: 'openrouter' | 'perplexity';
  modelUsed: string;
}

export interface ProviderStatus {
  configured: boolean;
  provider: 'openrouter' | 'perplexity' | 'none';
  model: string;
  supportsMultimodal: boolean;
}

function normalizeOpenRouterModel(model: string): string {
  // Accepte aussi un préfixe accidentel "openrouter:vendor/model" (sans toucher à "openrouter/free")
  return model.trim().replace(/^openrouter:/i, '');
}

export function getProviderStatus(overrideKey?: string, overrideModel?: string): ProviderStatus {
  const openRouterKey = (overrideKey || process.env.OPENROUTER_API_KEY || '').trim();
  const perplexityKey = (process.env.PERPLEXITY_API_KEY || '').trim();

  if (openRouterKey) {
    const rawModel = overrideModel || process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;
    return {
      configured: true,
      provider: 'openrouter',
      model: normalizeOpenRouterModel(rawModel),
      supportsMultimodal: true
    };
  }

  if (perplexityKey) {
    return {
      configured: true,
      provider: 'perplexity',
      model: 'sonar',
      supportsMultimodal: false
    };
  }

  return {
    configured: false,
    provider: 'none',
    model: DEFAULT_OPENROUTER_MODEL,
    supportsMultimodal: false
  };
}

function buildTextPrompt(input: AiDiagnosisInput): string {
  const { symptoms, profile, reportNotes, documents } = input;

  const symptomDetails = symptoms.length > 0
    ? symptoms.map(s => {
        let detail = s.name;
        if (s.duration) detail += ` (depuis ${s.duration} jours)`;
        if (s.intensity) detail += ` [intensité: ${s.intensity}/10]`;
        return detail;
      }).join(', ')
    : 'Aucun symptôme saisi manuellement (se référer aux documents/notes fournis).';

  let patientInfo = `Patient: ${profile.age || 'âge non précisé'} ans`;
  if (profile.gender) {
    patientInfo += `, ${profile.gender === 'male' ? 'Homme' : profile.gender === 'female' ? 'Femme' : 'Autre'}`;
  }
  if (profile.weight && profile.height) {
    patientInfo += `, ${profile.weight}kg, ${profile.height}cm`;
  }
  if (profile.bmi) {
    patientInfo += `, IMC: ${profile.bmi}`;
  }

  let additionalInfo = '';
  if (profile.medicalHistory && profile.medicalHistory.length > 0) {
    additionalInfo += `\nAntécédents médicaux: ${profile.medicalHistory.join(', ')}`;
  }
  if (profile.allergies && profile.allergies.length > 0) {
    additionalInfo += `\nAllergies connues: ${profile.allergies.join(', ')}`;
  }

  const hasDocuments = Boolean(
    (documents && (documents.textSections.length > 0 || documents.imageAttachments.length > 0 || documents.pdfAttachments.length > 0)) ||
    (reportNotes && reportNotes.trim().length > 0)
  );

  let documentBlock = '';
  if (documents && documents.textSections.length > 0) {
    documentBlock += `\n\nCONTENU DES DOCUMENTS MÉDICAUX EXTRAITS:\n${documents.textSections.join('\n\n')}`;
  }
  if (reportNotes && reportNotes.trim().length > 0) {
    documentBlock += `\n\nNOTES / EXTRAIT DE RAPPORT AJOUTÉ PAR LE PATIENT:\n${reportNotes.trim()}`;
  }
  if (documents && (documents.imageAttachments.length > 0 || documents.pdfAttachments.length > 0)) {
    documentBlock += `\n\nDes documents médicaux visuels (images ou PDF scannés) sont joints à ce message : analyse-les attentivement (valeurs biologiques, conclusions, comptes-rendus, ordonnances).`;
  }

  const reportSchemaPart = hasDocuments
    ? `,
  "reportAnalysis": {
    "summary": "Résumé clair en français du rapport/bilan médical et de sa signification pour le patient",
    "keyFindings": ["Observation clé ou valeur anormale 1", "Observation clé 2"],
    "extractedSymptoms": ["Symptôme ou signe clinique relevé dans le document"],
    "suggestedQuestions": ["Question pertinente à poser au médecin traitant 1", "Question 2"]
  }`
    : '';

  return `${patientInfo}${additionalInfo}
Symptômes déclarés: ${symptomDetails}${documentBlock}

Analyse l'ensemble des informations cliniques (symptômes, antécédents et éventuels rapports médicaux joints) et propose 3 hypothèses diagnostiques probables classées par pertinence.
Si un signe de gravité ou d'urgence vitale apparaît dans les symptômes OU dans les résultats du rapport médical, indique "isEmergency": true et précise la raison dans "emergencyReason".

Réponds UNIQUEMENT en JSON valide (sans texte ni bloc markdown autour) selon ce format exact:
{
  "isEmergency": false,
  "emergencyReason": "",
  "diseases": [
    {
      "name": "Nom de la pathologie / hypothèse",
      "probability": 75,
      "description": "Explication claire en français reliant les symptômes et les éventuels résultats du rapport",
      "treatments": ["Prise en charge / traitement habituel 1", "Conseil 2"],
      "whenToSeeDoctorUrgently": ["Signe d'alerte 1", "Signe d'alerte 2"],
      "relatedTests": ["Examen complémentaire recommandé 1", "Examen 2"]
    }
  ]${reportSchemaPart}
}`;
}

function extractJsonFromContent(rawContent: unknown): Record<string, any> {
  let content = '';
  if (typeof rawContent === 'string') {
    content = rawContent;
  } else if (Array.isArray(rawContent)) {
    content = rawContent
      .map(part => (typeof part === 'string' ? part : part?.text || ''))
      .join('\n');
  }

  // Retire les éventuels blocs de raisonnement (<think>...</think>) des modèles reasoning
  const withoutThinking = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = withoutThinking.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : withoutThinking;

  const jsonStart = candidate.indexOf('{');
  const jsonEnd = candidate.lastIndexOf('}') + 1;
  if (jsonStart === -1 || jsonEnd <= jsonStart) {
    throw new Error('La réponse de l’IA ne contient pas de JSON valide.');
  }

  return JSON.parse(candidate.substring(jsonStart, jsonEnd));
}

export async function runAiDiagnosis(input: AiDiagnosisInput): Promise<AiDiagnosisOutput> {
  const status = getProviderStatus(input.openRouterApiKeyOverride, input.openRouterModelOverride);
  if (!status.configured) {
    throw new Error(
      'Aucune clé API configurée. Ajoutez OPENROUTER_API_KEY dans backend/.env ou saisissez votre clé OpenRouter dans les paramètres.'
    );
  }

  const textPrompt = buildTextPrompt(input);
  const systemPrompt =
    'Tu es un assistant d’aide à la compréhension médicale rigoureux, prudent et pédagogue. Tu réponds exclusivement en français et en JSON strict.';

  const hasBinaryAttachments = Boolean(
    input.documents &&
    (input.documents.imageAttachments.length > 0 || input.documents.pdfAttachments.length > 0)
  );

  let responseContent: unknown;

  if (status.provider === 'openrouter') {
    const openRouterKey = (input.openRouterApiKeyOverride || process.env.OPENROUTER_API_KEY || '').trim();
    const userContent: Array<Record<string, any>> = [{ type: 'text', text: textPrompt }];

    if (input.documents) {
      for (const img of input.documents.imageAttachments) {
        userContent.push({
          type: 'image_url',
          image_url: { url: img.dataUrl }
        });
      }
      for (const pdf of input.documents.pdfAttachments) {
        userContent.push({
          type: 'file',
          file: {
            filename: pdf.filename,
            file_data: pdf.dataUrl
          }
        });
      }
    }

    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: hasBinaryAttachments ? userContent : textPrompt
      }
    ];

    try {
      const response = await axios.post(
        OPENROUTER_API_URL,
        {
          model: status.model,
          messages,
          temperature: 0.1
        },
        {
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': process.env.FRONTEND_URL || 'http://localhost:5173',
            'X-Title': 'DiagnoSmart'
          },
          timeout: 60000
        }
      );

      responseContent = response.data?.choices?.[0]?.message?.content;
    } catch (err: any) {
      const statusCode = err?.response?.status;
      const apiErrMsg = err?.response?.data?.error?.message || err?.message || 'Erreur OpenRouter';
      if (hasBinaryAttachments && (statusCode === 400 || statusCode === 404)) {
        throw new Error(
          `Le modèle "${status.model}" n'a pas pu traiter l'image ou le PDF scanné (${apiErrMsg}). Choisissez un modèle multimodal (ex: "google/gemini-2.5-flash" ou "openai/gpt-4o-mini").`
        );
      }
      if (statusCode === 429) {
        throw new Error(
          `Limite de requêtes atteinte pour "${status.model}" (429). Les modèles :free ont des quotas partagés : réessayez dans quelques secondes ou changez de modèle.`
        );
      }
      throw new Error(`Erreur OpenRouter (${statusCode || 500}): ${apiErrMsg}`);
    }
  } else {
    if (hasBinaryAttachments) {
      throw new Error(
        'L’analyse d’images ou de PDF scannés nécessite OpenRouter (configurez OPENROUTER_API_KEY).'
      );
    }

    const perplexityKey = (process.env.PERPLEXITY_API_KEY || '').trim();
    const response = await axios.post(
      PERPLEXITY_API_URL,
      {
        model: status.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: textPrompt }
        ],
        temperature: 0.1
      },
      {
        headers: {
          Authorization: `Bearer ${perplexityKey}`,
          'Content-Type': 'application/json'
        },
        timeout: 45000
      }
    );

    responseContent = response.data?.choices?.[0]?.message?.content;
  }

  const parsed = extractJsonFromContent(responseContent);
  const rawDiseases = Array.isArray(parsed.diseases) ? parsed.diseases : [];

  const enrichedDiseases: EnrichedDisease[] = rawDiseases.map((d: any, index: number) => ({
    name: String(d?.name || `Hypothèse ${index + 1}`),
    probability: Math.max(0, Math.min(100, Number(d?.probability) || 0)),
    rank: index + 1,
    description: String(d?.description || ''),
    treatments: Array.isArray(d?.treatments) ? d.treatments.map(String) : [],
    whenToSeeDoctorUrgently: Array.isArray(d?.whenToSeeDoctorUrgently)
      ? d.whenToSeeDoctorUrgently.map(String)
      : [],
    relatedTests: Array.isArray(d?.relatedTests) ? d.relatedTests.map(String) : []
  }));

  let reportAnalysis: ReportAnalysis | undefined;
  if (parsed.reportAnalysis && typeof parsed.reportAnalysis === 'object') {
    reportAnalysis = {
      fileNames: input.documents?.fileNames || [],
      summary: String(parsed.reportAnalysis.summary || ''),
      keyFindings: Array.isArray(parsed.reportAnalysis.keyFindings)
        ? parsed.reportAnalysis.keyFindings.map(String)
        : [],
      extractedSymptoms: Array.isArray(parsed.reportAnalysis.extractedSymptoms)
        ? parsed.reportAnalysis.extractedSymptoms.map(String)
        : [],
      suggestedQuestions: Array.isArray(parsed.reportAnalysis.suggestedQuestions)
        ? parsed.reportAnalysis.suggestedQuestions.map(String)
        : []
    };
  }

  return {
    enrichedDiseases,
    reportAnalysis,
    isEmergency: Boolean(parsed.isEmergency),
    emergencyReason: parsed.emergencyReason ? String(parsed.emergencyReason) : undefined,
    providerUsed: status.provider === 'none' ? 'openrouter' : status.provider,
    modelUsed: status.model
  };
}
