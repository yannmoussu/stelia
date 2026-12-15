import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { AuthProvider } from './AuthContext';
import { useAuth } from './context';
import { consultationService } from '../services/consultationService';
import { consultationFixture, secondConsultationId, userId } from '../test/fixtures';

const owner = { id: userId, username: 'alice' };
const other = { id: secondConsultationId, username: 'bob' };

function Form() {
  const { session } = useAuth();
  const [text, setText] = useState('');
  return session && <input aria-label="Note privée" value={text} onChange={(event) => setText(event.target.value)} />;
}

afterEach(() => vi.unstubAllGlobals());

describe('account continuity across tabs', () => {
  it('locks on focus after another login and restores only the original form with its unsaved text', async () => {
    let account = owner;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST' && init.body && JSON.parse(String(init.body)).username === owner.username) account = owner;
      return Response.json({ user: account });
    }));
    render(<AuthProvider><Form /></AuthProvider>);
    const field = await screen.findByRole('textbox');
    fireEvent.change(field, { target: { value: 'Brouillon du praticien initial' } });
    account = other;
    fireEvent.focus(window);
    await screen.findByText('Espace verrouillé');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(field.closest('[inert]')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Mot de passe'), 'secret');
    await userEvent.click(screen.getByRole('button', { name: 'Reprendre mon travail' }));
    expect(await screen.findByRole('textbox')).toHaveProperty('value', 'Brouillon du praticien initial');
    expect(account.id).toBe(owner.id);
  });

  it('discards an initial session check if the cookie changes before the response', async () => {
    const channel = new EventTarget();
    vi.stubGlobal('BroadcastChannel', class {
      addEventListener = channel.addEventListener.bind(channel);
      removeEventListener = channel.removeEventListener.bind(channel);
      close = vi.fn();
    });
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const fetch = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(Response.json({ user: other }));
    vi.stubGlobal('fetch', fetch);
    function Identity() { return <span>{useAuth().session?.user.username}</span>; }
    render(<AuthProvider><Identity /></AuthProvider>);
    await act(async () => { channel.dispatchEvent(new MessageEvent('message', { data: 'changed' })); });
    expect(await screen.findByText('bob')).toBeTruthy();
    await act(async () => { finish(Response.json({ user: owner })); });
    expect(screen.queryByText('alice')).toBeNull();
    expect(screen.getByText('bob')).toBeTruthy();
  });

  it('hides stale data on a broadcast and only unlocks when the expected session is active again', async () => {
    const channel = new EventTarget();
    vi.stubGlobal('BroadcastChannel', class {
      addEventListener = channel.addEventListener.bind(channel);
      removeEventListener = channel.removeEventListener.bind(channel);
      close = vi.fn();
    });
    let account = owner;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ user: account })));
    render(<AuthProvider><Form /></AuthProvider>);
    await screen.findByRole('textbox');
    account = other;
    await act(async () => { channel.dispatchEvent(new MessageEvent('message', { data: 'changed' })); });
    expect(screen.queryByRole('textbox')).toBeNull();
    account = owner;
    await act(async () => { channel.dispatchEvent(new MessageEvent('message', { data: 'changed' })); });
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('binds creation to the original owner even before a tab notification and locks on server mismatch', async () => {
    let account = owner;
    const fetch = vi.fn(async (url: string) => url.endsWith('/consultations')
      ? Response.json({ error: { code: 'ACCOUNT_CHANGED', message: 'Compte différent' } }, { status: 409 })
      : Response.json({ user: account }));
    vi.stubGlobal('fetch', fetch);
    render(<AuthProvider><Form /></AuthProvider>);
    await screen.findByRole('textbox');
    account = other;
    const { patient, consultationDate, consultationType } = consultationFixture();
    await act(async () => {
      await expect(consultationService.createConsultation({ patient, consultationDate, consultationType }, userId))
        .rejects.toMatchObject({ status: 409, code: 'ACCOUNT_CHANGED' });
    });
    expect(fetch).toHaveBeenCalledWith('/api/consultations', expect.objectContaining({
      headers: expect.objectContaining({ 'X-Stelia-User': userId }),
    }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(screen.getByText('Espace verrouillé')).toBeTruthy();
  });
});
