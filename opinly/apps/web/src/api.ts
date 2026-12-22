import type { Survey, SurveyResponse, SurveyStats } from "@opinly/shared";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  listSurveys: () => req<Survey[]>("/api/surveys"),
  createSurvey: (title: string) =>
    req<Survey>("/api/surveys", { method: "POST", body: JSON.stringify({ title }) }),
  getSurvey: (id: number) => req<Survey>(`/api/surveys/${id}`),
  updateSurvey: (id: number, patch: Partial<Survey>) =>
    req<Survey>(`/api/surveys/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
  publish: (id: number) => req<Survey>(`/api/surveys/${id}/publish`, { method: "POST" }),
  close: (id: number) => req<Survey>(`/api/surveys/${id}/close`, { method: "POST" }),
  remove: (id: number) => req<void>(`/api/surveys/${id}`, { method: "DELETE" }),
  stats: (id: number) => req<SurveyStats>(`/api/surveys/${id}/stats`),
  responses: (id: number) => req<SurveyResponse[]>(`/api/surveys/${id}/responses`),

  getPublicSurvey: (publicId: string) =>
    req<Survey>(`/api/public/s/${publicId}?view=1`),
  submitResponse: (publicId: string, answers: { questionId: string; value: string | number | string[] }[], startedAt: number) =>
    req<SurveyResponse>(`/api/public/s/${publicId}/responses`, {
      method: "POST",
      body: JSON.stringify({ answers, startedAt }),
    }),
};
