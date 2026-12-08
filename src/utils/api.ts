export const CLOUD_ADMIN_TOKEN = '__CLOUD_FIRESTORE_ADMIN__';
export const CLOUD_ACCESS_TOKEN = '__CLOUD_FIRESTORE_ACCESS__';

export function isCloudDirectToken(token: string | null | undefined): boolean {
  return token === CLOUD_ADMIN_TOKEN || token === CLOUD_ACCESS_TOKEN;
}

export class NonJsonApiError extends Error {
  status: number;

  constructor(status: number, message?: string) {
    super(
      message ||
        (status === 404
          ? 'Server API (/api) tidak aktif di URL ini (404). Data Cloud tetap dapat diakses; untuk menyimpan perubahan non-Admin silakan buka melalui URL server utama atau publikasikan ulang aplikasi.'
          : `Server mengembalikan respons non-JSON (${status}). Pastikan server aktif atau coba muat ulang halaman.`)
    );
    this.name = 'NonJsonApiError';
    this.status = status;
  }
}

export function isApiUnavailableError(err: unknown): boolean {
  if (err instanceof NonJsonApiError) return true;
  if (err instanceof TypeError) return true; // network/fetch failure
  return false;
}

export async function safeReadJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    if (!res.ok) {
      throw new NonJsonApiError(res.status);
    }
    throw new NonJsonApiError(
      res.status,
      'Respons server bukan format JSON yang valid. Coba muat ulang halaman.'
    );
  }
}
