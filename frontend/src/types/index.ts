export interface Symptom {
  id: string;
  name: string;
  category?: string;
}

export interface SymptomDetail {
  name: string;
  duration?: number;
  intensity?: number;
}

export interface PatientProfile {
  age?: number;
  gender?: string;
  weight?: number;
  height?: number;
  bmi?: number;
  medicalHistory?: string[];
  allergies?: string[];
}

export interface VariableImportance {
  feature: string;
  importance: number;
}

export interface Disease {
  name: string;
  probability: number;
  rank: number;
  variableImportances?: VariableImportance[];
}

export interface EnrichedDisease extends Disease {
  description: string;
  treatments: string[];
  whenToSeeDoctorUrgently: string[];
  relatedTests: string[];
}

export interface ReportAnalysis {
  fileNames: string[];
  summary: string;
  keyFindings: string[];
  extractedSymptoms: string[];
  suggestedQuestions: string[];
}

export interface DiagnosisResult {
  sessionId: string;
  diseases: Disease[];
  suggestedTests?: string[];
  enrichedDiseases?: EnrichedDisease[];
  reportAnalysis?: ReportAnalysis;
  warnings?: string[];
  isEmergency?: boolean;
  emergencyReason?: string;
  disclaimer?: string;
  providerUsed?: string;
  modelUsed?: string;
}

export interface ProviderStatus {
  configured: boolean;
  provider: 'openrouter' | 'perplexity' | 'none';
  model: string;
  supportsMultimodal: boolean;
}
