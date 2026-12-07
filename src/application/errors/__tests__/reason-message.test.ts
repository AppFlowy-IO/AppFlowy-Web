import { reasonMessage } from '../error-message';
import { getServerErrorCatalog, ServerErrorCatalog } from '../server-error-catalog';

jest.mock('../server-error-catalog', () => ({ getServerErrorCatalog: jest.fn() }));

const serverCatalog = jest.mocked(getServerErrorCatalog);
const catalog = (locale: string, reasons: Record<string, string>) => ({ locale, reasons, codes: {} } as ServerErrorCatalog);

describe('wording for a reason the server names outside an error envelope', () => {
  beforeEach(() => serverCatalog.mockReturnValue(undefined));

  it('uses the server copy when it is in the selected language or its base language', () => {
    const french = 'Impossible de télécharger cet enregistrement.';

    serverCatalog.mockReturnValue(catalog('fr', { TRANSCRIPTION_SOURCE_UNAVAILABLE: french }));
    expect(reasonMessage('TRANSCRIPTION_SOURCE_UNAVAILABLE', { locale: 'fr' })).toBe(french);
    expect(reasonMessage('TRANSCRIPTION_SOURCE_UNAVAILABLE', { locale: 'fr-CA' })).toBe(french);
    expect(serverCatalog).toHaveBeenLastCalledWith('fr-ca');
  });

  it('never shows server copy written in another language', () => {
    // The server answers an unsupported language with its English catalog and says so.
    serverCatalog.mockReturnValue(
      catalog('en', {
        TRANSCRIPTION_SOURCE_UNAVAILABLE: "We couldn't download this recording.",
        FILE_FORMAT_UNSUPPORTED: 'The server words this differently.',
      })
    );
    expect(reasonMessage('TRANSCRIPTION_SOURCE_UNAVAILABLE', { locale: 'de' })).toBeUndefined();
    // A reason this app bundles keeps the app's own wording there.
    expect(reasonMessage('FILE_FORMAT_UNSUPPORTED', { locale: 'de' })).toBe("This file type isn't supported.");
  });

  it('falls back to the bundled wording of a reason this app knows', () => {
    expect(reasonMessage('FILE_FORMAT_UNSUPPORTED', { locale: 'en' })).toBe("This file type isn't supported.");
    expect(
      reasonMessage('FILE_FORMAT_UNSUPPORTED', {
        locale: 'en',
        t: ((key: string) => (key === 'userError.FILE_FORMAT_UNSUPPORTED' ? 'Translated by the app.' : key)) as never,
      })
    ).toBe('Translated by the app.');
  });

  it.each([['FUTURE_REASON'], ['transcription_no_speech'], ['A'.repeat(65)], [''], [undefined], [null], [42], [{ reason: 'X' }]])(
    'has no words for a reason nobody knows or for something that is no reason (%p)',
    (value) => {
      serverCatalog.mockReturnValue(catalog('en', { transcription_no_speech: 'lowercase is not a reason' }));
      expect(reasonMessage(value, { locale: 'en' })).toBeUndefined();
    }
  );
});
