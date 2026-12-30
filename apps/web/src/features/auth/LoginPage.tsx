import * as React from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { loginSchema, ROLE_HOME_PATH, type LoginInput } from '@fest/shared';
import { useAuth } from '@/app/providers';
import { api, ApiClientError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';

export default function LoginPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [serverError, setServerError] = React.useState<string | null>(null);

  const configQuery = useQuery({
    queryKey: ['public-config'],
    queryFn: () => api.getConfig(),
    staleTime: 60_000,
  });

  const {
    register,
    handleSubmit,
    setValue,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  if (user && user.status === 'active') {
    return <Navigate to={ROLE_HOME_PATH[user.role]} replace />;
  }

  async function onSubmit(values: LoginInput) {
    setServerError(null);
    try {
      const result = await api.login(values);
      setUser(result.user);
      pushToast({
        tone: 'success',
        title: `Welcome back, ${result.user.name}`,
      });
      navigate(ROLE_HOME_PATH[result.user.role], { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to sign in right now. Please try again.');
      }
    }
  }

  function fillDemoEmail(email: string) {
    setValue('email', email, { shouldValidate: true });
    setServerError(null);
    setFocus('password');
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-3 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted">
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            <span>DADU Campus Fest Platform</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Sign in to your account</h1>
          <p className="mt-1 text-sm text-muted">
            Access events, club bookings, vendor stalls, and fest operations.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Credentials</CardTitle>
            <CardDescription>Enter your campus fest email and password.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {serverError ? (
              <div
                role="alert"
                className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              >
                {serverError}
              </div>
            ) : null}

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
              <Field id="login-email" label="Email address" error={errors.email?.message} required>
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@fest.test"
                  {...register('email')}
                />
              </Field>

              <Field id="login-password" label="Password" error={errors.password?.message} required>
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  {...register('password')}
                />
              </Field>

              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? 'Signing in...' : 'Sign in'}
              </Button>
            </form>

            {configQuery.data?.demoMode && configQuery.data.demoAccounts ? (
              <div className="border-t border-border pt-4">
                <p className="text-xs font-medium text-muted">
                  Demo accounts (fills email only; enter your configured seed password):
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {configQuery.data.demoAccounts.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      onClick={() => fillDemoEmail(acc.email)}
                      className="inline-flex min-h-11 items-center rounded-[var(--radius-control)] border border-border bg-bg px-3 text-xs font-medium text-ink transition-colors duration-150 hover:border-primary hover:bg-primary-soft hover:text-primary cursor-pointer"
                    >
                      {acc.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <p className="text-center text-sm text-muted">
          New to Campus Fest?{' '}
          <Link to="/register" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
