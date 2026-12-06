export function FormMessageLayout({
  title,
  body,
  action,
  testid,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
  testid?: string;
}) {
  return (
    <div data-testid={testid} className='flex h-screen flex-col items-center justify-center gap-3 px-6 text-center'>
      <h1 className='text-2xl font-semibold'>{title}</h1>
      <p className='max-w-md text-text-caption'>{body}</p>
      {action}
    </div>
  );
}

export function FormNotFound() {
  return (
    <FormMessageLayout
      testid='public-not-found'
      title='Form not found'
      body='This form does not exist or is no longer available.'
    />
  );
}
