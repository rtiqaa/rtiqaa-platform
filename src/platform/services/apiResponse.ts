const isResponseObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const responseFailureMessage = (json: Record<string, unknown>) =>
  String(json.message || json.error || 'فشلت معالجة الطلب');

export const readApiResponse = async <T,>(response: Response): Promise<T> => {
  const json: unknown = await response.json().catch(() => ({ success: false, error: 'INVALID_RESPONSE' }));
  if (!isResponseObject(json)) throw new Error('INVALID_RESPONSE');
  if (!response.ok || json.success !== true) throw new Error(responseFailureMessage(json));
  return json as T;
};
