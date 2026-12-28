/**
 * Choosing a CSV file on the device and reading its text.
 *
 * The file is read here, on the device. Its text is handed back to the
 * caller and goes nowhere else: it is not uploaded, stored or logged.
 *
 * On a phone or tablet this uses the file picker of expo-file-system, which
 * the app already ships. In a browser it uses the browser's own picker.
 */
import { Platform } from 'react-native';
import { File } from 'expo-file-system';

export type PickedCsv =
  | { ok: true; text: string }
  | { ok: false; reason: 'cancelled' | 'unavailable' | 'unreadable' | 'too_large' };

function pickInBrowser(maxBytes: number): Promise<PickedCsv> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv,text/plain';
    input.style.display = 'none';
    input.setAttribute('data-testid', 'card-draw-import-file');
    document.body.appendChild(input);
    const done = (result: PickedCsv) => {
      input.remove();
      resolve(result);
    };
    input.addEventListener('cancel', () => done({ ok: false, reason: 'cancelled' }));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return done({ ok: false, reason: 'cancelled' });
      if (file.size > maxBytes) return done({ ok: false, reason: 'too_large' });
      file.text().then(
        (text) => done({ ok: true, text }),
        () => done({ ok: false, reason: 'unreadable' }),
      );
    });
    input.click();
  });
}

/** Ask for one file and read it as text. `maxBytes` is the largest file worth reading. */
export async function pickCsvFile(maxBytes: number): Promise<PickedCsv> {
  if (Platform.OS === 'web') {
    return typeof document === 'undefined' ? { ok: false, reason: 'unavailable' } : pickInBrowser(maxBytes);
  }

  let picked: Awaited<ReturnType<typeof File.pickFileAsync>>;
  try {
    // Any file may be chosen: a CSV is not always labelled as one. What it
    // holds is checked when it is read.
    picked = await File.pickFileAsync();
  } catch (err) {
    const detail = err && typeof err === 'object'
      ? `${String((err as { code?: unknown }).code ?? '')} ${String((err as { message?: unknown }).message ?? '')}`
      : '';
    return { ok: false, reason: /cancel/i.test(detail) ? 'cancelled' : 'unavailable' };
  }

  const file = Array.isArray(picked) ? picked[0] : picked;
  if (!file) return { ok: false, reason: 'cancelled' };
  try {
    if (file.size > maxBytes) return { ok: false, reason: 'too_large' };
    return { ok: true, text: await file.text() };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}
