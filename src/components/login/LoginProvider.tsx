import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AuthService } from '@/application/services/domains';
import {
  AuthProvider,
  CUSTOM_PROVIDER_PREFIX,
  CustomAuthProvider,
  CustomAuthProviderId,
  LdapAuthProvider,
  LoginProviderId,
  isCustomAuthProviderId,
} from '@/application/types';
import { ReactComponent as AppleSvg } from '@/assets/login/apple.svg';
import { ReactComponent as DiscordSvg } from '@/assets/login/discord.svg';
import { ReactComponent as GithubSvg } from '@/assets/login/github.svg';
import { ReactComponent as GoogleSvg } from '@/assets/login/google.svg';
import { ReactComponent as SamlSvg } from '@/assets/login/saml.svg';
import { notify } from '@/components/_shared/notify';
import LdapLoginDialog from '@/components/login/LdapLoginDialog';
import SamlLoginDialog from '@/components/login/SamlLoginDialog';
import { Button } from '@/components/ui/button';

/**
 * Fallback only, for a server that predates `custom_providers` and therefore
 * sends no display name. `custom:okta-prod` reads as "Okta Prod" — close, but
 * not what an admin typed, which is why the name is preferred when present.
 */
function customProviderLabel(identifier: CustomAuthProviderId) {
  return identifier
    .slice(CUSTOM_PROVIDER_PREFIX.length)
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** Stable identities, so omitting a prop does not defeat the options memo. */
const NO_PROVIDERS: LoginProviderId[] = [];
const NO_CUSTOM_PROVIDERS: CustomAuthProvider[] = [];
const NO_LDAP_PROVIDERS: LdapAuthProvider[] = [];

interface LoginOption {
  key: string;
  label: string;
  value: LoginProviderId;
  Icon: typeof SamlSvg;
  ldapConnectionId?: string;
}

function LoginProvider({
  redirectTo,
  availableProviders = NO_PROVIDERS,
  customProviders = NO_CUSTOM_PROVIDERS,
  ldapProviders = NO_LDAP_PROVIDERS,
}: {
  redirectTo: string;
  availableProviders?: LoginProviderId[];
  customProviders?: CustomAuthProvider[];
  ldapProviders?: LdapAuthProvider[];
}) {
  const { t } = useTranslation();
  const [disclosure, setDisclosure] = useState<'keyboard' | 'pointer'>();
  // SAML SSO dialog state
  const [samlDialogOpen, setSamlDialogOpen] = useState(false);
  const [ldapDialogOpen, setLdapDialogOpen] = useState(false);
  const [selectedLdapConnectionId, setSelectedLdapConnectionId] = useState<string>();

  // Only render what this deployment actually serves. Built-in providers are
  // matched against the advertised list; custom OAuth/OIDC providers are named
  // per deployment, so they come from that list rather than from any local
  // table — an unadvertised provider has no button at all.
  const options = useMemo(() => {
    const advertised = new Set<LoginProviderId>(availableProviders);

    const builtIn: LoginOption[] = [
      {
        key: AuthProvider.GOOGLE,
        label: t('web.continueWithGoogle'),
        Icon: GoogleSvg,
        value: AuthProvider.GOOGLE,
      },
      {
        key: AuthProvider.APPLE,
        label: t('web.continueWithApple'),
        Icon: AppleSvg,
        value: AuthProvider.APPLE,
      },
      {
        key: AuthProvider.GITHUB,
        label: t('web.continueWithGithub'),
        value: AuthProvider.GITHUB,
        Icon: GithubSvg,
      },
      {
        key: AuthProvider.DISCORD,
        label: t('web.continueWithDiscord'),
        value: AuthProvider.DISCORD,
        Icon: DiscordSvg,
      },
      {
        key: AuthProvider.SAML,
        label: t('web.continueWithSaml'),
        value: AuthProvider.SAML,
        Icon: SamlSvg,
      },
    ].filter((option) => advertised.has(option.value));

    // Structured LDAP metadata is authoritative when present: each button
    // routes credentials to one directory. The flat `ldap` entry is retained
    // by the server for old clients, so it only becomes a generic choice when
    // this richer metadata is absent.
    const ldap: LoginOption[] =
      ldapProviders.length > 0
        ? ldapProviders.map((provider) => ({
            key: `ldap:${provider.id}`,
            label: t('web.continueWithProvider', {
              provider: provider.name || 'LDAP',
              interpolation: { escapeValue: false },
            }),
            value: AuthProvider.LDAP,
            Icon: SamlSvg,
            ldapConnectionId: provider.id,
          }))
        : advertised.has(AuthProvider.LDAP)
        ? [
            {
              key: AuthProvider.LDAP,
              label: t('web.continueWithLdap'),
              value: AuthProvider.LDAP,
              Icon: SamlSvg,
            },
          ]
        : [];

    // The admin's chosen name wins; deriving a label from the identifier is only
    // a fallback for a server that does not send names. Blank names are dropped
    // rather than stored, so the `??` below cannot be satisfied by an empty one.
    const names = new Map(
      customProviders
        .filter((provider) => provider.name)
        .map((provider) => [provider.identifier, provider.name])
    );

    const custom: LoginOption[] = availableProviders.filter(isCustomAuthProviderId).map((identifier) => ({
      key: identifier,
      label: t('web.continueWithProvider', {
        provider: names.get(identifier) ?? customProviderLabel(identifier),
        // React escapes text nodes. i18next escaping here would render entity
        // strings literally (for example, `&amp;`) in the button label.
        interpolation: { escapeValue: false },
      }),
      value: identifier,
      Icon: SamlSvg,
    }));

    return [...builtIn, ...ldap, ...custom];
  }, [availableProviders, customProviders, ldapProviders, t]);

  // Handle SAML SSO login with email domain
  const handleSamlSubmit = useCallback(
    async (domain: string, providerId?: string) => {
      await AuthService.signInSaml({ redirectTo, domain, providerId });
    },
    [redirectTo]
  );

  // Completes server-side and returns tokens inline, so failures surface in the
  // dialog rather than as a redirect back to an error page.
  const handleLdapSubmit = useCallback(
    async (username: string, password: string) => {
      await AuthService.signInLdap({
        username,
        password,
        connectionId: selectedLdapConnectionId,
        redirectTo,
      });
    },
    [redirectTo, selectedLdapConnectionId]
  );

  const handleClick = useCallback(
    async (option: LoginOption) => {
      try {
        if (isCustomAuthProviderId(option.value)) {
          await AuthService.signInCustomProvider({ redirectTo, identifier: option.value });
          return;
        }

        switch (option.value) {
          case AuthProvider.GOOGLE:
            await AuthService.signInGoogle({ redirectTo });
            break;
          case AuthProvider.APPLE:
            await AuthService.signInApple({ redirectTo });
            break;
          case AuthProvider.GITHUB:
            await AuthService.signInGithub({ redirectTo });
            break;
          case AuthProvider.DISCORD:
            await AuthService.signInDiscord({ redirectTo });
            break;
          case AuthProvider.SAML:
            // Open SAML dialog to get user's email for domain identification
            setSamlDialogOpen(true);
            return;
          case AuthProvider.LDAP:
            setSelectedLdapConnectionId(option.ldapConnectionId);
            setLdapDialogOpen(true);
            return;
        }
      } catch (e) {
        notify.error(t('web.signInError'));
      }
    },
    [t, redirectTo]
  );

  const renderOption = (option: LoginOption, autoFocus = false) => (
    <Button
      key={option.key}
      size='lg'
      variant='outline'
      className='w-full'
      autoFocus={autoFocus}
      onClick={() => handleClick(option)}
    >
      <option.Icon aria-hidden className='h-5 w-5' />
      <span className='min-w-0'>{option.label}</span>
    </Button>
  );

  if (options.length === 0) return null;

  return (
    <div className='flex w-full flex-col gap-3'>
      {options.slice(0, 2).map((option) => renderOption(option))}
      {options.length > 2 && (
        disclosure ? (
          <div className='login-more-providers flex w-full flex-col gap-3' data-trigger={disclosure}>
            {options.slice(2).map((option, index) => renderOption(option, disclosure === 'keyboard' && index === 0))}
          </div>
        ) : (
          <Button
            variant='link'
            onClick={(event) => setDisclosure(event.detail === 0 ? 'keyboard' : 'pointer')}
            className='w-full'
          >
            {t('web.moreOptions')}
          </Button>
        )
      )}

      <SamlLoginDialog
        open={samlDialogOpen}
        onOpenChange={setSamlDialogOpen}
        onSubmit={handleSamlSubmit}
      />

      <LdapLoginDialog
        open={ldapDialogOpen}
        onOpenChange={setLdapDialogOpen}
        onSubmit={handleLdapSubmit}
      />
    </div>
  );
}

export default LoginProvider;
