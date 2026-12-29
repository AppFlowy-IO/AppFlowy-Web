import { useParams } from 'react-router-dom';
import { validate as isUuid } from 'uuid';

import NotFound from '@/components/error/NotFound';
import { FormNotFound } from '@/components/form/FormMessageLayout';
import { PublishView } from '@/components/publish';

function PublishPage() {
  const { namespace, publishName } = useParams();

  if (!namespace || !publishName) return <NotFound />;
  const isFormFallback = namespace.toLowerCase() === 'form' && isUuid(publishName);

  return (
    <PublishView
      namespace={namespace}
      publishName={publishName}
      notFoundFallback={isFormFallback ? <FormNotFound /> : undefined}
    />
  );
}

export default PublishPage;
