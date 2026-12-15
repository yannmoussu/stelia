import type { ReactNode } from 'react';
import { Brand } from '../public/Brand';

export function IdentityCard({ title, children }: { title: string; children: ReactNode }) {
  return <main className="min-h-svh p-4 grid place-items-center sm:p-8 bg-cover bg-center" style={{ backgroundImage: 'linear-gradient(100deg,#f3f8ff66,#e2edff66),url(/optique.webp)' }}>
    <div className="glass-panel p-6 sm:p-9 w-full max-w-[450px] space-y-5 min-w-0">
      <Brand/>
      <h1 className="text-2xl sm:text-3xl tracking-tight font-bold">{title}</h1>
      {children}
    </div>
  </main>;
}
