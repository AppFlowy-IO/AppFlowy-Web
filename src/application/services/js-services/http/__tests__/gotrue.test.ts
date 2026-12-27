import { createHash, webcrypto } from 'node:crypto';

import { beginLoginPKCE, takeLoginVerifier } from '../login-pkce';

const mockGrantClient = {
  defaults: {
    baseURL: '',
  },
  interceptors: {
    response: { use: jest.fn() },
    request: {
      use: jest.fn(),
    },
  },
  post: jest.fn(),
};

const mockAxiosCreate = jest.fn((config?: { baseURL?: string }) => {
  mockGrantClient.defaults.baseURL = config?.baseURL || '';
  return mockGrantClient;
});

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: mockAxiosCreate,
    isAxiosError: (error: unknown) => Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
  },
  create: mockAxiosCreate,
}));

jest.mock('@/application/session/token', () => ({
  captureTokenSession: jest.fn(() => ({ generation: 1, userId: null })),
  getTokenParsed: jest.fn(),
  isTokenSessionCurrent: jest.fn(() => true),
  invalidToken: jest.fn(),
  saveGoTrueAuth: jest.fn(() => true),
}));

jest.mock('../cloud-auth', () => ({
  verifyToken: jest.fn(),
}));

jest.mock('@/utils/log', () => ({
  Log: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

const { signInWithUrl } = jest.requireActual<typeof import('../auth-api')>('../auth-api');
const {
  initGrantService,
  changePassword,
  forgotPassword,
  refreshToken,
  signInDiscord,
  signInGithub,
  signInGoogle,
  signInOTP,
  signInWithPassword,
  signInWithMagicLink,
  signUpWithPassword,
  signInSaml,
} = jest.requireActual<typeof import('../gotrue')>('../gotrue');
const { verifyToken } = jest.requireMock('../cloud-auth') as { verifyToken: jest.Mock };
const { getTokenParsed, invalidToken, isTokenSessionCurrent, saveGoTrueAuth } = jest.requireMock('@/application/session/token') as {
  getTokenParsed: jest.Mock;
  invalidToken: jest.Mock;
  isTokenSessionCurrent: jest.Mock;
  saveGoTrueAuth: jest.Mock;
};

type AuthVariant = 'password' | 'oauth' | 'otp';

beforeAll(() => Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto }));

function callbackWithCode() {
  const { callback } = beginLoginPKCE(window.location.origin + '/auth/callback');

  return callback + '&code=return-code';
}

describe('GoTrue login token completion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGrantClient.post.mockReset();
    localStorage.clear();
    initGrantService('http://localhost/gotrue');
  });

  it('tags the endpoint without losing the Axios response used for session recovery', async () => {
    const reject = mockGrantClient.interceptors.response.use.mock.calls.at(-1)?.[1];
    const response = { status: 401, data: { code: 401, msg: 'private authentication diagnostic' } };
    const authError = { isAxiosError: true, response, message: 'Request failed' };
    const networkError = { isAxiosError: true, code: 'ERR_NETWORK', message: 'offline' };

    await expect(reject(authError)).rejects.toBe(authError);
    expect(authError).toMatchObject({ sourceDomain: 'gotrue', response });
    await expect(reject(networkError)).rejects.toBe(networkError);
    expect(networkError).toMatchObject({ sourceDomain: 'transport' });
    expect(invalidToken).not.toHaveBeenCalled();
  });

  it('refreshes and saves the token after AppFlowy Cloud verifies the password login token', async () => {
    const loginToken = {
      access_token: 'login-access-token',
      expires_at: 123,
      refresh_token: 'login-refresh-token',
    };
    const refreshedToken = {
      access_token: 'refreshed-access-token',
      expires_at: 456,
      refresh_token: 'refreshed-refresh-token',
    };

    mockGrantClient.post.mockResolvedValueOnce({ data: loginToken }).mockResolvedValueOnce({ data: refreshedToken });
    (verifyToken).mockResolvedValueOnce({ is_new: false });

    await signInWithPassword({
      email: 'admin@example.com',
      password: 'password',
      redirectTo: '/app',
    });

    expect(mockGrantClient.post).toHaveBeenNthCalledWith(1, '/token?grant_type=password', {
      email: 'admin@example.com',
      password: 'password',
    });
    expect(verifyToken).toHaveBeenCalledWith(loginToken.access_token);
    expect(mockGrantClient.post).toHaveBeenNthCalledWith(2, '/token?grant_type=refresh_token', {
      refresh_token: loginToken.refresh_token,
    });
    expect(saveGoTrueAuth).toHaveBeenCalledTimes(1);
    expect(saveGoTrueAuth).toHaveBeenCalledWith(JSON.stringify(refreshedToken));
  });

  it('rejects the refresh when the new token cannot be persisted', async () => {
    const refreshedToken = {
      access_token: 'refreshed-access-token',
      expires_at: 456,
      refresh_token: 'refreshed-refresh-token',
    };

    mockGrantClient.post.mockResolvedValueOnce({ data: refreshedToken });
    saveGoTrueAuth.mockReturnValueOnce(false);

    await expect(refreshToken('stored-refresh-token')).rejects.toThrow('Failed to persist refreshed token');
    expect(saveGoTrueAuth).toHaveBeenCalledWith(JSON.stringify(refreshedToken), { generation: 1, userId: null });
  });

  it('uses the same verify-refresh-save flow for OAuth callback tokens', async () => {
    const refreshedToken = {
      access_token: 'oauth-refreshed-access-token',
      expires_at: 456,
      refresh_token: 'oauth-refreshed-refresh-token',
    };

    mockGrantClient.post.mockResolvedValueOnce({ data: createToken('oauth') }).mockResolvedValueOnce({ data: refreshedToken });
    verifyToken.mockResolvedValueOnce({ is_new: false });
    const callback = callbackWithCode();

    await signInWithUrl(callback);
    await expect(signInWithUrl(callback)).rejects.toThrow('expired');

    expect(verifyToken).toHaveBeenCalledWith('oauth-access-token');
    expect(mockGrantClient.post).toHaveBeenCalledWith('/token?grant_type=refresh_token', {
      refresh_token: 'oauth-refresh-token',
    });
    expect(saveGoTrueAuth).toHaveBeenCalledTimes(1);
    expect(saveGoTrueAuth).toHaveBeenCalledWith(JSON.stringify(refreshedToken));
  });

  it('uses the same verify-refresh-save flow for email OTP tokens', async () => {
    const otpToken = {
      access_token: 'otp-access-token',
      expires_at: 123,
      refresh_token: 'otp-refresh-token',
    };
    const refreshedToken = {
      access_token: 'otp-refreshed-access-token',
      expires_at: 456,
      refresh_token: 'otp-refreshed-refresh-token',
    };

    mockGrantClient.post.mockResolvedValueOnce({ data: otpToken }).mockResolvedValueOnce({ data: refreshedToken });
    verifyToken.mockResolvedValueOnce({ is_new: false });

    await signInOTP({
      email: 'admin@example.com',
      code: '123456',
    });

    expect(mockGrantClient.post).toHaveBeenNthCalledWith(1, '/verify', {
      email: 'admin@example.com',
      token: '123456',
      type: 'magiclink',
    });
    expect(verifyToken).toHaveBeenCalledWith(otpToken.access_token);
    expect(mockGrantClient.post).toHaveBeenNthCalledWith(2, '/token?grant_type=refresh_token', {
      refresh_token: otpToken.refresh_token,
    });
    expect(saveGoTrueAuth).toHaveBeenCalledTimes(1);
    expect(saveGoTrueAuth).toHaveBeenCalledWith(JSON.stringify(refreshedToken));
  });

  it.each<AuthVariant>(['password', 'oauth', 'otp'])(
    'rejects and skips refresh/save when AppFlowy Cloud verification fails for %s sign-in',
    async (variant) => {
      const initialToken = createToken(`${variant}-initial`);

      queueInitialSignInResponse(initialToken);
      verifyToken.mockRejectedValueOnce({
        code: 401,
        message: 'Backend says no [request-id]',
      });

      await expect(runAuthVariant(variant)).rejects.toMatchObject({ code: 401, sourceDomain: 'http', diagnosticMessage: 'Backend says no [request-id]', message: 'Sign in to continue.' });
      expect(refreshTokenCalls()).toHaveLength(0);
      expect(saveGoTrueAuth).not.toHaveBeenCalled();
    }
  );

  it.each(['masked', 'registered', 'confirmation'])('uses the check-email result for %s signup', async (kind) => {
    if (kind === 'registered') {
      mockGrantClient.post.mockRejectedValueOnce({ response: { status: 422, data: { error_code: 'email_exists' } } });
    } else {
      const data = kind === 'masked' ? { identities: [] } : { confirmation_sent_at: 'today' };

      mockGrantClient.post.mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: {} });
    }

    await expect(signUpWithPassword({ email: 'user@example.test', password: 'test-password', redirectTo: '/app' }))
      .rejects.toMatchObject({ message: 'confirmation_email_sent' });
    expect(saveGoTrueAuth).not.toHaveBeenCalled();
  });

  it('binds signup and confirmation resends to the same browser across tabs', async () => {
    mockGrantClient.post.mockResolvedValueOnce({ data: { confirmation_sent_at: 'today' } }).mockResolvedValueOnce({ data: {} });
    await expect(signUpWithPassword({ email: 'user@example.test', password: 'test-password', redirectTo: '/app' }))
      .rejects.toMatchObject({ message: 'confirmation_email_sent' });

    const [[, signup, signupOptions], [, resend, resendOptions]] = mockGrantClient.post.mock.calls;

    expect(resendOptions.params.redirect_to).toBe(signupOptions.params.redirect_to);
    expect(resend.code_challenge).toBe(signup.code_challenge);
    expect(resend.code_challenge_method).toBe('s256');
    sessionStorage.clear();
    const verifier = takeLoginVerifier(new URL(signupOptions.params.redirect_to));

    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(signup.code_challenge);
  });

  it('explains SAML enforcement when an older password form is already open', async () => {
    mockGrantClient.post.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 403, data: { error_code: 'saml_sso_required', msg: 'private diagnostic' } },
    });

    await expect(
      signInWithPassword({ email: 'a@example.test', password: 'test', redirectTo: '/app' })
    ).rejects.toMatchObject({
      errorCode: 'saml_sso_required',
      message: 'Your organization requires single sign-on. Sign in with SSO using your work email.',
    });
    expect(saveGoTrueAuth).not.toHaveBeenCalled();
  });

  it('sends an explicit provider instead of a domain while preserving PKCE', async () => {
    mockGrantClient.post.mockResolvedValueOnce({ data: { url: 'http://localhost/' } });
    await signInSaml(window.location.origin + '/auth/callback', 'example.test', 'provider-two');

    const [path, body] = mockGrantClient.post.mock.calls[0];

    expect(path).toBe('/sso');
    expect(body).toMatchObject({ provider_id: 'provider-two', code_challenge_method: 's256', skip_http_redirect: true });
    expect(body).not.toHaveProperty('domain');
  });

  it.each(['magic', 'saml'])('binds the %s redirect to an S256 verifier', async (provider) => {
    mockGrantClient.post.mockResolvedValueOnce({ data: { url: 'http://localhost/' } });
    if (provider === 'magic') {
      await signInWithMagicLink('user@example.test', window.location.origin + '/auth/callback');
      sessionStorage.clear(); // The link opened in a second tab.
    } else {
      await signInSaml(window.location.origin + '/auth/callback', 'example.test');
      expect(mockGrantClient.post.mock.calls[0][1]).toMatchObject({ domain: 'example.test' });
      expect(mockGrantClient.post.mock.calls[0][1]).not.toHaveProperty('provider_id');
    }

    const [, body, options] = mockGrantClient.post.mock.calls[0];
    const callback = new URL(body.redirect_to || options.params.redirect_to);

    expect(body.code_challenge_method).toBe('s256');
    expect(createHash('sha256').update(takeLoginVerifier(callback)).digest('base64url')).toBe(body.code_challenge);
  });

  it('rejects an unsolicited callback without affecting the signed-in account', async () => {
    localStorage.setItem('token', 'prior-session');
    await expect(signInWithUrl('http://localhost/auth/callback#access_token=a&refresh_token=b')).rejects.toThrow();
    await expect(signInWithUrl('http://localhost/auth/callback?code=unknown')).rejects.toThrow();
    expect(mockGrantClient.post).not.toHaveBeenCalled();
    expect(localStorage.getItem('token')).toBe('prior-session');
  });

  it.each(['password', 'signup', 'otp', 'oauth'] as const)('discards a %s login if the account switches during the grant', async (variant) => {
    mockGrantClient.post.mockImplementationOnce(async () => {
      isTokenSessionCurrent.mockReturnValueOnce(false);
      return { data: createToken('superseded') };
    });
    const login = variant === 'signup'
      ? signUpWithPassword({ email: 'user@example.test', password: 'test', redirectTo: '/app' })
      : runAuthVariant(variant);

    await expect(login).rejects.toThrow('Login session changed');
    expect(verifyToken).not.toHaveBeenCalled();
    expect(saveGoTrueAuth).not.toHaveBeenCalled();
  });

  it('preserves the existing login if the replacement cannot be verified', async () => {
    localStorage.setItem('token', 'prior-session');
    mockGrantClient.post.mockResolvedValueOnce({ data: createToken('new') });
    verifyToken.mockRejectedValueOnce({ code: 401, message: 'invalid' });
    await expect(signInWithPassword({ email: 'a@example.test', password: 'test', redirectTo: '/app' })).rejects.toBeDefined();
    expect(localStorage.getItem('token')).toBe('prior-session');
    expect(saveGoTrueAuth).not.toHaveBeenCalled();
  });
});

describe('GoTrue recovery session consistency', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGrantClient.post.mockReset();
    initGrantService('http://localhost/gotrue');
  });

  it('does not invalidate an existing session when password recovery fails', async () => {
    mockGrantClient.post.mockRejectedValueOnce(new Error('Recovery service unavailable'));

    await expect(forgotPassword({ email: 'admin@example.com' })).rejects.toMatchObject({
      code: -1, sourceDomain: 'client', diagnosticMessage: 'Recovery service unavailable',
      message: 'Error -1: Something went wrong. Contact support if this keeps happening.',
    });
    expect(invalidToken).not.toHaveBeenCalled();
  });

  it('keeps the session after a non-authentication password-change failure', async () => {
    getTokenParsed.mockReturnValue({ access_token: 'access-token' });
    mockGrantClient.post.mockRejectedValueOnce({
      message: 'Server unavailable',
      response: { status: 503, data: { msg: 'Server unavailable' } },
    });

    await expect(changePassword({ password: 'new-password' })).rejects.toMatchObject({
      code: 503, httpStatus: 503, sourceDomain: 'gotrue', diagnosticMessage: 'Server unavailable',
      message: "AppFlowy isn't available right now. Try again later.",
    });
    expect(invalidToken).not.toHaveBeenCalled();
  });

  it('invalidates storage and UI atomically after an unauthorized password change', async () => {
    getTokenParsed.mockReturnValue({ access_token: 'expired-access-token' });
    mockGrantClient.post.mockRejectedValueOnce({
      message: 'Unauthorized',
      response: { status: 401, data: { msg: 'Unauthorized' } },
    });

    await expect(changePassword({ password: 'new-password' })).rejects.toMatchObject({
      code: 401, httpStatus: 401, sourceDomain: 'gotrue', diagnosticMessage: 'Unauthorized',
      message: 'Sign in to continue.',
    });
    expect(invalidToken).toHaveBeenCalledTimes(1);
  });
});

describe('GoTrue provider redirects', () => {
  const assign = jest.fn();
  const originalLocation = window.location;

  beforeAll(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        assign,
      },
    });
  });

  afterAll(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    initGrantService('http://localhost/gotrue');
  });

  it.each([['google', signInGoogle], ['github', signInGithub], ['discord', signInDiscord]] as const)(
    'binds the %s provider redirect to a one-use S256 exchange', async (provider, start) => {
      await start('http://localhost/auth/callback');
      const destination = new URL(assign.mock.calls[0][0]);

      expect(destination.searchParams.get('provider')).toBe(provider);
      expect(destination.searchParams.get('code_challenge_method')).toBe('s256');
      const callback = new URL(destination.searchParams.get('redirect_to')!);
        const verifier = takeLoginVerifier(callback);

      expect(createHash('sha256').update(verifier).digest('base64url')).toBe(destination.searchParams.get('code_challenge'));
      expect(() => takeLoginVerifier(callback)).toThrow();
    }
  );
});

function createToken(prefix: string) {
  return {
    access_token: `${prefix}-access-token`,
    expires_at: 123,
    refresh_token: `${prefix}-refresh-token`,
  };
}

function queueInitialSignInResponse(token: ReturnType<typeof createToken>) {
  mockGrantClient.post.mockResolvedValueOnce({ data: token });
}

function refreshTokenCalls() {
  return mockGrantClient.post.mock.calls.filter(([url]) => url === '/token?grant_type=refresh_token');
}

async function runAuthVariant(variant: AuthVariant) {
  switch (variant) {
    case 'password':
      return signInWithPassword({
        email: 'admin@example.com',
        password: 'password',
        redirectTo: '/app',
      });
    case 'oauth':
      return signInWithUrl(callbackWithCode());
    case 'otp':
      return signInOTP({
        email: 'admin@example.com',
        code: '123456',
      });
  }
}
