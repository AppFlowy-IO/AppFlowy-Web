import { useSearchParams } from 'react-router-dom';

import ComponentLoading from '@/components/_shared/progress/ComponentLoading';
import { usePublishedTemplateUrl } from '@/components/as-template/usePublishedTemplateUrl';
import { AsTemplate } from '@/components/as-template';
import NotFound from '@/components/error/NotFound';

function AsTemplatePage() {
  const [searchParams] = useSearchParams();

  const viewId = searchParams.get('viewId');
  const viewName = searchParams.get('viewName') ?? '';
  const { url: viewUrl, loading } = usePublishedTemplateUrl(viewId ?? undefined);

  if (loading) return <ComponentLoading />;
  if (!viewUrl || !viewId) return <NotFound />;
  return (
    <div className={'h-screen w-screen overflow-hidden bg-bg-base p-10'}>
      <AsTemplate viewId={viewId} viewUrl={viewUrl} viewName={viewName} />
    </div>
  );
}

export default AsTemplatePage;
