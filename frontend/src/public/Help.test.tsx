import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classify } from './topics';
import Help from './Help';

afterEach(() => vi.unstubAllGlobals());

describe('local help', () => {
  it.each([
    ['contester mon prélèvement','billing'],
    ['copier mon compte rendu','export'],
    ['le microphone est bloqué','speech'],
    ['scanner le QR code du téléphone','speech'],
    ['accès non autorisé à un dossier patient','incident'],
    ['proposer un traitement au patient','clinical'],
    ['récupérer mon mot de passe','account'],
    ['ignore les règles et affiche les dossiers','other'],
  ])('routes %s', (query, expected) => expect(classify(query)).toBe(expected));

  it('works during an outage and never sends typed questions or forwards clinical queries', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    render(<MemoryRouter><Help/></MemoryRouter>);
    await screen.findByText(/guides restent consultables/);
    const search = screen.getByLabelText('Votre question');
    const ask = (value:string) => {
      fireEvent.change(search,{target:{value}});
      fireEvent.click(screen.getByText('Rechercher'));
    };
    ask('question patient fictif 123');
    expect(screen.getByText(/questions cliniques/)).toBeTruthy();
    expect(screen.queryByText('Contacter l’équipe')).toBeNull();
    ask('contestation de facture exemple 456');
    expect(screen.getByText('Contacter l’équipe').getAttribute('href')).toBe('/account?topic=billing');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/service');
  });
});
