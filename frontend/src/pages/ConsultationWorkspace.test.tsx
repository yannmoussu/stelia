import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMedicalReport, type Consultation, type Session } from '@stelia/contracts';
import { CapabilityContext, unavailable } from '../features/capabilities';
import { ConsultationWorkspace } from './ConsultationWorkspace';
import { consultationService } from '../services/consultationService';
import { measure } from '../features/measure';
import { ApiError } from '../services/http';
import { consultationFixture, consultationId, deferred, secondConsultationId, userId } from '../test/fixtures';
import { FakeRecognition } from '../speech/testHelpers';

const auth = vi.hoisted(() => ({
  session: { user: { id: '123e4567-e89b-42d3-a456-426614174002', username: 'alice' } },
  locked: false, listeners: new Set<() => void>(), login: vi.fn(),
}));
vi.mock('../auth/context', async () => {
  const { useSyncExternalStore } = await import('react');
  return { useAuth: () => {
    const session = useSyncExternalStore((listener) => { auth.listeners.add(listener); return () => { auth.listeners.delete(listener); }; }, () => auth.session);
    return { session, locked: auth.locked, login: auth.login, logout: vi.fn(), loading: false, error: null, retry: vi.fn() };
  } };
});
vi.mock('../features/measure', () => ({ measure: vi.fn() }));
vi.mock('../services/consultationService', () => ({ consultationService: {
  revision: vi.fn(), getConsultation: vi.fn(), saveTranscript: vi.fn(), structure: vi.fn(), review: vi.fn(),
} }));

const recognitions: FakeRecognition[] = [];
let server: Consultation;
function renderWorkspace(path = `/consultation/${consultationId}`, strict = false, capabilities = { ...unavailable, ai: true, speech: true }) {
  const router = createMemoryRouter([
    { path: '/consultation/:id', element: <ConsultationWorkspace /> },
    { path: '/app', element: <h1>Consultations destination</h1> },
    { path: '/logout', element: <h1>Déconnexion destination</h1> },
  ], { initialEntries: [path] });
  const tree = <CapabilityContext.Provider value={capabilities}><RouterProvider router={router} /></CapabilityContext.Provider>;
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return router;
}
function textInput() { return screen.getByLabelText('Observations et transcription') as HTMLTextAreaElement; }
async function startSpeech() {
  await screen.findByLabelText('Observations et transcription');
  const computer = screen.queryByText('Dicter sur mon ordinateur');
  if (computer) await userEvent.click(computer);
  await userEvent.click(await screen.findByRole('button', { name: 'Commencer la dictée' }));
  const recognition = recognitions.at(-1)!;
  act(() => { recognition.onstart?.(); });
  return recognition;
}
function setSession(session: Session) { act(() => { auth.session = session; auth.listeners.forEach((listener) => listener()); }); }

beforeEach(() => {
  vi.clearAllMocks(); recognitions.length = 0;
  auth.locked = false;
  auth.session = { user: { id: userId, username: 'alice' } };
  server = consultationFixture();
  vi.mocked(consultationService.revision).mockImplementation(async () => server.revision);
  vi.mocked(consultationService.getConsultation).mockImplementation(async (id) => id === secondConsultationId ? consultationFixture({ id, patient: { nom: 'Durand', prenom: 'Bob', date_naissance: null }, transcript: 'Dossier B' }) : server);
  vi.mocked(consultationService.saveTranscript).mockImplementation(async (_id, input) => { server = { ...server, transcript: input.transcript, revision: input.expectedRevision + 1 }; return server; });
  vi.stubGlobal('SpeechRecognition', class extends FakeRecognition { constructor() { super(); recognitions.push(this); } });
});
afterEach(() => vi.unstubAllGlobals());

describe('workspace data safety', () => {
  it('offers the two sources without opening the computer microphone and revokes a closed QR code', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id:consultationId, token:'a'.repeat(43), expiresIn:120000 }))
      .mockResolvedValueOnce(new Response(null, {status:204}));
    vi.stubGlobal('fetch', fetch);
    renderWorkspace(undefined, true);
    await userEvent.click(await screen.findByText('Dicter avec mon téléphone'));
    expect(await screen.findByRole('img', { name:'QR code de la consultation' })).toBeTruthy();
    expect(recognitions).toHaveLength(0);
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/pairings', expect.objectContaining({ method:'POST', body:JSON.stringify({consultationId}) }));
    await userEvent.click(screen.getByText('Changer d’appareil'));
    expect(fetch).toHaveBeenLastCalledWith('/api/pairings/' + consultationId, expect.objectContaining({ method:'DELETE' }));
    expect(screen.getByText('Dicter sur mon ordinateur')).toBeTruthy();
  });

  it('offers direct mobile dictation without starting until the user taps and only saves final words', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches:true }));
    renderWorkspace();
    const button = await screen.findByRole('button', {name:'Dicter'});
    expect(screen.queryByText('Dicter avec mon téléphone')).toBeNull();
    expect(recognitions).toHaveLength(0);
    await userEvent.click(button);
    const mic = recognitions[0]!;
    act(() => { mic.onstart?.(); mic.result([['Provisoire', false]]); });
    expect(textInput().value).toBe('Observations existantes');
    act(() => { mic.result([['Définitif', true]]); mic.onend?.(); });
    await userEvent.click(screen.getByText('Sauvegarder'));
    expect(server.transcript).toBe('Observations existantes Définitif');
  });

  it('stops a phone recording and saves late final words when the app is hidden', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches:true }));
    renderWorkspace();
    await userEvent.click(await screen.findByText('Dicter'));
    const mic = recognitions[0]!;
    act(() => { mic.onstart?.(); });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      fireEvent(document, new Event('visibilitychange'));
      expect(mic.stop).toHaveBeenCalledOnce();
      act(() => { mic.result([['Dernier segment', true]]); mic.onend?.(); });
      await waitFor(() => expect(server.transcript).toBe('Observations existantes Dernier segment'));
    } finally { hidden.mockRestore(); }
  });

  it('keeps the mobile keyboard available without any active provider', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches:true }));
    renderWorkspace(undefined, false, unavailable);
    await userEvent.click(await screen.findByRole('button', { name:'Dicter' }));
    expect(document.activeElement).toBe(textInput());
    expect(recognitions).toHaveLength(0);
  });

  it('only reloads a changed revision and keeps local report edits for review', async () => {
    renderWorkspace();
    await screen.findByLabelText('Observations et transcription');
    fireEvent.focus(window);
    await waitFor(() => expect(consultationService.revision).toHaveBeenCalled());
    expect(consultationService.getConsultation).toHaveBeenCalledTimes(1);
    server = { ...server, transcript: 'Dicté au téléphone', revision: 2 };
    fireEvent.focus(window);
    await waitFor(() => expect(textInput().value).toBe('Dicté au téléphone'));
    await userEvent.click(screen.getByText('Rédiger manuellement'));
    server = { ...server, transcript: 'Autre version', revision: 3 };
    fireEvent.focus(window);
    const refresh = await screen.findByText('Actualiser en gardant mes corrections');
    expect(textInput().value).toBe('Dicté au téléphone');
    await userEvent.click(refresh);
    expect(textInput().value).toBe('Autre version');
    expect(screen.getByText('Rédaction manuelle')).toBeTruthy();
  });

  it('ignores a late remote read when typing began on this device', async () => {
    renderWorkspace();
    await screen.findByLabelText('Observations et transcription');
    const reply = deferred<Consultation>();
    vi.mocked(consultationService.getConsultation).mockReturnValueOnce(reply.promise);
    vi.mocked(consultationService.revision).mockResolvedValueOnce(2);
    fireEvent.focus(window);
    await waitFor(() => expect(consultationService.getConsultation).toHaveBeenCalledTimes(2));
    fireEvent.change(textInput(), { target: { value: 'Local' } });
    await act(async () => { reply.resolve({ ...server, revision: 2, transcript: 'Téléphone' }); await reply.promise; });
    expect(textInput().value).toBe('Local');
  });

  it('persists undo before leaving even if the previous autosave already committed but has not replied', async () => {
    const reply = deferred<Consultation>();
    const original = server.transcript;
    vi.mocked(consultationService.saveTranscript).mockImplementationOnce((_id, input) => {
      server = { ...server, transcript: input.transcript, revision: 2 };
      return reply.promise;
    });
    renderWorkspace();
    await screen.findByLabelText('Observations et transcription');
    fireEvent.change(textInput(), { target: { value: 'Texte annulé' } });
    await waitFor(() => expect(server.transcript).toBe('Texte annulé'), { timeout: 2000 });
    fireEvent.change(textInput(), { target: { value: original } });
    const close = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(close);
    expect(close.defaultPrevented).toBe(true);
    await userEvent.click(screen.getByRole('link', { name: 'Retour aux consultations' }));
    expect(screen.queryByText('Consultations destination')).toBeNull();
    await act(async () => { reply.resolve(server); await reply.promise; });
    expect(await screen.findByText('Consultations destination')).toBeTruthy();
    expect(server).toMatchObject({ transcript: original, revision: 3 });
  });
  it('retains acquired text across successive dictation sessions and saves the complete draft', async () => {
    renderWorkspace(); const first = await startSpeech();
    act(() => { first.result([['Première dictée', true]]); first.onend?.(); });
    const second = await startSpeech();
    act(() => { second.result([['Deuxième dictée', true]]); second.onend?.(); });
    expect(textInput().value).toBe('Observations existantes Première dictée Deuxième dictée');
    await userEvent.click(screen.getByRole('button', { name: 'Sauvegarder' }));
    await waitFor(() => expect(server.transcript).toBe('Observations existantes Première dictée Deuxième dictée'));
  });
  it('waits for late final results when Save is clicked during dictation', async () => {
    renderWorkspace(); const recognition = await startSpeech();
    await userEvent.click(screen.getByRole('button', { name: 'Sauvegarder' }));
    expect(recognition.stop).toHaveBeenCalledTimes(1);
    expect(recognition.abort).not.toHaveBeenCalled();
    expect(consultationService.saveTranscript).not.toHaveBeenCalled();
    act(() => { recognition.result([['Derniers mots', true]]); recognition.onend?.(); });
    await waitFor(() => expect(server.transcript).toBe('Observations existantes Derniers mots'));
  });
  it('stops and flushes late finals before leaving through a navigation link', async () => {
    renderWorkspace(); const recognition = await startSpeech();
    await userEvent.click(screen.getByRole('link', { name: 'Retour aux consultations' }));
    expect(recognition.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Consultations destination')).toBeNull();
    act(() => { recognition.result([['Final tardif', true]]); recognition.onend?.(); });
    expect(await screen.findByText('Consultations destination')).toBeTruthy();
    expect(server.transcript).toBe('Observations existantes Final tardif');
  });
  it('resumes a failed mobile save on reconnect and stops retrying on a conflict', async () => {
    vi.mocked(consultationService.saveTranscript)
      .mockRejectedValueOnce(new ApiError('Hors ligne', 0))
      .mockRejectedValueOnce(new ApiError('Conflit de révision', 409, 'REVISION_CONFLICT'));
    renderWorkspace();
    fireEvent.change(await screen.findByLabelText('Observations et transcription'), { target: { value:'Texte local' } });
    await userEvent.click(screen.getByText('Sauvegarder'));
    await screen.findByText('Brouillon non sauvegardé');
    fireEvent(window, new Event('online'));
    await screen.findByText('Comparer la version serveur');
    fireEvent(window, new Event('online'));
    expect(consultationService.saveTranscript).toHaveBeenCalledTimes(2);
    expect(vi.mocked(consultationService.saveTranscript).mock.calls[1][1]).toEqual({expectedRevision:1, transcript:'Texte local'});
    expect(textInput().value).toBe('Texte local');
  });

  it('keeps failed observations visible and blocks leaving until the user resolves the failure', async () => {
    vi.mocked(consultationService.saveTranscript).mockRejectedValue(new ApiError('Sauvegarde impossible', 503));
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    fireEvent.change(textInput(), { target: { value: 'Texte précieux' } });
    await userEvent.click(screen.getByRole('link', { name: 'Retour aux consultations' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(screen.getAllByText('Sauvegarde impossible').length).toBeGreaterThan(0));
    expect(textInput().value).toBe('Texte précieux');
    expect(screen.queryByText('Consultations destination')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Rester sur la consultation' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('isolates route changes and ignores an old fetch that resolves after the next consultation', async () => {
    const delayed = deferred<Consultation>();
    vi.mocked(consultationService.getConsultation).mockImplementation((id) => id === consultationId ? delayed.promise : Promise.resolve(consultationFixture({ id: secondConsultationId, transcript: 'Dossier B' })));
    const router = renderWorkspace();
    await act(async () => { await router.navigate(`/consultation/${secondConsultationId}`); });
    expect((await screen.findByLabelText('Observations et transcription') as HTMLTextAreaElement).value).toBe('Dossier B');
    await act(async () => { delayed.resolve(consultationFixture({ transcript: 'Dossier A tardif' })); await delayed.promise; });
    expect(textInput().value).toBe('Dossier B');
    expect(consultationService.saveTranscript).not.toHaveBeenCalled();
  });
  it('retries a direct consultation link with the initial identity after an expired session', async () => {
    vi.mocked(consultationService.getConsultation).mockRejectedValueOnce(new ApiError('Session expirée', 401));
    auth.login.mockResolvedValue(undefined);
    renderWorkspace();
    expect(await screen.findByLabelText('Identifiant')).toHaveProperty('value', 'alice');
    await userEvent.type(screen.getByLabelText('Mot de passe'), 'secret');
    await userEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByLabelText('Observations et transcription')).toHaveProperty('value', server.transcript);
    expect(consultationService.getConsultation).toHaveBeenLastCalledWith(consultationId, userId, expect.any(AbortSignal));
  });

  it('respects cancelled navigation when a slow save eventually succeeds', async () => {
    const reply = deferred<Consultation>();
    vi.mocked(consultationService.saveTranscript).mockReturnValueOnce(reply.promise);
    renderWorkspace();
    await screen.findByLabelText('Observations et transcription');
    fireEvent.change(textInput(), { target: { value: 'Rester ici' } });
    await userEvent.click(screen.getByRole('link', { name: 'Retour aux consultations' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await act(async () => { reply.resolve(consultationFixture({ revision: 2, transcript: 'Rester ici' })); await reply.promise; });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Consultations destination')).toBeNull();
    expect(textInput().value).toBe('Rester ici');
  });

  it('distinguishes not-found dossiers from network failures and offers retry', async () => {
    vi.mocked(consultationService.getConsultation).mockRejectedValueOnce(new ApiError('Connexion impossible', 0));
    renderWorkspace(); expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Connexion impossible');
    expect(screen.queryByText('Consultation introuvable')).toBeNull();
    vi.mocked(consultationService.getConsultation).mockRejectedValueOnce(new ApiError('Introuvable', 404));
    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Consultation introuvable')).toBeTruthy();
  });
  it('stops dictation on account lock without losing the text or starting another session', async () => {
    renderWorkspace();
    const mic = await startSpeech();
    act(() => { mic.result([['Saisie privée', true]]); });
    auth.locked = true;
    setSession({ ...auth.session });
    expect(mic.abort).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Commencer la dictée' })).toBeNull();
    expect(textInput().value).toContain('Saisie privée');
    auth.locked = false;
    setSession({ ...auth.session });
    expect(screen.getByRole('button', { name: 'Dicter sur mon ordinateur' })).toBeTruthy();
    expect(recognitions).toHaveLength(1);
    expect(textInput().value).toContain('Saisie privée');
  });

  it.each([
    { ai: false, speech: false, serverSpeech: false },
    { ai: true, speech: false, serverSpeech: false },
    { ai: false, speech: true, serverSpeech: false },
    { ai: false, speech: false, serverSpeech: true },
  ])('keeps manual entry available when capabilities are %o', async (flags) => {
    renderWorkspace(undefined, false, { ...unavailable, ...flags });
    await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByText('Dicter sur mon ordinateur'));
    expect(Boolean(screen.queryByRole('button', { name: 'Commencer la dictée' }))).toBe(flags.speech);
    expect(Boolean(screen.queryByRole('button', { name: 'Importer un WAV' }))).toBe(flags.serverSpeech);
    expect(Boolean(screen.queryByRole('button', { name: 'Générer une proposition' }))).toBe(flags.ai);
    expect(recognitions).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Rédiger manuellement' }));
    expect(screen.getByLabelText('Synthèse clinique')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copier le texte' })).toBeNull();
  });

  it('explains the external transfer before any Gemini request and hides the unreachable phone flow', async () => {
    renderWorkspace(undefined, false, { ...unavailable, ai: true, pilot: true, localGemini: true });
    await screen.findByLabelText('Observations et transcription');
    expect(screen.getByText(/envoie tout le texte des observations à Google/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Dicter avec mon téléphone' })).toBeNull();
    expect(consultationService.structure).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Rédiger manuellement' }));
    expect(consultationService.structure).not.toHaveBeenCalled();
  });

  it('keeps a previously validated report unchanged when IA generation fails', async () => {
    const data = createEmptyMedicalReport(); data.conclusion.synthese_clinique = 'Conclusion déjà validée';
    server = consultationFixture({ validatedReport: { id: secondConsultationId, amendmentOf: null, proposalId: null, version: 1, schemaVersion: '1.0', data, sourceTranscript: 'Observations existantes', sourceRevision: 1, generatedAt: '2026-10-12T10:00:00.000Z', reviewedAt: '2026-10-12T10:01:00.000Z', provider: 'manual', model: 'human' }, status: 'completed' });
    vi.mocked(consultationService.structure).mockRejectedValue(new ApiError('Service IA non configuré', 503));
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByRole('button', { name: 'Générer une proposition' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Service IA non configuré');
    expect(screen.getByText('Conclusion déjà validée')).toBeTruthy();
    expect(server.validatedReport?.data.conclusion.synthese_clinique).toBe('Conclusion déjà validée');
  });
  it('writes a manual report only after explicit review and a clinical synthesis', async () => {
    vi.mocked(consultationService.review).mockImplementation(async () => { const result = { ...server, revision: server.revision + 1 }; return result; });
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByRole('button', { name: 'Rédiger manuellement' }));
    const button = screen.getByRole('button', { name: 'Valider le compte rendu' }); expect(button.hasAttribute('disabled')).toBe(true);
    await userEvent.type(screen.getByLabelText('Synthèse clinique'), 'Synthèse relue');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(button);
    await waitFor(() => expect(consultationService.review).toHaveBeenCalledTimes(1));
    expect(vi.mocked(consultationService.review).mock.calls[0]?.[1]).toMatchObject({ source: 'manual', expectedRevision: 1, data: { conclusion: { synthese_clinique: 'Synthèse relue' } } });
  });
  it('does not expose or save an old draft when the signed-in identity changes', async () => {
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    fireEvent.change(textInput(), { target: { value: 'Secret du compte Alice' } });
    vi.mocked(consultationService.getConsultation).mockResolvedValue(consultationFixture({ patient: { nom: 'Nouveau compte', prenom: null, date_naissance: null }, transcript: 'Texte autre compte' }));
    setSession({ user: { id: secondConsultationId, username: 'bob' } });
    expect((await screen.findByLabelText('Observations et transcription') as HTMLTextAreaElement).value).toBe('Texte autre compte');
    expect(screen.queryByText('Secret du compte Alice')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect(consultationService.saveTranscript).not.toHaveBeenCalled();
  });
  it('requires a new medical review after observations are edited', async () => {
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByRole('button', { name: 'Rédiger manuellement' }));
    await userEvent.type(screen.getByLabelText('Synthèse clinique'), 'Synthèse relue');
    await userEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Valider le compte rendu' }).hasAttribute('disabled')).toBe(false);
    fireEvent.change(textInput(), { target: { value: 'Observations modifiées' } });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Valider le compte rendu' }).hasAttribute('disabled')).toBe(true);
    expect(consultationService.review).not.toHaveBeenCalled();
  });
  it('refuses medical validation when stop produces final words after the review checkbox was checked', async () => {
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByRole('button', { name: 'Rédiger manuellement' }));
    await userEvent.type(screen.getByLabelText('Synthèse clinique'), 'Synthèse relue');
    const recognition = await startSpeech();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Valider le compte rendu' }));
    expect(recognition.stop).toHaveBeenCalledTimes(1);
    act(() => { recognition.result([['Mots arrivés après relecture', true]]); recognition.onend?.(); });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('changé depuis votre relecture'));
    expect(consultationService.review).not.toHaveBeenCalled();
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(server.transcript).toContain('Mots arrivés après relecture');
  });
  it('recovers an IA generation revision conflict through explicit server comparison', async () => {
    vi.mocked(consultationService.structure).mockRejectedValueOnce(new ApiError('Révision modifiée', 409)).mockResolvedValueOnce(consultationFixture({ revision: 5 }));
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByRole('button', { name: 'Générer une proposition' }));
    expect(await screen.findByRole('button', { name: 'Comparer la version serveur' })).toBeTruthy();
    vi.mocked(consultationService.getConsultation).mockResolvedValue(consultationFixture({ revision: 4 }));
    await userEvent.click(screen.getByRole('button', { name: 'Comparer la version serveur' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Utiliser cette révision et sauvegarder mon texte' }));
    await userEvent.click(screen.getByRole('button', { name: 'Générer une proposition' }));
    await waitFor(() => expect(consultationService.structure).toHaveBeenCalledTimes(2));
    expect(vi.mocked(consultationService.structure).mock.calls[1]?.[1]).toBe(4);
  });
  it('preserves report corrections after a medical validation conflict and requires another review', async () => {
    vi.mocked(consultationService.review).mockRejectedValueOnce(new ApiError('Révision modifiée', 409)).mockResolvedValueOnce(consultationFixture({ revision: 8 }));
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    await userEvent.click(screen.getByRole('button', { name: 'Rédiger manuellement' }));
    await userEvent.type(screen.getByLabelText('Synthèse clinique'), 'Correction locale');
    await userEvent.click(screen.getByRole('checkbox')); await userEvent.click(screen.getByRole('button', { name: 'Valider le compte rendu' }));
    await screen.findByRole('button', { name: 'Comparer la version serveur' });
    vi.mocked(consultationService.getConsultation).mockResolvedValue(consultationFixture({ revision: 7 }));
    await userEvent.click(screen.getByRole('button', { name: 'Comparer la version serveur' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Utiliser cette révision et sauvegarder mon texte' }));
    expect((screen.getByLabelText('Synthèse clinique') as HTMLTextAreaElement).value).toBe('Correction locale');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    await userEvent.click(screen.getByRole('checkbox')); await userEvent.click(screen.getByRole('button', { name: 'Valider le compte rendu' }));
    await waitFor(() => expect(consultationService.review).toHaveBeenCalledTimes(2));
    expect(vi.mocked(consultationService.review).mock.calls[1]?.[1]).toMatchObject({ expectedRevision: 7, data: { conclusion: { synthese_clinique: 'Correction locale' } } });
  });
  it('does not reattribute corrections to a later proposal even if the observations are identical', async () => {
    const proposal = {
      id: consultationId, schemaVersion: '1.0' as const, data: createEmptyMedicalReport(),
      generatedAt: server.updatedAt, sourceTranscript: server.transcript, sourceRevision: 1, provider: 'fake', model: 'test',
    };
    server = consultationFixture({ revision: 2, reportProposal: proposal });
    vi.mocked(consultationService.review).mockRejectedValueOnce(new ApiError('Révision modifiée', 409, 'REVISION_CONFLICT'))
      .mockResolvedValueOnce(consultationFixture({ revision: 4 }));
    renderWorkspace();
    await userEvent.type(await screen.findByLabelText('Synthèse clinique'), 'Correction de la première');
    expect(measure).toHaveBeenCalledExactlyOnceWith(userId, 'correction');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Valider le compte rendu' }));
    const firstCommand = vi.mocked(consultationService.review).mock.calls[0]?.[1];
    expect(firstCommand).toMatchObject({ source: 'proposal', proposalId: proposal.id, expectedRevision: 2 });
    server = { ...server, revision: 3, reportProposal: { ...proposal, id: secondConsultationId, sourceRevision: 2 } };
    await userEvent.click(await screen.findByRole('button', { name: 'Comparer la version serveur' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Utiliser cette révision et sauvegarder mon texte' }));
    expect(screen.getByLabelText('Synthèse clinique')).toHaveProperty('value', 'Correction de la première');
    expect(screen.getByRole('checkbox')).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Valider le compte rendu' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: 'Reprendre en rédaction manuelle' }));
    expect(screen.getByRole('checkbox')).toHaveProperty('checked', false);
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Valider le compte rendu' }));
    expect(vi.mocked(consultationService.review).mock.calls[1]?.[1]).toEqual({
      source: 'manual', data: firstCommand.data, expectedRevision: 3,
    });
  });

  it('amends only the current validated version and restores a single active report with its history', async () => {
    const data = createEmptyMedicalReport();
    data.conclusion.synthese_clinique = 'Version initiale';
    const validatedReport = {
      id: consultationId, schemaVersion: '1.0' as const, data, generatedAt: server.updatedAt,
      sourceTranscript: server.transcript, sourceRevision: 1, provider: 'manual', model: 'human',
      amendmentOf: null, proposalId: null, version: 1, reviewedAt: server.updatedAt,
    };
    server = consultationFixture({ revision: 2, validatedReport, status: 'completed' });
    vi.mocked(consultationService.review).mockImplementationOnce(async (_id, input) => ({
      ...server, revision: 3, reportHistory: [validatedReport],
      validatedReport: { ...validatedReport, id: secondConsultationId, version: 2, data: input.data, amendmentOf: validatedReport.id },
    }));
    renderWorkspace();
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la version validée' }));
    const field = screen.getByLabelText('Synthèse clinique');
    expect(field).toHaveProperty('value', 'Version initiale');
    await userEvent.type(field, ' corrigée');
    expect(measure).toHaveBeenCalledExactlyOnceWith(userId, 'correction');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Valider le compte rendu' }));
    expect(vi.mocked(consultationService.review).mock.calls[0]?.[1]).toMatchObject({
      source: 'amendment', amendmentOf: validatedReport.id, expectedRevision: 2,
    });
    expect(await screen.findByText('Historique des versions')).toBeTruthy();
    expect(screen.getByText('Version initiale corrigée')).toBeTruthy();
    expect(screen.getByText('Version initiale')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Copier le texte' })).toHaveLength(1);
    const print = document.querySelector('article');
    expect(print?.textContent).toContain('Version initiale corrigée');
    expect(print?.textContent).not.toContain(server.notes);
    expect(print?.textContent).not.toContain(server.transcript);
    fireEvent.change(textInput(), { target: { value: 'Autre texte' } });
    expect(screen.queryByRole('button', { name: 'Copier le texte' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Corriger la version validée' })).toBeNull();
    expect(print?.textContent).not.toContain('Version initiale corrigée');
  });

  it('locks session recovery to the original account and keeps the draft until its save succeeds', async () => {
    vi.mocked(consultationService.saveTranscript).mockRejectedValueOnce(new ApiError('Session expirée', 401));
    auth.login.mockResolvedValue(undefined);
    renderWorkspace(); await screen.findByLabelText('Observations et transcription');
    fireEvent.change(textInput(), { target: { value: 'Mon brouillon' } });
    await userEvent.click(screen.getByRole('button', { name: 'Sauvegarder' }));
    const login = await screen.findByLabelText('Identifiant') as HTMLInputElement;
    expect(login.readOnly).toBe(true);
    fireEvent.change(login, { target: { value: 'bob' } });
    expect(login.value).toBe('alice');
    await userEvent.type(screen.getByLabelText('Mot de passe'), 'secret');
    await userEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('alice', 'secret'));
    await waitFor(() => expect(server.transcript).toBe('Mon brouillon'));
    expect(textInput().value).toBe('Mon brouillon');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('continues to save after StrictMode mount cleanup', async () => {
    renderWorkspace(`/consultation/${consultationId}`, true); await screen.findByLabelText('Observations et transcription');
    fireEvent.change(textInput(), { target: { value: 'StrictMode observations' } });
    await userEvent.click(screen.getByRole('button', { name: 'Sauvegarder' }));
    await waitFor(() => expect(server.transcript).toBe('StrictMode observations'));
    expect(vi.mocked(consultationService.saveTranscript).mock.calls[0]?.[3]?.aborted).toBe(false);
  });
});
