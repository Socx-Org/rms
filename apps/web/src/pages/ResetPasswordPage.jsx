import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useResetPassword } from '../hooks/useAuth.js';

const schema = z
  .object({
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine(d => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

function Card({ children }) {
  return (
    <div className="flex min-h-screen flex-col justify-center py-12 sm:px-6 lg:px-8 bg-gray-50">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-indigo-600">
          <span className="text-sm font-bold text-white select-none">RMS</span>
        </div>
      </div>
      <div className="mt-10 sm:mx-auto sm:w-full sm:max-w-[480px]">
        <div className="bg-white px-6 py-12 shadow sm:rounded-lg sm:px-12 text-center">
          {children}
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const resetPassword = useResetPassword();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema) });

  async function onSubmit(values) {
    try {
      await resetPassword.mutateAsync({ token, newPassword: values.newPassword });
    } catch {
      // error shown via resetPassword.error
    }
  }

  // ── No token in URL ──────────────────────────────────────────────────────
  if (!token) {
    return (
      <Card>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">Invalid link</h2>
        <p className="text-sm text-gray-600 mb-6">
          This password reset link is missing a token. Please use the link
          from your email, or request a new one.
        </p>
        <Link
          to="/forgot-password"
          className="font-semibold text-indigo-600 hover:text-indigo-500 text-sm"
        >
          Request a new reset link
        </Link>
      </Card>
    );
  }

  // ── Success ───────────────────────────────────────────────────────────────
  if (resetPassword.isSuccess) {
    return (
      <Card>
        <div
          role="status"
          aria-live="polite"
          className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800 ring-1 ring-green-200 mb-6"
        >
          Your password has been reset. You can now sign in with your new password.
        </div>
        <Link
          to="/login"
          className="font-semibold text-indigo-600 hover:text-indigo-500 text-sm"
        >
          Sign in
        </Link>
      </Card>
    );
  }

  // ── Form (idle / pending / error) ───────────────────────────────────────
  const errorCode = resetPassword.error?.response?.data?.error?.code ?? '';
  const isExpiredOrUsed = errorCode === 'TOKEN_EXPIRED' || errorCode === 'TOKEN_USED';
  const apiError = resetPassword.error?.response?.data?.error?.message
    ?? resetPassword.error?.message
    ?? null;

  return (
    <div className="flex min-h-screen flex-col justify-center py-12 sm:px-6 lg:px-8 bg-gray-50">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-indigo-600">
          <span className="text-sm font-bold text-white select-none">RMS</span>
        </div>
        <h2 className="mt-6 text-center text-2xl font-bold tracking-tight text-gray-900">
          Choose a new password
        </h2>
      </div>

      <div className="mt-10 sm:mx-auto sm:w-full sm:max-w-[480px]">
        <div className="bg-white px-6 py-12 shadow sm:rounded-lg sm:px-12">
          <form className="space-y-6" onSubmit={handleSubmit(onSubmit)} noValidate>
            {apiError && (
              <div role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">
                {apiError}
                {isExpiredOrUsed && (
                  <>
                    {' '}
                    <Link to="/forgot-password" className="font-semibold underline">
                      Request a new reset link
                    </Link>
                  </>
                )}
              </div>
            )}

            <div>
              <label htmlFor="newPassword" className="block text-sm font-medium text-gray-900">
                New password
              </label>
              <div className="mt-2">
                <input
                  id="newPassword"
                  type="password"
                  autoComplete="new-password"
                  aria-describedby={errors.newPassword ? 'newPassword-error' : undefined}
                  aria-invalid={errors.newPassword ? 'true' : undefined}
                  className={[
                    'block w-full rounded-md px-3 py-1.5 text-base text-gray-900',
                    'outline outline-1 -outline-offset-1',
                    'placeholder:text-gray-400 sm:text-sm',
                    'focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600',
                    errors.newPassword ? 'outline-red-400 bg-red-50' : 'outline-gray-300 bg-white',
                  ].join(' ')}
                  {...register('newPassword')}
                />
                {errors.newPassword && (
                  <p id="newPassword-error" className="mt-1 text-xs text-red-600">
                    {errors.newPassword.message}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-900">
                Confirm new password
              </label>
              <div className="mt-2">
                <input
                  id="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  aria-describedby={errors.confirmPassword ? 'confirmPassword-error' : undefined}
                  aria-invalid={errors.confirmPassword ? 'true' : undefined}
                  className={[
                    'block w-full rounded-md px-3 py-1.5 text-base text-gray-900',
                    'outline outline-1 -outline-offset-1',
                    'placeholder:text-gray-400 sm:text-sm',
                    'focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600',
                    errors.confirmPassword ? 'outline-red-400 bg-red-50' : 'outline-gray-300 bg-white',
                  ].join(' ')}
                  {...register('confirmPassword')}
                />
                {errors.confirmPassword && (
                  <p id="confirmPassword-error" className="mt-1 text-xs text-red-600">
                    {errors.confirmPassword.message}
                  </p>
                )}
              </div>
            </div>

            <div>
              <button
                type="submit"
                disabled={resetPassword.isPending}
                className="flex w-full justify-center rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {resetPassword.isPending ? 'Resetting…' : 'Reset password'}
              </button>
            </div>
          </form>
        </div>

        <p className="mt-6 text-center text-sm text-gray-500">
          <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-500">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
