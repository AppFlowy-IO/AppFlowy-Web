import { act, renderHook } from '@testing-library/react';

import { useMayKnowVerification } from '@/application/page-verification/capability';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, ServerInfoState, updateServerInfo } from '@/utils/server-info';

const answer = (enable_page_verification?: boolean): ServerInfoState => ({
  status: 'available',
  info: { enable_page_history: true, enable_page_verification },
});
const say = (state: ServerInfoState) => act(() => updateServerInfo(getCloudBaseURL(), state));

afterEach(() => {
  say({ status: 'unsupported' });
  say(SERVER_INFO_LOADING);
});

it('follows what the server says about page verification', () => {
  const { result } = renderHook(useMayKnowVerification);

  // Statuses do not wait for the first answer.
  expect(result.current).toBe(true);
  say(answer());
  expect(result.current).toBe(false);
  // An older server stays one while it cannot be reached.
  say({ status: 'unavailable' });
  expect(result.current).toBe(false);
  say(answer(true));
  expect(result.current).toBe(true);
  say({ status: 'unavailable' });
  expect(result.current).toBe(true);
  say(answer(false));
  expect(result.current).toBe(false);
  // It does not even describe itself.
  say(answer(true));
  say({ status: 'unsupported' });
  expect(result.current).toBe(false);
});
