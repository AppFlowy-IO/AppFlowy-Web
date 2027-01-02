import { useCallback, useEffect, useState } from 'react';
import { useMatch, useSearchParams } from 'react-router-dom';

import { useIsAuthenticatedOptional } from '@/components/main/app.hooks';

export function useImport() {
  const isAuthenticated = useIsAuthenticatedOptional();
  const [search, setSearch] = useSearchParams();
  // The workspace embeds this importer, but /import is itself an explicit request.
  const isImport = useMatch('/import') !== null || search.get('action') === 'import';
  const [loginOpen, setLoginOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const url = window.location.href;
  const source = search.get('source');

  useEffect(() => {
    if (!isImport) return;
    setLoginOpen(!isAuthenticated);
    setOpen(isAuthenticated);
  }, [isAuthenticated, isImport]);

  const handleLoginClose = useCallback(() => {
    setLoginOpen(false);
    setSearch((prev) => {
      prev.delete('action');
      prev.delete('source');
      return prev;
    });
  }, [setSearch]);

  const handleImportClose = useCallback(() => {
    setOpen(false);
    setSearch((prev) => {
      prev.delete('action');
      prev.delete('source');
      return prev;
    });
  }, [setSearch]);

  return {
    loginOpen,
    handleLoginClose,
    url,
    open,
    handleImportClose,
    source,
  };
}