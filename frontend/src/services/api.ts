import axios from 'axios';
import type {
  DiagnosisResult,
  PatientProfile,
  ProviderStatus,
  Symptom,
  SymptomDetail
} from '../types';

const defaultApiUrl = import.meta.env.PROD ? '/api' : 'http://localhost:5000/api';
const rawApiUrl = (import.meta.env.VITE_API_URL as string)?.trim() || defaultApiUrl;
const API_URL = rawApiUrl.replace(/\/+$/, '').endsWith('/api')
  ? rawApiUrl.replace(/\/+$/, '')
  : `${rawApiUrl.replace(/\/+$/, '')}/api`;

export interface AnalyzePayload {
  sessionId?: string | null;
  symptoms: SymptomDetail[];
  profile: PatientProfile;
  files?: File[];
  reportNotes?: string;
  openRouterApiKey?: string;
  openRouterModel?: string;
}

export const apiService = {
  getBaseUrl: () => API_URL,

  getStatus: async (openRouterApiKey?: string, openRouterModel?: string): Promise<ProviderStatus> => {
    const headers: Record<string, string> = {};
    if (openRouterApiKey?.trim()) {
      headers['X-OpenRouter-Key'] = openRouterApiKey.trim();
    }
    if (openRouterModel?.trim()) {
      headers['X-OpenRouter-Model'] = openRouterModel.trim();
    }
    const res = await axios.get<ProviderStatus>(`${API_URL}/diagnosis/status`, { headers });
    return res.data;
  },

  initDiagnosis: async (): Promise<string> => {
    const res = await axios.post<{ sessionId: string }>(`${API_URL}/diagnosis/init`);
    return res.data.sessionId;
  },

  addSymptom: async (sessionId: string, symptom: string, duration?: number, intensity?: number) => {
    await axios.post(`${API_URL}/diagnosis/add-symptom`, {
      sessionId,
      symptom,
      duration,
      intensity,
      value: 'present'
    });
  },

  removeSymptom: async (sessionId: string, symptom: string) => {
    await axios.post(`${API_URL}/diagnosis/remove-symptom`, {
      sessionId,
      symptom
    });
  },

  analyze: async (payload: AnalyzePayload): Promise<DiagnosisResult> => {
    const headers: Record<string, string> = {};
    if (payload.openRouterApiKey?.trim()) {
      headers['X-OpenRouter-Key'] = payload.openRouterApiKey.trim();
    }
    if (payload.openRouterModel?.trim()) {
      headers['X-OpenRouter-Model'] = payload.openRouterModel.trim();
    }

    if (payload.files && payload.files.length > 0) {
      const formData = new FormData();
      if (payload.sessionId) formData.append('sessionId', payload.sessionId);
      formData.append('symptoms', JSON.stringify(payload.symptoms));
      formData.append('profile', JSON.stringify(payload.profile));
      if (payload.reportNotes?.trim()) {
        formData.append('reportNotes', payload.reportNotes.trim());
      }
      for (const file of payload.files) {
        formData.append('reports', file);
      }

      const res = await axios.post<DiagnosisResult>(`${API_URL}/diagnosis/analyze`, formData, {
        headers,
        timeout: 90000
      });
      return res.data;
    }

    const res = await axios.post<DiagnosisResult>(
      `${API_URL}/diagnosis/analyze`,
      {
        sessionId: payload.sessionId,
        symptoms: payload.symptoms,
        profile: payload.profile,
        reportNotes: payload.reportNotes?.trim() || undefined,
        ...payload.profile
      },
      { headers }
    );
    return res.data;
  },

  searchSymptoms: async (query: string): Promise<Symptom[]> => {
    const res = await axios.get<{ symptoms: Symptom[] }>(`${API_URL}/symptoms/search`, {
      params: { q: query }
    });
    return res.data.symptoms;
  }
};
