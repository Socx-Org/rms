import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useLogout } from '../hooks/useAuth.js';

// Shared across every authenticated page (rms#34) -- useLogout() itself
// already existed (apps/web/src/hooks/useAuth.js) but nothing called it
// anywhere. POST /auth/logout revokes the current token server-side
// (middleware/auth.js checks revoked_tokens on every request), and
// onSettled already clears the stored token regardless of whether the
// request succeeds or fails -- a logout action must end the local
// session even if the network call itself didn't make it, since staying
// "logged in" on failure is the wrong default for an explicit logout.
export default function LogoutButton({ className = '' }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const logout = useLogout();

  async function handleLogout() {
    try {
      await logout.mutateAsync();
    } catch {
      // Ignored -- onSettled already cleared the token, and the user
      // explicitly asked to log out; a network/server error here must
      // not leave them stuck looking logged in.
    } finally {
      // Drop every cached query, not just the token -- several query keys
      // (e.g. events, admin lists) aren't keyed by user id, so a different
      // user logging in afterwards in the same SPA session would otherwise
      // see the previous user's cached data until a background refetch.
      queryClient.clear();
      navigate('/login', { replace: true });
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={logout.isPending}
      className={`text-sm font-medium text-indigo-600 hover:text-indigo-500 disabled:opacity-60 ${className}`}
    >
      {logout.isPending ? 'Signing out…' : 'Log out'}
    </button>
  );
}
