import * as React from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, Clock, GraduationCap, Store } from 'lucide-react';
import {
  registerSchema,
  ROLE_HOME_PATH,
  type RegisterableRole,
  type RegisterInput,
} from '@fest/shared';
import { useAuth } from '@/app/providers';
import { api, ApiClientError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';
import { cn } from '@/lib/cn';

const ROLE_CARDS: ReadonlyArray<{
  role: RegisterableRole;
  title: string;
  description: string;
  note: string;
  Icon: typeof GraduationCap;
}> = [
  {
    role: 'student',
    title: 'Student',
    description: 'Register for events, manage your fest wallet, and carry your digital pass.',
    note: 'Instant activation',
    Icon: GraduationCap,
  },
  {
    role: 'club',
    title: 'Club Lead',
    description: 'Request venues, schedule events, and invite campus guests.',
    note: 'Requires admin approval',
    Icon: Building2,
  },
  {
    role: 'vendor',
    title: 'Vendor Stall',
    description: 'Accept campus wallet payments and verify signed payment receipts.',
    note: 'Requires admin approval',
    Icon: Store,
  },
];

export default function RegisterPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [selectedRole, setSelectedRole] = React.useState<RegisterableRole | null>(null);
  const [pendingEmail, setPendingEmail] = React.useState<string | null>(null);
  const [serverError, setServerError] = React.useState<string | null>(null);

  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      role: 'student',
      name: '',
      email: '',
      password: '',
    },
  });

  if (user && user.status === 'active') {
    return <Navigate to={ROLE_HOME_PATH[user.role]} replace />;
  }

  function handleSelectRole(role: RegisterableRole) {
    setSelectedRole(role);
    setServerError(null);
    if (role === 'student') {
      form.reset({ role: 'student', name: '', email: '', password: '' });
    } else if (role === 'club') {
      form.reset({ role: 'club', name: '', email: '', password: '', clubName: '', description: '' });
    } else {
      form.reset({ role: 'vendor', name: '', email: '', password: '', stallName: '', location: '' });
    }
  }

  async function onSubmit(values: RegisterInput) {
    setServerError(null);
    try {
      const cleaned =
        values.role === 'club' && values.description?.trim() === ''
          ? { ...values, description: undefined }
          : values;
      const result = await api.register(cleaned);
      if (result.pendingApproval) {
        setPendingEmail(result.user.email);
        pushToast({
          tone: 'info',
          title: 'Registration submitted',
          description: 'An administrator will review your account before you can sign in.',
        });
        return;
      }

      setUser(result.user);
      pushToast({
        tone: 'success',
        title: `Account created. Welcome, ${result.user.name}!`,
      });
      navigate(ROLE_HOME_PATH[result.user.role], { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('Registration failed. Please try again.');
      }
    }
  }

  if (pendingEmail) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-8">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col items-center py-8 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-warning-soft text-warning">
              <Clock className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-semibold text-ink">Approval pending</h1>
            <p className="mt-2 text-sm text-muted">
              Your account for <span className="font-medium text-ink">{pendingEmail}</span> has been
              created and is waiting for admin approval. You will be able to sign in once approved.
            </p>
            <Button asChild className="mt-6 w-full">
              <Link to="/login">Return to Sign in</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const fieldErrors = form.formState.errors as Record<string, { message?: string } | undefined>;

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-8">
      <div className="w-full max-w-xl space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-3 inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted">
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            <span>DADU Campus Fest Platform</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Create your account</h1>
          <p className="mt-1 text-sm text-muted">
            Choose your account type first, then complete your details.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Choose account role">
          {ROLE_CARDS.map(({ role, title, description, note, Icon }) => {
            const active = selectedRole === role;
            return (
              <button
                key={role}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelectRole(role)}
                className={cn(
                  'flex flex-col items-start rounded-[var(--radius-card)] border p-4 text-left transition-colors duration-150 cursor-pointer',
                  active
                    ? 'border-primary bg-primary-soft'
                    : 'border-border bg-surface hover:border-primary/50'
                )}
              >
                <div
                  className={cn(
                    'mb-3 flex h-10 w-10 items-center justify-center rounded-[var(--radius-control)]',
                    active ? 'bg-primary text-surface' : 'bg-primary-soft text-primary'
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-semibold text-ink">{title}</p>
                <p className="mt-1 text-xs text-muted">{description}</p>
                <span className="mt-3 text-xs font-medium text-primary">{note}</span>
              </button>
            );
          })}
        </div>

        {selectedRole ? (
          <Card>
            <CardHeader>
              <CardTitle>
                {selectedRole === 'student'
                  ? 'Student details'
                  : selectedRole === 'club'
                    ? 'Club registration details'
                    : 'Vendor stall details'}
              </CardTitle>
              <CardDescription>
                Passwords must be at least 10 characters long.
              </CardDescription>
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

              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
                <input type="hidden" {...form.register('role')} />

                <Field id="reg-name" label="Full name" error={fieldErrors.name?.message} required>
                  <Input
                    id="reg-name"
                    autoComplete="name"
                    placeholder="e.g. Priya Deshpande"
                    {...form.register('name')}
                  />
                </Field>

                <Field id="reg-email" label="Email address" error={fieldErrors.email?.message} required>
                  <Input
                    id="reg-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@campus.edu"
                    {...form.register('email')}
                  />
                </Field>

                <Field
                  id="reg-password"
                  label="Password"
                  hint="Minimum 10 characters."
                  error={fieldErrors.password?.message}
                  required
                >
                  <Input
                    id="reg-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="At least 10 characters"
                    {...form.register('password')}
                  />
                </Field>

                {selectedRole === 'club' ? (
                  <>
                    <Field
                      id="reg-club-name"
                      label="Club name"
                      error={fieldErrors.clubName?.message}
                      required
                    >
                      <Input
                        id="reg-club-name"
                        placeholder="e.g. Drama & Theatre Society"
                        {...form.register('clubName' as keyof RegisterInput)}
                      />
                    </Field>
                    <Field
                      id="reg-club-desc"
                      label="Club description"
                      hint="Optional short summary of your club."
                      error={fieldErrors.description?.message}
                    >
                      <Input
                        id="reg-club-desc"
                        placeholder="Stage plays, improv nights, and workshops"
                        {...form.register('description' as keyof RegisterInput)}
                      />
                    </Field>
                  </>
                ) : null}

                {selectedRole === 'vendor' ? (
                  <>
                    <Field
                      id="reg-stall-name"
                      label="Stall name"
                      error={fieldErrors.stallName?.message}
                      required
                    >
                      <Input
                        id="reg-stall-name"
                        placeholder="e.g. Waffle & Shake Bar"
                        {...form.register('stallName' as keyof RegisterInput)}
                      />
                    </Field>
                    <Field
                      id="reg-stall-loc"
                      label="Stall location"
                      error={fieldErrors.location?.message}
                      required
                    >
                      <Input
                        id="reg-stall-loc"
                        placeholder="e.g. Food Court Row B"
                        {...form.register('location' as keyof RegisterInput)}
                      />
                    </Field>
                  </>
                ) : null}

                <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                  {form.formState.isSubmitting ? 'Creating account...' : 'Create account'}
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}

        <p className="text-center text-sm text-muted">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
