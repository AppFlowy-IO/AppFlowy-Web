import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from '@/@types/translations/en.json';

void i18next.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: en } },
  initImmediate: false,
  interpolation: { escapeValue: false },
});
