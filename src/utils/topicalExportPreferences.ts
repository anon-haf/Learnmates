export interface TopicalExportPreferences {
  extraPageEnabled: boolean;
  headerPageEnabled: boolean;
  headerSize: number;
  worksheetEnabled: boolean;
  interleaveMsEnabled: boolean;
  headerSeparatePageEnabled: boolean;
  defaultFormatEnabled: boolean;
}

const STORAGE_KEY = 'topical-export-preferences-v1';
const LEGACY_DEFAULT_FORMAT_KEY = 'topical_export_default_format';

const DEFAULT_PREFERENCES: TopicalExportPreferences = {
  extraPageEnabled: false,
  headerPageEnabled: true,
  headerSize: 25,
  worksheetEnabled: true,
  interleaveMsEnabled: false,
  headerSeparatePageEnabled: false,
  defaultFormatEnabled: true,
};

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export function loadTopicalExportPreferences(): TopicalExportPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const values = parsed as Record<string, unknown>;
        return {
          extraPageEnabled: isBoolean(values.extraPageEnabled)
            ? values.extraPageEnabled
            : DEFAULT_PREFERENCES.extraPageEnabled,
          headerPageEnabled: isBoolean(values.headerPageEnabled)
            ? values.headerPageEnabled
            : DEFAULT_PREFERENCES.headerPageEnabled,
          headerSize: typeof values.headerSize === 'number' && values.headerSize >= 15 && values.headerSize <= 40
            ? values.headerSize
            : DEFAULT_PREFERENCES.headerSize,
          worksheetEnabled: isBoolean(values.worksheetEnabled)
            ? values.worksheetEnabled
            : DEFAULT_PREFERENCES.worksheetEnabled,
          interleaveMsEnabled: isBoolean(values.interleaveMsEnabled)
            ? values.interleaveMsEnabled
            : DEFAULT_PREFERENCES.interleaveMsEnabled,
          headerSeparatePageEnabled: isBoolean(values.headerSeparatePageEnabled)
            ? values.headerSeparatePageEnabled
            : DEFAULT_PREFERENCES.headerSeparatePageEnabled,
          defaultFormatEnabled: isBoolean(values.defaultFormatEnabled)
            ? values.defaultFormatEnabled
            : DEFAULT_PREFERENCES.defaultFormatEnabled,
        };
      }
    }

    const legacyDefaultFormat = localStorage.getItem(LEGACY_DEFAULT_FORMAT_KEY);
    return legacyDefaultFormat === null
      ? DEFAULT_PREFERENCES
      : { ...DEFAULT_PREFERENCES, defaultFormatEnabled: legacyDefaultFormat === 'true' };
  } catch (error) {
    console.warn('Failed to load topical export preferences:', error);
    return DEFAULT_PREFERENCES;
  }
}

export function saveTopicalExportPreferences(preferences: TopicalExportPreferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    localStorage.setItem(LEGACY_DEFAULT_FORMAT_KEY, String(preferences.defaultFormatEnabled));
  } catch (error) {
    console.warn('Failed to save topical export preferences:', error);
  }
}
