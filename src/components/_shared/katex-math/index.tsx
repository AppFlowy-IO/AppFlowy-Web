import { type ComponentProps, lazy, Suspense } from 'react';

const Renderer = lazy(() => import('./KatexMath'));

// Cold loads must not briefly expose the TeX source as document text.
const placeholder = (
  <span aria-busy='true' className='inline-block h-[1em] w-[4em] max-w-full rounded bg-fill-content-hover align-middle' />
);

export function KatexMath(props: ComponentProps<typeof Renderer>) {
  return (
    <Suspense fallback={placeholder}>
      <Renderer {...props} />
    </Suspense>
  );
}
