import type { ReactNode } from 'react';

import { ReactComponent as Logo } from '@/assets/icons/logo.svg';

import './login.css';

export function LoginStep({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className='login-step flex w-full flex-col items-center gap-5 text-text-primary'>
      <header className='flex flex-col items-center gap-4 text-center'>
        <a href='/' aria-label='AppFlowy' className='rounded-400'>
          <Logo aria-hidden className='h-11 w-11' />
        </a>
        <h1 className='text-2xl font-semibold leading-[1.2] tracking-[-0.02em]'>{title}</h1>
      </header>
      {children}
    </div>
  );
}
