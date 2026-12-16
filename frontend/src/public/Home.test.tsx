import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapabilityContext, unavailable } from '../features/capabilities';
import Home from './Home';
import { Contacts } from './Contacts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('public demo', () => {
  it('lets visitors correct the right eye, validate and reset without an API or microphone', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const user = userEvent.setup();
    render(<MemoryRouter><Home/></MemoryRouter>);
    expect(screen.getByText('Paiement en ligne indisponible.', {exact:false})).toBeTruthy();
    await user.click(screen.getByText('Structurer le bilan'));
    expect(screen.getByText('8/10')).toBeTruthy();
    await user.click(screen.getByText('Validez votre bilan'));
    expect(screen.queryByText('Bilan validé')).toBeNull();
    await user.click(screen.getByText('Corriger à 9/10'));
    await user.click(screen.getByText('Valider l’exemple'));
    expect(screen.getByText('9/10')).toBeTruthy();
    expect(screen.getByText('10/10')).toBeTruthy();
    await user.click(screen.getByText('Recommencer'));
    expect(screen.queryByText('Bilan validé')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('describes the private manual pilot without promising automatic generation', () => {
    render(<MemoryRouter><CapabilityContext.Provider value={{ ...unavailable, pilot: true, speech: true }}>
      <Home/>
    </CapabilityContext.Provider></MemoryRouter>);
    expect(screen.getByText('Espace pilote pour orthoptistes')).toBeTruthy();
    expect(screen.getByText(/Dictez un cas fictif/)).toBeTruthy();
    expect(screen.queryByRole('link', {name:'Créer mon espace'})).toBeNull();
    expect(screen.getByRole('link', {name:'Se connecter'}).getAttribute('href')).toBe('/login');
  });

  it('shows the configured price and limits and links only to open registration', () => {
    render(<MemoryRouter><CapabilityContext.Provider value={{ ...unavailable, registration:true, priceCents:2490, monthlyMinutes:90, monthlyGenerations:30 }}>
      <Home/>
    </CapabilityContext.Provider></MemoryRouter>);
    expect(screen.getByText('24,90 €')).toBeTruthy();
    expect(screen.getByText('90 minutes de transcription')).toBeTruthy();
    expect(screen.getByText('30 propositions de compte rendu')).toBeTruthy();
    expect(screen.getAllByRole('link', {name:'Créer mon espace'}).every(link=>link.getAttribute('href')==='/register')).toBe(true);
  });

  it('opens the compact menu for keyboard users, then returns focus on escape',async()=>{
    const user = userEvent.setup();
    render(<MemoryRouter><Home/></MemoryRouter>);
    const menu=screen.getByRole('button',{name:'Menu'});
    await user.click(menu);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link',{name:'Fonctionnement'}));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
  });

  it('hides unconfirmed and invalid contacts', () => {
    vi.stubEnv('VITE_PUBLIC_PHONE','javascript:void(0)');
    vi.stubEnv('VITE_PUBLIC_LINKEDIN','https://linkedin.com.example.org/in/invalid');
    render(<Contacts/>);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
