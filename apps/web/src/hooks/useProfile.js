import { useQuery, useMutation } from '@tanstack/react-query';
import { api } from '../lib/api.js';

export function useGetProfile(userId) {
  return useQuery({
    queryKey: ['profile', userId],
    queryFn: () => api.get(`/users/${userId}`).then(r => r.data.data.user),
    enabled: !!userId,
  });
}

export function useUpdateProfile(userId) {
  return useMutation({
    mutationFn: (fields) =>
      api.patch(`/users/${userId}`, fields).then(r => r.data.data.user),
  });
}

export function useChangePassword(userId) {
  return useMutation({
    mutationFn: ({ currentPassword, newPassword }) =>
      api.post(`/users/${userId}/change-password`, { currentPassword, newPassword })
        .then(r => r.data.data),
    onSuccess(data) {
      // The API invalidates every token issued before this change (same
      // guarantee as POST /auth/reset-password) and returns a fresh one for
      // this session -- store it so this tab isn't logged out by its own
      // password change.
      if (data?.token) localStorage.setItem('rms_token', data.token);
    },
  });
}
