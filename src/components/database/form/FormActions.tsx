import { FormPreviewButton } from './FormPreviewButton';
import { FormShareButton } from './FormShareButton';
import { useFormQuestions } from './useFormQuestions';

/** Header and body share the view-scoped sharing service. */
export default function FormActions() {
  const { snapshot, fields, fieldsVersion, brokenQuestion } = useFormQuestions();

  return (
    <div data-testid='form-actions' className='flex items-center gap-1'>
      <FormPreviewButton snapshot={snapshot} fieldsMap={fields} fieldsVersion={fieldsVersion} />
      <FormShareButton brokenQuestion={brokenQuestion} />
    </div>
  );
}
