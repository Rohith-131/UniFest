import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarClock, Clock, Sparkles, Users } from 'lucide-react';
import type { BookingConflictSuggestion } from '@fest/shared';
import { api, ApiClientError } from '@/lib/api';
import {
  formatIstTime,
  istDateTimeToUtcIso,
  todayIstDateString,
  utcIsoToIstDateInput,
  utcIsoToIstTimeInput,
} from '@/lib/time';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { Field } from '@/components/shared/Field';
import { Skeleton } from '@/components/shared/Skeleton';
import { useToast } from '@/components/shared/Toast';

export default function ClubAvailabilityPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [selectedVenueId, setSelectedVenueId] = React.useState('');
  const [date, setDate] = React.useState(() => todayIstDateString(1));
  const [startTime, setStartTime] = React.useState('10:00');
  const [endTime, setEndTime] = React.useState('12:00');
  const [purpose, setPurpose] = React.useState('');
  const [headcount, setHeadcount] = React.useState('30');
  const [selectedFacilities, setSelectedFacilities] = React.useState<string[]>([]);
  const [requirements, setRequirements] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [conflictSuggestions, setConflictSuggestions] = React.useState<BookingConflictSuggestion[]>(
    []
  );

  const venuesQuery = useQuery({
    queryKey: ['venues'],
    queryFn: () => api.listVenues(),
  });

  const venues = React.useMemo(() => venuesQuery.data?.venues ?? [], [venuesQuery.data]);
  const effectiveVenueId = selectedVenueId || (venues[0]?.id ?? '');
  const selectedVenue = venues.find((v) => v.id === effectiveVenueId) ?? null;

  const availabilityQuery = useQuery({
    queryKey: ['venue-availability', effectiveVenueId, date],
    queryFn: () => api.getVenueAvailability(effectiveVenueId, date),
    enabled: Boolean(effectiveVenueId && date),
  });

  const requestMutation = useMutation({
    mutationFn: () => {
      const startsAt = istDateTimeToUtcIso(date, startTime);
      const endsAt = istDateTimeToUtcIso(date, endTime);
      return api.createBooking({
        venueId: effectiveVenueId,
        purpose: purpose.trim(),
        startsAt,
        endsAt,
        headcount: Number(headcount),
        requiredFacilities: selectedFacilities,
        ...(requirements.trim() ? { requirements: requirements.trim() } : {}),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['venue-availability', effectiveVenueId, date] });
      pushToast({
        tone: 'success',
        title: 'Booking request submitted',
        description: 'Waiting for admin approval.',
      });
      navigate('/club/bookings');
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
        const details = err.details as { suggestions?: BookingConflictSuggestion[] } | undefined;
        if (err.code === 'BOOKING_CONFLICT' && Array.isArray(details?.suggestions)) {
          setConflictSuggestions(details.suggestions);
        } else {
          setConflictSuggestions([]);
        }
      } else {
        setFormError('Could not submit booking request');
        setConflictSuggestions([]);
      }
    },
  });

  function applySuggestion(suggestion: BookingConflictSuggestion) {
    setSelectedVenueId(suggestion.venueId);
    setDate(utcIsoToIstDateInput(suggestion.startsAt));
    setStartTime(utcIsoToIstTimeInput(suggestion.startsAt));
    setEndTime(utcIsoToIstTimeInput(suggestion.endsAt));
    setFormError(null);
    setConflictSuggestions([]);
    pushToast({
      tone: 'success',
      title: 'Form updated with suggested slot',
      description: `${suggestion.venueName} · ${formatIstTime(suggestion.startsAt)} – ${formatIstTime(suggestion.endsAt)} IST`,
    });
  }

  function toggleFacility(facility: string) {
    setSelectedFacilities((prev) =>
      prev.includes(facility) ? prev.filter((f) => f !== facility) : [...prev, facility]
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setConflictSuggestions([]);
    if (!effectiveVenueId) {
      setFormError('Select a venue first.');
      return;
    }
    if (purpose.trim().length < 3) {
      setFormError('Purpose must be at least 3 characters.');
      return;
    }
    const hc = Number(headcount);
    if (!Number.isInteger(hc) || hc < 1) {
      setFormError('Enter a valid headcount.');
      return;
    }
    requestMutation.mutate();
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">Venue Availability &amp; Booking Request</h1>
        <p className="text-sm text-muted">
          Check approved busy slots (times in Asia/Kolkata IST) and request a venue for your club.
        </p>
      </div>

      {venuesQuery.isLoading ? (
        <Skeleton className="h-32 w-full rounded-[var(--radius-card)]" />
      ) : venuesQuery.isError ? (
        <ErrorState
          title="Could not load venues"
          message={
            venuesQuery.error instanceof ApiClientError
              ? venuesQuery.error.message
              : 'Failed to load venues.'
          }
          onRetry={() => void venuesQuery.refetch()}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Day Availability (IST)</CardTitle>
              <CardDescription>
                Only confirmed busy intervals are shown. Multiple pending requests may overlap.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="avail-venue" label="Venue">
                  <select
                    id="avail-venue"
                    value={effectiveVenueId}
                    onChange={(e) => {
                      setSelectedVenueId(e.target.value);
                      setSelectedFacilities([]);
                    }}
                    className="flex min-h-11 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm text-ink"
                  >
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} (cap {v.capacity})
                      </option>
                    ))}
                  </select>
                </Field>

                <Field id="avail-date" label="Date (IST)">
                  <Input
                    id="avail-date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </Field>
              </div>

              {selectedVenue ? (
                <div className="rounded-[var(--radius-control)] border border-border bg-bg p-3 text-xs text-muted space-y-1.5">
                  <div className="flex flex-wrap items-center gap-3 text-ink font-medium">
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      {selectedVenue.building}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      Capacity {selectedVenue.capacity}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedVenue.facilities.map((f) => (
                      <span
                        key={f}
                        className="rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-ink"
                      >
                        {f.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div>
                <h3 className="mb-2 text-sm font-semibold text-ink">
                  Approved busy blocks on {date}
                </h3>
                {availabilityQuery.isLoading ? (
                  <Skeleton className="h-20 w-full" />
                ) : availabilityQuery.isError ? (
                  <ErrorState
                    message="Could not fetch venue availability."
                    onRetry={() => void availabilityQuery.refetch()}
                  />
                ) : (availabilityQuery.data?.busyBlocks.length ?? 0) === 0 ? (
                  <EmptyState
                    icon={CalendarClock}
                    title="No approved bookings on this day"
                    description="All time slots are currently open for booking requests."
                  />
                ) : (
                  <ul className="space-y-2">
                    {availabilityQuery.data!.busyBlocks.map((block, idx) => (
                      <li
                        key={`${block.startsAt}-${idx}`}
                        className="flex items-center justify-between rounded-[var(--radius-control)] border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm"
                      >
                        <span className="inline-flex items-center gap-2 font-medium text-warning">
                          <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {formatIstTime(block.startsAt)} – {formatIstTime(block.endsAt)} IST
                        </span>
                        <span className="text-xs font-medium text-warning">Booked</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Request Booking</CardTitle>
              <CardDescription>
                Future slots only, duration between 30 minutes and 12 hours (IST).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {formError ? (
                  <div
                    role="alert"
                    className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
                  >
                    {formError}
                  </div>
                ) : null}

                {conflictSuggestions.length > 0 ? (
                  <div
                    data-testid="conflict-suggestions"
                    className="space-y-2 rounded-[var(--radius-control)] border border-primary/30 bg-primary-soft/50 p-3"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Suggested alternatives (tap to fill)</span>
                    </div>
                    <div className="space-y-2">
                      {conflictSuggestions.map((s, idx) => (
                        <button
                          key={`${s.kind}-${s.venueId}-${s.startsAt}-${idx}`}
                          type="button"
                          data-testid="conflict-suggestion"
                          onClick={() => applySuggestion(s)}
                          className="flex min-h-11 w-full flex-col gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface px-3 py-2 text-left text-xs transition-colors hover:border-primary hover:bg-primary-soft/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-ink">
                              {s.venueName}{' '}
                              <span className="font-normal text-muted">
                                ({s.venueBuilding}, cap {s.venueCapacity})
                              </span>
                            </span>
                            <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
                              {s.kind === 'alternate_venue' ? 'Other room' : 'Same room · other time'}
                            </span>
                          </div>
                          <div className="font-medium text-ink">
                            {formatIstTime(s.startsAt)} – {formatIstTime(s.endsAt)} IST
                          </div>
                          <div className="text-muted">{s.reason}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <Field id="req-purpose" label="Event / Rehearsal purpose" required>
                  <Input
                    id="req-purpose"
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="e.g. Battle of the Bands soundcheck"
                  />
                </Field>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field id="req-start" label="Start time (IST)" required>
                    <Input
                      id="req-start"
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                    />
                  </Field>
                  <Field id="req-end" label="End time (IST)" required>
                    <Input
                      id="req-end"
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                    />
                  </Field>
                </div>

                <Field
                  id="req-headcount"
                  label="Expected headcount"
                  hint={selectedVenue ? `Maximum ${selectedVenue.capacity} for ${selectedVenue.name}.` : undefined}
                  required
                >
                  <Input
                    id="req-headcount"
                    type="number"
                    min={1}
                    max={selectedVenue?.capacity}
                    value={headcount}
                    onChange={(e) => setHeadcount(e.target.value)}
                  />
                </Field>

                {selectedVenue && selectedVenue.facilities.length > 0 ? (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-ink">Required facilities</legend>
                    <div className="flex flex-wrap gap-2">
                      {selectedVenue.facilities.map((fac) => {
                        const checked = selectedFacilities.includes(fac);
                        return (
                          <label
                            key={fac}
                            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-bg"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFacility(fac)}
                              className="h-4 w-4 accent-primary"
                            />
                            <span>{fac.replace(/_/g, ' ')}</span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                ) : null}

                <Field id="req-notes" label="Additional requirements" hint="Optional setup notes.">
                  <Input
                    id="req-notes"
                    value={requirements}
                    onChange={(e) => setRequirements(e.target.value)}
                    placeholder="e.g. 2 wireless microphones and podium"
                  />
                </Field>

                <Button type="submit" className="w-full" disabled={requestMutation.isPending}>
                  {requestMutation.isPending ? 'Submitting...' : 'Submit booking request'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
