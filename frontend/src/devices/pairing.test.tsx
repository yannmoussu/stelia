import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consultationId, deferred, userId } from '../test/fixtures';
import { Login } from '../pages/Login';
import JoinConsultation from './JoinConsultation';
import { ScanCode } from './ScanCode';
import { readPairingLink } from './pairing';

vi.mock('../auth/context', () => ({ useAuth: () => ({ session:{ user:{ id:'123e4567-e89b-42d3-a456-426614174002', username:'alice' } }, locked:false }) }));
const token = 'b'.repeat(43);
const path = '/dicter#' + token;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Phone handoff', () => {
  it('only accepts the current origin and an exact fragment', () => {
    const origin = window.location.origin;
    expect(readPairingLink(origin + path)).toBe(token);
    for (const invalid of ['https://another.example'+path, origin + '.example' + path, origin + path + '!', origin + '/dicter?' + token, 'javascript:alert(1)']) {
      expect(readPairingLink(invalid)).toBeNull();
    }
  });

  it('continues the pending scan after login and consumes it once even under StrictMode', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ consultationId }));
    vi.stubGlobal('fetch', fetch);
    const router = createMemoryRouter([
      { path:'/login', element:<Login/> },
      { path:'/dicter', element:<JoinConsultation/> },
      { path:'/consultation/:id', element:<p>Prêt à dicter</p> },
    ], { initialEntries:[{pathname:'/login', state:{from:path}}] });
    render(<StrictMode><RouterProvider router={router}/></StrictMode>);
    expect(await screen.findByText('Prêt à dicter')).toBeTruthy();
    expect(router.state.location).toMatchObject({ pathname:'/consultation/' + consultationId, hash:'', state:{phone:true} });
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/pairings/claim', expect.objectContaining({
      method:'POST', body:JSON.stringify({token}), headers:expect.objectContaining({'X-Stelia-User':userId}),
    }));
  });

  it('releases the camera even when permission arrives after closing the scanner', async () => {
    const permission = deferred<MediaStream>();
    const getUserMedia = vi.fn().mockReturnValue(permission.promise);
    vi.stubGlobal('navigator', { mediaDevices:{getUserMedia} });
    const router = createMemoryRouter([{ path:'/', element:<ScanCode/> }]);
    render(<RouterProvider router={router}/>);
    fireEvent.click(screen.getByText('Scanner un QR code'));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText('Fermer'));
    const stop = vi.fn();
    await act(async () => permission.resolve({getTracks:() => [{ stop }]} as unknown as MediaStream));
    expect(stop).toHaveBeenCalledOnce();
  });
});
