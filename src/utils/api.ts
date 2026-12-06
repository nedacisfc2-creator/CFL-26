export async function safeReadJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    if (!res.ok) {
      throw new Error(
        `Server mengembalikan respons non-JSON (${res.status}). Pastikan server aktif atau coba muat ulang halaman.`
      );
    }
    throw new Error('Respons server bukan format JSON yang valid. Coba muat ulang halaman.');
  }
}
