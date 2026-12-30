import i18next from 'i18next';

import { Role } from '@/application/types';

import {
  aiMapUpgradeMessage, presentationAIAccessReason, presentationCapabilities, presentationUpgradeRequired, slideAllowanceMessage,
  templateUploadHint, templateUploadSizeMessage,
} from '../presentation-policy';

import { MARKED_LANGUAGE } from './marked-language';

import type { PresentationStatus } from '../server-contract';

const free = {
  plan: 'free', remainingSlides: 4, maxSlides: 4,
  usage: { freeSlides: 8, reservedSlides: 0, freeExports: 0, reservedExports: 1 },
  aiResponses: { metered: true, accountingReady: true, limit: 20, remaining: 0 },
} as PresentationStatus;

test('legacy Free status keeps slide, export and capability allowances independent', () => {
  expect(presentationCapabilities(free)).toMatchObject({ isPro: false, customSlideCount: false, mindmapStyles: false, companyStyles: false, remainingExports: 0, exportAvailable: false, maxExportSlides: 12 });
  expect(presentationCapabilities({ ...free, plan: 'paid' })).toMatchObject({ isPro: true, customSlideCount: true, remainingExports: null, exportAvailable: true });
  expect(presentationCapabilities(undefined)).toBeUndefined();
});

test('explicit server capabilities override plan fallbacks, including false and zero', () => {
  expect(presentationCapabilities({ ...free, plan: 'paid', isPro: false, remainingExports: 0, exportAvailable: false, maxExportSlides: 8,
    capabilities: { customSlideCount: true, mindmapStyles: false, companyStyles: false } })).toMatchObject({ isPro: false, customSlideCount: true, mindmapStyles: false, companyStyles: false, maxExportSlides: 8, exportAvailable: false });
  expect(presentationCapabilities({ ...free, remainingExports: null, exportAvailable: true })).toMatchObject({ remainingExports: null, exportAvailable: true });
});

test.each([
  [402, undefined, true], [402, false, false], [413, true, true], [413, undefined, false],
  [403, true, false], [429, true, false], [503, true, false], [409, true, false],
])('HTTP %i with upgradeRequired=%s classifies as %s', (status, upgradeRequired, expected) => {
  expect(presentationUpgradeRequired({ status, details: { upgradeRequired } })).toBe(expected);
});

test('only an exhausted slide allowance prevents automatic generation', () => {
  expect(slideAllowanceMessage(free.remainingSlides)).toBeUndefined();
  expect(slideAllowanceMessage(undefined)).toBeUndefined();
  expect(slideAllowanceMessage(0)).toMatch(/Saved presentations/);
});

test('messages about the plan and access have their texts from the locale files', async () => {
  await i18next.changeLanguage(MARKED_LANGUAGE);
  const messages = [
    slideAllowanceMessage(0),
    ...[5, 50].map((megabytes) => templateUploadSizeMessage(megabytes * 1024 * 1024)),
    ...[null, 50 * 1024 * 1024].map(templateUploadHint),
    presentationAIAccessReason({ role: Role.Guest, canWrite: true, permissionsLoaded: true }),
    presentationAIAccessReason({ role: Role.Member, canWrite: false, permissionsLoaded: true }),
  ];

  await i18next.changeLanguage('en');
  expect(messages.filter((message) => !/^«.*»$/.test(message ?? ''))).toEqual([]);
});

test('only authoritative exhausted AI usage offers an upgrade', () => {
  expect(aiMapUpgradeMessage(free)).toMatch(/no AI responses left/);
  for (const aiResponses of [{ accountingReady: false, retryable: true }, { metered: false }, { unlimited: true, accountingReady: true, limit: 20, remaining: 0 }, { accountingReady: true, limit: null, remaining: null }, { accountingReady: true, limit: 20, remaining: 1 }])
    expect(aiMapUpgradeMessage({ ...free, aiResponses })).toBeUndefined();
});

test('AI presentation access needs workspace membership and page edit access, and unknown access does not block', () => {
  expect(presentationAIAccessReason({ role: Role.Guest, canWrite: true, permissionsLoaded: true })).toMatch(/Guests can’t use AI/);
  expect(presentationAIAccessReason({ role: Role.Member, canWrite: false, permissionsLoaded: true })).toMatch(/edit access/);
  expect(presentationAIAccessReason({ role: Role.Member, canWrite: false, permissionsLoaded: false })).toBeUndefined();
  expect(presentationAIAccessReason({ role: Role.Owner, canWrite: true, permissionsLoaded: true })).toBeUndefined();
  expect(presentationAIAccessReason({ canWrite: true, permissionsLoaded: true })).toBeUndefined();
});
